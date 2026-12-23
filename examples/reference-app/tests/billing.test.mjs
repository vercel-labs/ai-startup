import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APICallError,
  jsonSchema,
  streamText,
  tool,
  wrapLanguageModel,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import {
  ENTITLED_STATUSES,
  QUOTA_EXCEEDED_MESSAGE,
  effectivePlan,
  hasPaidSubscription,
  monthStart,
  quotaFor,
  subscriptionRecordFrom,
  userIdOf,
} from "../lib/billing/entitlement.ts";
import {
  MAX_OUTPUT_TOKENS,
  meterModelCall,
  meteringMiddleware,
} from "../lib/billing/meter.ts";
import {
  formatPrice,
  formatTokens,
  isPaidPlanId,
  isPlanId,
  paidPlanIds,
  planForLookupKey,
  planIds,
  plans,
} from "../lib/billing/plans.ts";

// The Stripe fields the entitlement mapping reads, nothing more.
function fakeSubscription(overrides = {}) {
  return {
    id: "sub_unit",
    customer: "cus_unit",
    status: "active",
    cancel_at_period_end: false,
    metadata: { userId: "user_unit" },
    items: {
      data: [
        {
          id: "si_unit",
          price: { id: "price_unit", lookup_key: "pro_monthly" },
          current_period_end: 1_790_000_000,
        },
      ],
    },
    ...overrides,
  };
}

function record(overrides = {}) {
  return {
    userId: "user_unit",
    plan: "pro",
    status: "active",
    stripeCustomerId: "cus_unit",
    stripeSubscriptionId: "sub_unit",
    currentPeriodEnd: new Date("2026-10-22T00:00:00Z"),
    cancelAtPeriodEnd: false,
    ...overrides,
  };
}

test("plan ids match their keys and the id lists", () => {
  assert.deepEqual(Object.keys(plans), planIds);
  for (const id of planIds) assert.equal(plans[id].id, id);
  assert.deepEqual(paidPlanIds, planIds.slice(1));
  for (const id of planIds) assert.equal(isPlanId(id), true);
  assert.equal(isPlanId("enterprise"), false);
  assert.equal(isPlanId(undefined), false);
  assert.equal(isPaidPlanId("free"), false);
  assert.equal(isPaidPlanId("team"), true);
});

test("prices and allowances rise with each tier", () => {
  const ordered = planIds.map((id) => plans[id]);
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(ordered[i].priceCents > ordered[i - 1].priceCents);
    assert.ok(ordered[i].monthlyTokens > ordered[i - 1].monthlyTokens);
  }
  assert.equal(plans.free.lookupKey, null);
  const keys = paidPlanIds.map((id) => plans[id].lookupKey);
  for (const key of keys) assert.ok(typeof key === "string" && key !== "");
  assert.equal(new Set(keys).size, keys.length);
});

test("prices and tokens format as the cards show them", () => {
  assert.deepEqual(
    planIds.map((id) => formatPrice(plans[id])),
    ["$0", "$4.99", "$19.99"],
  );
  assert.deepEqual(
    planIds.map((id) => formatTokens(plans[id].monthlyTokens)),
    ["50K", "500K", "3M"],
  );
  assert.equal(formatTokens(1_500_000), "1.5M");
  assert.equal(formatTokens(999), "999");
});

test("lookup keys resolve to paid plans only", () => {
  assert.equal(planForLookupKey("pro_monthly"), "pro");
  assert.equal(planForLookupKey("team_monthly"), "team");
  assert.equal(planForLookupKey("legacy_monthly"), null);
  assert.equal(planForLookupKey(null), null);
  assert.equal(planForLookupKey(undefined), null);
});

test("effective plan follows Stripe's entitlement statuses", () => {
  assert.equal(effectivePlan(null), "free");
  for (const status of ENTITLED_STATUSES) {
    assert.equal(effectivePlan(record({ status })), "pro");
  }
  for (const status of ["canceled", "unpaid", "incomplete_expired"]) {
    assert.equal(effectivePlan(record({ status })), "free");
  }
  assert.equal(
    effectivePlan(
      record({
        plan: "free",
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        currentPeriodEnd: null,
      }),
    ),
    "free",
  );
});

