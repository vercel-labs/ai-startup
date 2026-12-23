import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cutShort,
  appStopReason,
  quotaExceeded,
  transcriptMessages,
  unsentText,
} from "../lib/agent/turn.ts";

import {
  connectionDescription,
  focusDiscovery,
} from "../lib/agent/discovery.ts";

const started = {
  type: "turn.started",
  data: {
    cause: { deliveryId: "dlv_message" },
    follows: null,
    turnId: "turn_0",
  },
};

// Copied from the live stream after the usage meter's `ctx.cancel()` stopped a
// reply on eve 1.10.0: no `cause`, which the chat used to require.
test("a hook's cancel, as eve sends it, reads as stopped by the app", () => {
  const events = [
    started,
    {
      type: "turn.settled",
      data: { outcome: "cancelled", turnId: "turn_0" },
      scope: { turnId: "turn_0" },
    },
  ];
  assert.equal(appStopReason(events, "turn_0"), "unknown");
});

test("a hook's cancel named the way eve documents it reads as stopped by the app", () => {
  const events = [
    started,
    {
      type: "turn.settled",
      data: {
        cause: { hook: "usage" },
        outcome: "cancelled",
        turnId: "turn_0",
      },
    },
  ];
  assert.equal(appStopReason(events, "turn_0"), "quota");
});

test("the user's own Stop is not reported as the app's", () => {
  const events = [
    started,
    {
      type: "turn.settled",
      data: {
        cause: { deliveryId: "dlv_stop" },
        outcome: "cancelled",
        turnId: "turn_0",
      },
    },
  ];
  assert.equal(appStopReason(events, "turn_0"), undefined);
});

test("a completed turn, or another turn's cancel, is not a stop", () => {
  const events = [
    {
      type: "turn.settled",
      data: { outcome: "cancelled", turnId: "turn_0" },
    },
    {
      type: "turn.settled",
      data: { outcome: "completed", turnId: "turn_1" },
    },
  ];
  assert.equal(appStopReason(events, "turn_1"), undefined);
  assert.equal(appStopReason(events, "turn_2"), undefined);
});

function settledCall(turnId, runId, finishReason) {
  return {
    type: "model.settled",
    data: { outcome: "completed", runId, finishReason },
    scope: { turnId, runId },
  };
}

test("a reply whose last call hit the output cap reads as cut short", () => {
  const events = [
    started,
    settledCall("turn_0", "run_0", "tool-calls"),
    settledCall("turn_0", "run_1", "length"),
  ];
  assert.equal(cutShort(events, "turn_0"), true);
});

test("a reply that finished, or hit the cap only before a later call, is not cut short", () => {
  const events = [
    started,
    settledCall("turn_0", "run_0", "length"),
    settledCall("turn_0", "run_1", "stop"),
    settledCall("turn_1", "run_2", "length"),
  ];
  assert.equal(cutShort(events, "turn_0"), false);
  assert.equal(cutShort(events, "turn_2"), false);
});

const NONE = new Set();

function users(messages) {
  return messages.filter((message) => message.role === "user");
}

// A real eve client against a channel that refuses the message the way the
// usage meter does: eve keeps the optimistic copy, marked failed. Before, the
// transcript drew that copy as sent and the composer got the text back too, so
// a retry showed the same message twice.
test("a refused message shows once, not sent, and its retry replaces it", async () => {
  const { SessionStore, ClientError } = await import("eve/client");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ error: "You have used this month's tokens." }),
      { status: 403, headers: { "content-type": "application/json" } },
    );
  const store = new SessionStore({ baseUrl: "http://localhost:3000" });
  const release = store.observe();
  try {
    await assert.rejects(
      store.send({ message: "Write a short story." }),
      (error) => ClientError.is(error) && error.status === 403,
    );
    const [refused] = users(transcriptMessages(store.snapshot.messages, NONE));
    assert.equal(unsentText(refused), "Write a short story.");

    const resent = new Set([refused.id]);
    await assert.rejects(store.send({ message: unsentText(refused) }));
    const shown = users(transcriptMessages(store.snapshot.messages, resent));
    assert.equal(shown.length, 1);
    assert.notEqual(shown[0].id, refused.id);
    assert.equal(unsentText(shown[0]), "Write a short story.");
  } finally {
    release();
    globalThis.fetch = realFetch;
  }
});

