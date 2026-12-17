import assert from "node:assert/strict";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { neonClient } from "../lib/db/neon.ts";
import { account, session, user } from "../lib/db/schema/auth.ts";
import { startProductionServer } from "./helpers/production-server.mjs";

async function query(operation) {
  try {
    return await operation();
  } catch {
    throw new Error(
      "Auth database verification failed; driver details withheld",
    );
  }
}

function sessionCookie(response) {
  const headers = response.headers.getSetCookie();
  const header = headers.find((value) =>
    value.startsWith("better-auth.session_token="),
  );
  assert.ok(header, "response must set a session cookie");
  assert.ok(
    header.toLowerCase().includes("httponly"),
    "session cookie must be HttpOnly",
  );
  assert.ok(
    header.toLowerCase().includes("samesite=lax"),
    "session cookie must be SameSite=Lax",
  );
  return header.split(";")[0];
}

test("Better Auth works end to end against next start and Neon", {
  timeout: 90_000,
}, async (t) => {
  const connection = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connection, "Development DATABASE_URL is required");
  const db = drizzle({ client: neonClient(connection) });
  const internal = existsSync(
    new URL("../lib/workspace/access.ts", import.meta.url),
  );
  const sql = neonClient(connection);
  const email = `auth-smoke-${randomUUID()}@example.test`;
  const password = `Smoke-${randomUUID()}`;
  const name = "Auth Smoke Test";
  const origin = await startProductionServer(t, { authOrigin: true });
  // This address is unique to this test. Cascades remove only its accounts/sessions.
  t.after(async () => {
    await query(() => db.delete(user).where(eq(user.email, email)));
    if (internal)
      await query(
        () => sql`delete from workspace_member where email = ${email}`,
      );
    const leftover = await query(() =>
      db.select({ id: user.id }).from(user).where(eq(user.email, email)),
    );
    assert.equal(leftover.length, 0, "temporary auth user must be removed");
  });

  async function request(
    path,
    { cookie, body, invite, originHeader = origin } = {},
  ) {
    return fetch(new URL(path, origin), {
      method: body === undefined ? "GET" : "POST",
      redirect: "manual",
      headers: {
        ...(invite ? { "x-workspace-invite": invite } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined
          ? {}
          : { "Content-Type": "application/json", Origin: originHeader }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  }

  await t.test("auth forms render and anonymous session is null", async () => {
    for (const path of ["/sign-in", "/sign-up"]) {
      const response = await request(path);
      assert.equal(response.status, 200);
      assert.ok((await response.text()).includes('name="password"'));
    }
    const response = await request("/api/auth/session");
    assert.equal(response.status, 200);
    assert.equal(await response.json(), null);
  });

  await t.test(
    "anonymous and forged sessions cannot access protected data",
    async () => {
      for (const cookie of [
        undefined,
        "better-auth.session_token=forged.invalid",
      ]) {
        const dashboard = await request("/dashboard", { cookie });
        assert.equal(dashboard.status, 307);
        assert.equal(
          new URL(dashboard.headers.get("location"), origin).pathname,
          "/sign-in",
        );
        assert.equal(
          (await request("/api/private/profile", { cookie })).status,
          401,
        );
      }
    },
  );

  await t.test("foreign origins cannot create an account", async () => {
    const response = await request("/api/auth/sign-up/email", {
      body: { email, password, name },
      originHeader: "https://untrusted.example.test",
    });
    assert.equal(response.status, 403);
  });

  const invite = internal ? randomBytes(32).toString("hex") : undefined;
  if (internal) {
    const refused = await request("/api/auth/sign-up/email", {
      body: { email, password, name },
    });
    assert.equal(refused.status, 403);
    const hash = createHash("sha256").update(invite).digest("hex");
    await query(
      () => sql`insert into workspace_member(email,invite_hash,expires_at)
      values (${email},${hash},now() + interval '1 hour')`,
    );
  }
  const signup = await request("/api/auth/sign-up/email", {
    invite,
    body: { email, password, name },
  });
  assert.equal(signup.status, 200, "email sign-up should succeed");
  let cookie = sessionCookie(signup);
  const created = await signup.json();
  assert.equal(typeof created.user?.id, "string");
  const userId = created.user.id;

  await t.test(
    "signup persists a user, hashed password, and session in Neon",
    async () => {
      const users = await query(() =>
        db.select({ id: user.id }).from(user).where(eq(user.id, userId)),
      );
      assert.equal(users.length, 1);
      const accounts = await query(() =>
        db
          .select({ password: account.password })
          .from(account)
          .where(eq(account.userId, userId)),
      );
      assert.equal(accounts.length, 1);
      assert.ok(
        accounts[0]?.password && accounts[0].password !== password,
        "password must be hashed",
      );
      const sessions = await query(() =>
        db
          .select({ id: session.id })
          .from(session)
          .where(eq(session.userId, userId)),
      );
      assert.equal(sessions.length, 1);
    },
  );

  await t.test(
    "a valid cookie redirects home and authorizes protected routes",
    async () => {
      const sessionResponse = await request("/api/auth/session", { cookie });
      assert.equal(sessionResponse.status, 200);
      const body = await sessionResponse.json();
      assert.equal(body.user?.id, userId);
      assert.equal(
        Object.hasOwn(body, "session"),
        false,
        "smoke alias does not expose the bearer token",
      );
      const home = await request("/", { cookie });
      assert.equal(home.status, 307);
      assert.equal(
        new URL(home.headers.get("location"), origin).pathname,
        "/dashboard/agent",
      );
      if (existsSync(new URL("../app/plans/page.tsx", import.meta.url))) {
        const gate = await request("/dashboard/agent", { cookie });
        assert.equal(gate.status, 307);
        assert.equal(
          new URL(gate.headers.get("location"), origin).pathname,
          "/plans",
        );
        assert.equal((await request("/plans", { cookie })).status, 200);
        // Give only this temporary user a free plan. Deleting the user cascades.
        const sql = neonClient(connection);
        await query(
          () => sql`insert into subscription (user_id, plan, status)
          values (${userId}, 'free', 'active')`,
        );
      }
      const landing = await request("/dashboard", { cookie });
      assert.equal(landing.status, 307);
      assert.equal(
        new URL(landing.headers.get("location"), origin).pathname,
        "/dashboard/agent",
      );
      const assistant = await request("/dashboard/agent", { cookie });
      assert.equal(assistant.status, 200);
      if (internal) {
        for (const route of ["skills", "settings"]) {
          assert.equal(
            (await request(`/dashboard/${route}`, { cookie })).status,
            200,
          );
        }
        const response = await request("/eve/v1/skills", { cookie });
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control") ?? "", /no-store/);
        const skills = await response.json();
        assert.ok(Array.isArray(skills));
        for (const skill of skills) {
          assert.deepEqual(Object.keys(skill).sort(), ["description", "name"]);
          assert.equal(typeof skill.description, "string");
        }
        if (
          existsSync(
            new URL("../agent/skills/weekly-update/SKILL.md", import.meta.url),
          )
        ) {
          assert.ok(skills.some(({ name }) => name === "weekly-update"));
          const preview = await request(
            "/dashboard/agent?skill=weekly-update",
            { cookie },
          );
          assert.equal(preview.status, 200);
          assert.match(await preview.text(), /Use the weekly-update skill\./);
        }
        const [accepted] = await query(
          () =>
            sql`select invite_hash is null as used from workspace_member where email=${email}`,
        );
        assert.equal(accepted.used, true);
      } else assert.ok((await assistant.text()).includes("Assistant"));
      const profile = await request("/api/private/profile", { cookie });
      assert.equal(profile.status, 200);
      assert.equal((await profile.json()).user?.email, email);
    },
  );

  await t.test(
    "chat history lists the latest titles first across pages",
    async () => {
      const sql = neonClient(connection);
      const prefix = randomUUID();
      // These are only metadata fixtures for this temporary account. No model calls.
      await query(
        () => sql`insert into conversation (session_id, user_id, title, updated_at)
      select ${prefix} || n::text, ${userId}, 'Chat ' || n::text,
        now() + n * interval '1 second' from generate_series(1,21) as n`,
      );
      const first = await request("/api/private/chats", { cookie });
      assert.equal(first.status, 200);
      assert.match(first.headers.get("cache-control") ?? "", /no-store/);
      const { chats, more } = await first.json();
      assert.equal(chats.length, 20);
      assert.equal(more, true);
      assert.deepEqual(chats[0], { id: `${prefix}21`, title: "Chat 21" });
      const last = await request("/api/private/chats?offset=20", { cookie });
      assert.deepEqual(await last.json(), {
        chats: [{ id: `${prefix}1`, title: "Chat 1" }],
        more: false,
      });
    },
  );

  await t.test(
    "signout revokes the database session, including replayed cookies",
    async () => {
      assert.equal(
        (await request("/api/auth/sign-out", { cookie, body: {} })).status,
        200,
      );
      assert.equal(
        (await request("/api/private/profile", { cookie })).status,
        401,
      );
      const sessions = await query(() =>
        db
          .select({ id: session.id })
          .from(session)
          .where(eq(session.userId, userId)),
      );
      assert.equal(sessions.length, 0);
    },
  );

  await t.test(
    "wrong passwords fail and email sign-in creates a new session",
    async () => {
      const wrong = await request("/api/auth/sign-in/email", {
        body: { email, password: "definitely-wrong-password" },
      });
      assert.equal(wrong.status, 401);
      const signin = await request("/api/auth/sign-in/email", {
        body: { email, password },
      });
      assert.equal(signin.status, 200);
      cookie = sessionCookie(signin);
      assert.equal(
        (await request("/api/private/profile", { cookie })).status,
        200,
      );
    },
  );
  if (internal)
    await t.test(
      "suspended members immediately lose dashboard and API access",
      async () => {
        await query(
          () =>
            sql`update workspace_member set suspended=true where email=${email}`,
        );
        assert.equal(
          (await request("/api/private/profile", { cookie })).status,
          401,
        );
        assert.equal((await request("/eve/v1/skills", { cookie })).status, 401);
        assert.equal(
          (await request("/dashboard/settings", { cookie })).status,
          307,
        );
      },
    );
});