test("only a live paid subscription can be changed in place", () => {
  assert.equal(hasPaidSubscription(null), false);
  assert.equal(hasPaidSubscription(record()), true);
  assert.equal(hasPaidSubscription(record({ status: "past_due" })), true);
  assert.equal(hasPaidSubscription(record({ status: "canceled" })), false);
  assert.equal(
    hasPaidSubscription(
      record({ plan: "free", stripeSubscriptionId: null, status: "active" }),
    ),
    false,
  );
});

test("a Stripe subscription maps onto the row shape", () => {
  assert.deepEqual(subscriptionRecordFrom(fakeSubscription(), "user_unit"), {
    userId: "user_unit",
    plan: "pro",
    status: "active",
    stripeCustomerId: "cus_unit",
    stripeSubscriptionId: "sub_unit",
    currentPeriodEnd: new Date(1_790_000_000 * 1000),
    cancelAtPeriodEnd: false,
  });
  const canceling = subscriptionRecordFrom(
    fakeSubscription({
      status: "past_due",
      cancel_at_period_end: true,
      customer: { id: "cus_expanded" },
    }),
    "user_other",
  );
  assert.equal(canceling.userId, "user_other");
  assert.equal(canceling.status, "past_due");
  assert.equal(canceling.cancelAtPeriodEnd, true);
  assert.equal(canceling.stripeCustomerId, "cus_expanded");
});

test("an unknown price lookup key never grants a paid plan", () => {
  const sub = fakeSubscription();
  sub.items.data[0].price.lookup_key = "legacy_monthly";
  assert.equal(subscriptionRecordFrom(sub, "user_unit").plan, "free");
  sub.items.data[0].price.lookup_key = null;
  assert.equal(subscriptionRecordFrom(sub, "user_unit").plan, "free");
});

test("the user is read from subscription metadata", () => {
  assert.equal(userIdOf(fakeSubscription()), "user_unit");
  assert.equal(userIdOf(fakeSubscription({ metadata: {} })), null);
  assert.equal(userIdOf(fakeSubscription({ metadata: { userId: "" } })), null);
});

test("usage months start at UTC midnight on the first", () => {
  assert.equal(
    monthStart(new Date("2026-09-22T15:00:00Z")).toISOString(),
    "2026-09-01T00:00:00.000Z",
  );
  assert.equal(
    monthStart(new Date("2026-12-31T23:59:59.999Z")).toISOString(),
    "2026-12-01T00:00:00.000Z",
  );
});

test("quota is exceeded exactly at the limit and never goes negative", () => {
  const limit = plans.free.monthlyTokens;
  assert.deepEqual(quotaFor("free", 50_000), {
    plan: "free",
    used: 50_000,
    limit,
    exceeded: true,
    remaining: 0,
  });
  assert.equal(quotaFor("free", 49_999).exceeded, false);
  assert.equal(quotaFor("free", 49_999).remaining, 1);
  assert.equal(quotaFor("free", 80_000).remaining, 0);
  assert.equal(quotaFor("team", 0).limit, plans.team.monthlyTokens);
});

// One GitHub question in the live run made 8 model calls, each resending the
// conversation so far, and spent 131.9K tokens against the 50K Free allowance
// because the quota was only checked when the message arrived.
async function runTurn(callTokens, plan = "free") {
  let used = 0;
  let stoppedWith;
  const calls = [];
  for (const tokens of callTokens) {
    if (stoppedWith) break;
    calls.push(tokens);
    await meterModelCall({
      record: async () => {
        used += tokens;
      },
      quota: async () => quotaFor(plan, used),
      cancel: (reason) => {
        stoppedWith = reason;
      },
    });
  }
  return { used, calls: calls.length, stoppedWith };
}

const LIVE_RUN_CALLS = [
  3_128, 6_000, 9_500, 13_000, 17_000, 21_500, 26_500, 32_203,
];

test("a reply stops at the model call that uses up the allowance", async () => {
  const turn = await runTurn(LIVE_RUN_CALLS);
  assert.equal(turn.stoppedWith, QUOTA_EXCEEDED_MESSAGE);
  assert.equal(turn.calls, 6);
  assert.ok(turn.used >= plans.free.monthlyTokens);
  assert.ok(turn.used < 131_900);
});

test("a reply within the allowance runs every model call", async () => {
  const turn = await runTurn(LIVE_RUN_CALLS, "pro");
  assert.equal(turn.stoppedWith, undefined);
  assert.equal(turn.calls, LIVE_RUN_CALLS.length);
});