// eve's own server, faked at fetch: the message route accepts the send, and
// the session stream then settles that delivery without the agent reading it.
function acceptThenSettleUnread() {
  let sends = 0;
  let tail = 0;
  const lines = [];
  const at = new Date().toISOString();
  return async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (init.method === "POST") {
      sends += 1;
      tail = lines.length;
      const deliveryId = `dlv_${sends}`;
      lines.push(
        {
          at,
          facts: [
            {
              type: "delivery.admitted",
              data: { deliveryId, source: { channel: "web" } },
            },
          ],
        },
        {
          at,
          facts: [
            {
              type: "delivery.settled",
              data: { deliveryId, outcome: "refused", reason: "Over quota" },
            },
          ],
        },
      );
      return Response.json(
        { sessionId: "ses_unit", deliveryId },
        { headers: { "x-eve-session-id": "ses_unit" } },
      );
    }
    assert.equal(pathname, "/eve/v1/session/ses_unit/stream");
    const from = Number(searchParams.get("startIndex") ?? 0);
    return new Response(
      lines
        .slice(from)
        .map((line) => `${JSON.stringify(line)}\n`)
        .join(""),
      {
        headers: {
          "content-type": "application/x-ndjson",
          "x-eve-stream-version": "27",
          "x-eve-stream-tail-index": String(tail),
        },
      },
    );
  };
}

// Resolves once the store's snapshot has `count` user messages marked failed.
function failedUsers(store, count) {
  const done = () =>
    users(store.snapshot.messages).filter((message) => unsentText(message))
      .length >= count;
  return new Promise((resolve) => {
    if (done()) return resolve();
    const unsubscribe = store.subscribe(() => {
      if (!done()) return;
      unsubscribe();
      resolve();
    });
  });
}

// eve 1.10.0 can also fail a message after accepting it: the send resolves,
// and the failure arrives later on the stream, where no catch sees it.
test("a message eve accepts and then settles unread shows as not sent", async () => {
  const { SessionStore } = await import("eve/client");
  const realFetch = globalThis.fetch;
  globalThis.fetch = acceptThenSettleUnread();
  const store = new SessionStore({ baseUrl: "http://localhost:3000" });
  const release = store.observe();
  try {
    await store.send({ message: "Write a short story." });
    await failedUsers(store, 1);
    const [first] = users(transcriptMessages(store.snapshot.messages, NONE));
    assert.equal(unsentText(first), "Write a short story.");

    await store.send({ message: unsentText(first) });
    await failedUsers(store, 2);
    const shown = users(
      transcriptMessages(store.snapshot.messages, new Set([first.id])),
    );
    assert.equal(shown.length, 1);
    assert.notEqual(shown[0].id, first.id);
    assert.equal(unsentText(shown[0]), "Write a short story.");
  } finally {
    release();
    globalThis.fetch = realFetch;
  }
});

test("a sent message has nothing to retry", () => {
  const message = {
    id: "m",
    role: "user",
    metadata: { status: "submitted" },
    parts: [{ type: "text", text: "hi" }],
  };
  assert.equal(unsentText(message), undefined);
  assert.equal(
    unsentText({
      ...message,
      role: "assistant",
      metadata: { status: "failed" },
    }),
    undefined,
  );
});

test("a reply eve continued past the cap reads as cut short only if every continuation hit it too", () => {
  const continued = [
    started,
    settledCall("turn_0", "run_0", "length"),
    settledCall("turn_0", "run_1", "length"),
    settledCall("turn_0", "run_2", "stop"),
  ];
  assert.equal(cutShort(continued, "turn_0"), false);
  const exhausted = [
    started,
    ...["run_0", "run_1", "run_2", "run_3"].map((runId) =>
      settledCall("turn_0", runId, "length"),
    ),
  ];
  assert.equal(cutShort(exhausted, "turn_0"), true);
});

test("schedule times preserve the creator's wall clock and exact complex patterns", async () => {
  const { scheduleTiming } = await import("../lib/agent/schedule-display.ts");
  assert.equal(
    scheduleTiming({ type: "delay", minutes: 1 }),
    "1 minute after approval",
  );
  assert.equal(
    scheduleTiming({
      type: "single",
      at: "2027-01-01T00:05",
      timezone: "Asia/Tokyo",
    }),
    "Jan 1, 2027 at 12:05 AM · Asia/Tokyo",
  );
  assert.equal(
    scheduleTiming({ type: "cron", cron: "30 13 * * 1" }),
    "Every Monday at 1:30 PM · UTC",
  );
  assert.equal(
    scheduleTiming({ type: "cron", cron: "*/15 8-17 * * 1-5" }),
    "Cron · */15 8-17 * * 1-5 · UTC",
  );
});

test("local chat history preserves ownership, pagination and delivery order", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { chatIndex } = await import("../lib/agent/local-chats.ts");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const chats = chatIndex(db);
  let now = 0;
  t.mock.method(Date, "now", () => ++now);
  chats.record("alice", "one", "Original");
  chats.record("alice", "two", "Recent");
  chats.record("bob", "one", "Other");
  chats.touch("bob", "one");
  assert.equal(chats.owns("alice", "one"), true);
  assert.equal(chats.owns("bob", "one"), false);
  assert.deepEqual(chats.recent("bob", null, 10), []);
  const [head] = chats.recent("alice", null, 1);
  assert.equal(head.id, "two");
  chats.record("alice", "three", "Newer during pagination");
  assert.deepEqual(
    chats.recent("alice", head, 1).map(({ id, title }) => ({ id, title })),
    [{ id: "one", title: "Original" }],
  );
  chats.touch("alice", "one");
  assert.equal(chats.recent("alice", null, 1)[0].id, "one");
});

test("chat failures explain the next step without displaying raw errors", async (t) => {
  const { ClientError } = await import("eve/client");
  const { requestFailure, replyFailure } = await import(
    "../lib/agent/errors.ts"
  );
  const failure = (status, code) =>
    requestFailure(
      new ClientError(status, JSON.stringify({ code, error: "private data" })),
    );
  assert.match(failure(401), /Sign in/);
  assert.match(failure(403, "quota_exceeded"), /tokens/);
  assert.match(failure(403, "plan_required"), /plan/);
  assert.match(failure(403, "session_not_found"), /your account/);
  assert.equal(
    failure(410, "session_expired"),
    "This chat has expired. Start a new chat.",
  );
  assert.match(failure(409, "session_stranded"), /version.*new chat/);
  assert.match(
    failure(409, "session_version_unsupported"),
    /version.*new chat/,
  );
  assert.match(failure(429), /Wait/);
  assert.match(failure(503, "chat_index_failed"), /accepted/);
  assert.doesNotMatch(failure(403), /private data/);
  assert.doesNotMatch(failure(500), /private data/);
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  const message = 'Failed query: insert into "agent_usage" private data';
  process.env.NODE_ENV = "development";
  assert.match(replyFailure(message), /db:check/);
  assert.doesNotMatch(replyFailure(message), /private data/);
  process.env.NODE_ENV = "production";
  assert.doesNotMatch(replyFailure(message), /db:check|private data/);
  const testMode = replyFailure(
    "This team uses billing test mode. private data",
  );
  assert.match(testMode, /AI Gateway.*live billing/);
  assert.match(
    replyFailure("Insufficient monthly tokens for this model call."),
    /shorter chat.*Billing/,
  );
  assert.doesNotMatch(testMode, /private data|retry/);
});

test("only unattributed stops with usage in this turn need a quota check", () => {
  const usage = { type: "usage.recorded", scope: { turnId: "turn_0" } };
  const reason = (cause, spend = usage) =>
    appStopReason(
      [
        started,
        spend,
        {
          type: "turn.settled",
          data: { outcome: "cancelled", turnId: "turn_0", cause },
        },
      ],
      "turn_0",
    );
  assert.equal(reason(), "check-quota");
  assert.equal(
    reason(undefined, { ...usage, scope: { turnId: "turn_1" } }),
    "unknown",
  );
  assert.equal(reason({ hook: "maintenance" }), "unknown");
  assert.equal(reason({ deliveryId: "stop" }), undefined);
  assert.equal(reason({ hook: "usage" }), "quota");
});

test("a cause-less stop only reports quota when confirmed for the signed-in user", async (t) => {
  const controller = new AbortController();
  const responses = [
    Response.json({ exceeded: true }),
    Response.json({ exceeded: false }),
    Response.json({ exceeded: true }, { status: 401 }),
    new Response("unavailable"),
  ];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    const response = responses.shift();
    if (!response) throw Error("offline");
    return response;
  });
  for (const expected of [true, false, false, false, false]) {
    assert.equal(await quotaExceeded(controller.signal), expected);
  }
  assert.deepEqual(requests[0], {
    url: "/api/billing/quota",
    options: { cache: "no-store", signal: controller.signal },
  });
});

const search = { type: "function", name: "eve__search", inputSchema: {} };
const call = { type: "function", name: "eve__tool", inputSchema: {} };
const fetchPage = {
  tool: "notion__notion-fetch",
  signature: "notion__notion-fetch(input: { id: string })",
};
function lookup(id, query, results) {
  return [
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolName: search.name,
          toolCallId: id,
          input: { query },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolName: search.name,
          toolCallId: id,
          output: { type: "json", value: { results, remaining: 2 } },
        },
      ],
    },
  ];
}