test("a metering failure is logged and does not stop the reply", async () => {
  const realError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args[0]);
  let cancelled = false;
  try {
    await meterModelCall({
      record: async () => {
        throw new Error("database unavailable");
      },
      quota: async () => quotaFor("free", 1_000_000),
      cancel: () => {
        cancelled = true;
      },
    });
  } finally {
    console.error = realError;
  }
  assert.equal(cancelled, false);
  assert.deepEqual(logged, ["agent usage was not recorded"]);
});

// A fake provider for the metering middleware: it streams `chunks` words of
// text, then reports usage, and can be stopped part way like a user's Stop.
function streamingModel(
  { inputTokens, outputTokens } = { inputTokens: 2_608, outputTokens: 1_190 },
) {
  const seen = [];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      seen.push(options);
      return {
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            for (let word = 0; word < 50; word++) {
              if (options.abortSignal?.aborted) return;
              controller.enqueue({
                type: "text-delta",
                id: "t",
                delta: "lighthouse ",
              });
              await new Promise((resolve) => setTimeout(resolve, 1));
            }
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: {
                  total: inputTokens,
                  noCache: inputTokens,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: {
                  total: outputTokens,
                  text: outputTokens,
                  reasoning: 0,
                },
              },
            });
            controller.close();
          },
        }),
      };
    },
  });
  return { model, seen };
}

function memoryMeter() {
  const rows = new Map();
  return {
    rows,
    async reserve(key, charge) {
      rows.set(key, { ...charge, settled: false });
    },
    async settle(key, charge) {
      if (rows.has(key)) rows.set(key, { ...charge, settled: true });
    },
  };
}

const QUESTION = {
  system: "You are the app's assistant. ".repeat(40),
  prompt: "Summarise my open GitHub issues.",
  tools: {
    list_issues: tool({
      description: "Lists the signed-in user's GitHub issues.",
      inputSchema: jsonSchema({
        type: "object",
        properties: { state: { type: "string", enum: ["open", "closed"] } },
      }),
    }),
  },
};

function metered(model, meter) {
  return wrapLanguageModel({ model, middleware: meteringMiddleware(meter) });
}

test("a finished call is charged what the provider reported, once", async () => {
  const meter = memoryMeter();
  const { model } = streamingModel();
  const result = streamText({ model: metered(model, meter), ...QUESTION });
  await result.consumeStream();
  assert.deepEqual(
    [...meter.rows.values()],
    [{ inputTokens: 2_608, outputTokens: 1_190, settled: true }],
  );
});

test("metered calls refuse files before reserving or calling the provider", async () => {
  const meter = memoryMeter();
  const { model, seen } = streamingModel();
  const errors = [];
  const result = streamText({
    model: metered(model, meter),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "file",
            mediaType: "application/pdf",
            data: new Uint8Array([37, 80, 68, 70]),
          },
        ],
      },
    ],
    maxRetries: 0,
    onError: ({ error }) => errors.push(error.message),
  });
  await result.consumeStream();
  assert.deepEqual(errors, [
    "Attachments are not supported in metered model calls.",
  ]);
  assert.equal(seen.length, 0);
  assert.equal(meter.rows.size, 0);
});

test("a call stopped part way keeps the most it could cost", async () => {
  const meter = memoryMeter();
  const { model, seen } = streamingModel();
  const stop = new AbortController();
  const result = streamText({
    model: metered(model, meter),
    ...QUESTION,
    abortSignal: stop.signal,
  });
  for await (const part of result.fullStream) {
    if (part.type === "text-delta") stop.abort();
  }
  const [row] = [...meter.rows.values()];
  const request = { prompt: seen[0].prompt, tools: seen[0].tools };
  assert.equal(row.settled, false);
  assert.equal(row.inputTokens, Buffer.byteLength(JSON.stringify(request)));
  assert.ok(row.inputTokens > QUESTION.system.length + QUESTION.prompt.length);
  assert.equal(row.outputTokens, MAX_OUTPUT_TOKENS);
});

test("every call's output is clamped to the cap the reservation holds", async () => {
  const { model, seen } = streamingModel();
  const asked = [undefined, 32_768, 1_000];
  for (const maxOutputTokens of asked) {
    const result = streamText({
      model: metered(model, memoryMeter()),
      ...QUESTION,
      maxOutputTokens,
    });
    await result.consumeStream();
  }
  assert.deepEqual(
    seen.map((call) => call.maxOutputTokens),
    [MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS, 1_000],
  );
});