test("Notion advertises a direct page fetch and discovery requests small result sets", () => {
  assert.match(
    connectionDescription("notion", "Notion"),
    /eve__tool\(\{ name: "notion__notion-fetch", input: \{ id \}/,
  );
  assert.equal(connectionDescription("github", "GitHub"), "GitHub");
  const { tools } = focusDiscovery({ prompt: [], tools: [search, call] });
  assert.deepEqual(tools[0].inputSchema.required, ["query", "limit"]);
  assert.equal(tools[0].inputSchema.properties.limit.maximum, 3);
  assert.equal(tools[1], call);
});

test("exact or overlapping searches reuse signatures and move on to execution", () => {
  const matches = [
    fetchPage,
    ...Array.from({ length: 9 }, (_, i) => ({
      tool: "notion__other" + i,
      signature: "details",
    })),
  ];
  const first = lookup("a", "notion__ fetch page", matches);
  const tools = [search, call];
  const exact = focusDiscovery({
    tools,
    prompt: lookup("b", fetchPage.tool, [fetchPage]),
  });
  assert.deepEqual(exact.tools, [call]);
  const targeted = focusDiscovery({
    tools,
    prompt: lookup("fetch", "notion__fetch", matches),
  });
  assert.deepEqual(targeted.tools, [call]);
  assert.deepEqual(targeted.prompt[1].content[0].output.value.results, [
    fetchPage,
  ]);

  const repeated = lookup("c", "notion__ get page", [fetchPage]);
  const { prompt, tools: next } = focusDiscovery({
    tools,
    prompt: [...first, ...repeated],
  });
  const firstResult = prompt[1].content[0].output.value;
  assert.equal(firstResult.results.length, 3);
  assert.equal(firstResult.remaining, 9);
  assert.deepEqual(firstResult.results[0], fetchPage);
  assert.deepEqual(prompt[3].content[0].output.value.results, [
    { tool: fetchPage.tool, alreadyListed: true },
  ]);
  assert.deepEqual(next, [call]);
  assert.equal(matches.length, 10);
  const read = {
    role: "tool",
    content: [{ ...repeated[1].content[0], toolName: call.name }],
  };
  const after = focusDiscovery({
    tools,
    prompt: [...prompt, { role: "assistant", content: [] }, read],
  });
  assert.equal(after.tools.length, 2);
  assert.deepEqual(after.prompt.at(-1), read);
  const fresh = focusDiscovery({
    tools,
    prompt: [...first, { role: "user", content: [] }, ...repeated],
  });
  assert.deepEqual(fresh.prompt.at(-1).content[0].output.value.results, [
    fetchPage,
  ]);
  assert.equal(fresh.tools.length, 2);
});

test("inline attachments respect the subscription budget even below the upload size cap", async () => {
  const { chatModel, uploadProblem } = await import(
    "../lib/agent/chat-models.ts"
  );
  const model = chatModel("auto");
  const file = { type: "application/pdf", size: 32 * 1024 };
  assert.equal(uploadProblem([file], model), undefined);
  assert.match(uploadProblem([file], model, 50_000), /more tokens/);
  assert.equal(uploadProblem([file], model, 100_000), undefined);
});

test("chat admits only enabled models, supported inline formats and bounded uploads", async () => {
  const { chatInput } = await import("../lib/agent/chat-input.ts");
  const { maxUploadBytes, uploadProblem, chatModel } = await import(
    "../lib/agent/chat-models.ts"
  );
  const model = chatModel("auto");
  const pdf = {
    type: "file",
    mediaType: "application/pdf",
    data: "data:application/pdf;base64,JVBERi0=",
  };
  assert.deepEqual(chatInput("auto", [pdf]), [
    { type: "application/pdf", size: 5 },
  ]);
  assert.throws(() => chatInput("unknown/paid", "hello"), { status: 400 });
  assert.throws(
    () => chatInput("auto", [{ ...pdf, data: "https://example.org/test.pdf" }]),
    { status: 415 },
  );
  assert.throws(
    () =>
      chatInput("auto", [{ ...pdf, data: "data:application/pdf;base64,Zm9v" }]),
    { status: 415 },
  );
  assert.throws(() => chatInput("auto", Array(5).fill(pdf)), { status: 415 });
  assert.ok(
    uploadProblem(
      [
        { type: "image/png", size: maxUploadBytes },
        { type: "image/jpeg", size: 1 },
      ],
      model,
    ),
  );
});

test("a text-only model omits unsupported files from earlier turns", async (t) => {
  const { inputMiddleware } = await import("../lib/agent/chat-input.ts");
  const { chatModels } = await import("../lib/agent/chat-models.ts");
  const id = "example/text";
  chatModels.push({ id, name: "Text", mediaTypes: [] });
  t.after(() => chatModels.pop());
  const text = { type: "text", text: "Take a note" };
  const params = {
    prompt: [
      {
        role: "user",
        content: [text, { type: "file", mediaType: "application/pdf" }],
      },
    ],
  };
  const result = await inputMiddleware(id).transformParams({ params });
  assert.deepEqual(result.prompt[0].content[0], text);
  assert.equal(result.prompt[0].content[1].type, "text");
  assert.throws(() => inputMiddleware("unknown/paid"));
});