function failingModel(error) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls++;
      throw error;
    },
  });
  return { model, calls: () => calls };
}

async function drain(model, meter, options = {}) {
  await streamText({
    model: metered(model, meter),
    ...QUESTION,
    maxRetries: 0,
    onError: () => {},
    ...options,
  }).consumeStream();
}

test("a call the provider refuses before generating is not charged", async () => {
  const meter = memoryMeter();
  const refusal = new APICallError({
    message: "Rate limited",
    url: "https://ai-gateway.vercel.sh/v1/ai/language-model",
    requestBodyValues: {},
    statusCode: 429,
  });
  await drain(failingModel(refusal).model, meter);
  assert.deepEqual(
    [...meter.rows.values()],
    [{ inputTokens: 0, outputTokens: 0, settled: true }],
  );
});

test("a call that fails without a refusal keeps the most it could cost", async () => {
  for (const error of [
    new Error("socket hang up"),
    new APICallError({
      message: "Bad gateway",
      url: "https://ai-gateway.vercel.sh/v1/ai/language-model",
      requestBodyValues: {},
      statusCode: 502,
    }),
    new APICallError({
      message: "Timed out",
      url: "https://ai-gateway.vercel.sh/v1/ai/language-model",
      requestBodyValues: {},
      statusCode: 408,
    }),
  ]) {
    const meter = memoryMeter();
    await drain(failingModel(error).model, meter);
    const [row] = [...meter.rows.values()];
    assert.equal(row.settled, false, error.message);
    assert.equal(row.outputTokens, MAX_OUTPUT_TOKENS, error.message);
  }
});

test("a stream that fails after writing keeps the most it could cost", async () => {
  const meter = memoryMeter();
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "t" });
          controller.enqueue({ type: "text-delta", id: "t", delta: "half a" });
          controller.enqueue({
            type: "error",
            error: new Error("upstream reset"),
          });
          controller.close();
        },
      }),
    }),
  });
  await drain(model, meter);
  const [row] = [...meter.rows.values()];
  assert.equal(row.settled, false);
  assert.equal(row.outputTokens, MAX_OUTPUT_TOKENS);
});

test("a call stopped before its first chunk keeps the most it could cost", async () => {
  const meter = memoryMeter();
  const stop = new AbortController();
  const model = new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      stop.abort();
      abortSignal?.throwIfAborted();
      throw new Error("unreachable");
    },
  });
  await drain(model, meter, { abortSignal: stop.signal });
  const [row] = [...meter.rows.values()];
  assert.equal(row.settled, false);
  assert.equal(row.outputTokens, MAX_OUTPUT_TOKENS);
});

test("a total the provider leaves out keeps its reservation", async () => {
  for (const [inputTokens, outputTokens] of [
    [undefined, 900],
    [2_000, undefined],
    [undefined, undefined],
  ]) {
    const meter = memoryMeter();
    const { model, seen } = streamingModel({ inputTokens, outputTokens });
    await drain(model, meter);
    const reserved = Buffer.byteLength(
      JSON.stringify({ prompt: seen[0].prompt, tools: seen[0].tools }),
    );
    assert.deepEqual(
      [...meter.rows.values()],
      [
        {
          inputTokens: inputTokens ?? reserved,
          outputTokens: outputTokens ?? MAX_OUTPUT_TOKENS,
          settled: true,
        },
      ],
    );
  }
});

test("a call that cannot be reserved is not sent", async () => {
  const { model, seen } = streamingModel();
  const meter = {
    async reserve() {
      throw new Error("database unavailable");
    },
    async settle() {
      throw new Error("settled a call that was never reserved");
    },
  };
  let failure;
  await drain(model, meter, {
    onError: ({ error }) => {
      failure = error;
    },
  });
  assert.equal(seen.length, 0);
  assert.equal(failure?.message, "database unavailable");
});

test("each call is charged on its own row, even an identical retry", async () => {
  const meter = memoryMeter();
  for (let attempt = 0; attempt < 2; attempt++) {
    const { model } = streamingModel();
    await drain(model, meter);
  }
  assert.equal(meter.rows.size, 2);
});

test("a session no user started is not metered", async () => {
  const { model, seen } = streamingModel();
  await streamText({
    model: metered(model, null),
    ...QUESTION,
  }).consumeStream();
  assert.equal(seen[0].maxOutputTokens, MAX_OUTPUT_TOKENS);
});

test("legacy usage settles a streamed call on its own row, separate from Eve events", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  const { legacyCallMeter, recordLegacyUsage } = await import(
    "../lib/billing/legacy-usage.ts"
  );
  const queries = [];
  const db = drizzle({
    client: {
      query(sql, params) {
        queries.push({ sql, params });
        return { rows: [{ ok: 1 }] };
      },
      transaction: async (batch) => batch,
    },
  });
  const meter = legacyCallMeter(db, "owner", "session");
  const { model } = streamingModel();
  const result = streamText({ model: metered(model, meter), ...QUESTION });
  await result.consumeStream();
  assert.equal(queries.length, 3);
  const [lock, reserve, settle] = queries;
  assert.match(lock.sql, /pg_advisory_xact_lock/);
  assert.deepEqual(lock.params, ["owner"]);
  assert.doesNotMatch(reserve.sql, /usage_key|settled|on conflict/);
  const [, line, index] = reserve.params;
  assert.ok(line < 0);
  assert.deepEqual(settle.params, [
    2608,
    1190,
    "owner",
    "session",
    line,
    index,
  ]);
  await recordLegacyUsage(db, {
    sessionId: "session",
    userId: "owner",
    turnId: null,
    streamLine: 3,
    streamIndex: 0,
    inputTokens: 3,
    outputTokens: 4,
  });
  assert.match(
    queries[3].sql,
    /on conflict .*stream_line.*stream_index.*do nothing/,
  );
  assert.deepEqual(queries[3].params, ["session", 3, 0, null, "owner", 3, 4]);
});

// Exercise the generated app against the migrated PostgreSQL service in CI.
// Use a dedicated opt-in URL so ordinary billing tests stay offline.
test("concurrent sessions and scheduled turns share the monthly allowance", {
  skip: !process.env.BILLING_TEST_DATABASE_URL,
  timeout: 30_000,
}, async (t) => {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/neon-http");
  const { reserveUsage } = await import("../lib/billing/reservation.ts");
  const pool = new Pool({
    connectionString: process.env.BILLING_TEST_DATABASE_URL,
  });
  const user = crypto.randomUUID();
  t.after(async () => {
    try {
      await pool.query('DELETE FROM "user" WHERE id = $1', [user]);
    } finally {
      await pool.end();
    }
  });
  // Run Drizzle's Neon batch verbatim, one PostgreSQL connection per transaction.
  const db = drizzle({
    client: {
      query: (text, values) => ({ text, values }),
      async transaction(batch) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const results = [];
          for (const query of batch) results.push(await client.query(query));
          await client.query("COMMIT");
          return results;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      },
    },
  });
  await pool.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)', [
    user,
    "Quota test",
    `${user}@example.invalid`,
  ]);
  const reserve = (session, tokens) =>
    reserveUsage(db, user, session, `call:${crypto.randomUUID()}`, {
      inputTokens: tokens - 1,
      outputTokens: 1,
    });
  await assert.rejects(reserve("no-plan", 1), /Insufficient monthly tokens/);
  await pool.query(
    "INSERT INTO subscription (user_id, plan, status) VALUES ($1, 'free', 'active')",
    [user],
  );
  const attempts = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      reserve(`chat-${i}`, plans.free.monthlyTokens / 2),
    ),
  );
  for (const result of attempts) {
    if (result.status === "rejected")
      assert.match(result.reason.message, /Insufficient monthly tokens/);
  }
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 2);
  await assert.rejects(reserve("scheduled", 1), /Insufficient monthly tokens/);
  await pool.query(
    "UPDATE agent_usage SET input_tokens = 0, settled = true WHERE user_id = $1",
    [user],
  );
  await reserve("scheduled", plans.free.monthlyTokens - 2);
  await assert.rejects(reserve("queued", 1), /Insufficient monthly tokens/);
  await pool.query("UPDATE subscription SET plan = 'pro' WHERE user_id = $1", [
    user,
  ]);
  await reserve("paid", 1);
  await pool.query(
    "UPDATE subscription SET status = 'canceled' WHERE user_id = $1",
    [user],
  );
  await assert.rejects(reserve("downgraded", 1), /Insufficient monthly tokens/);
});
