import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cutShort,
  stoppedByApp,
  transcriptMessages,
  unsentText,
} from "../lib/agent/turn.ts";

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
  assert.equal(stoppedByApp(events, "turn_0"), true);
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
  assert.equal(stoppedByApp(events, "turn_0"), true);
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
  assert.equal(stoppedByApp(events, "turn_0"), false);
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
  assert.equal(stoppedByApp(events, "turn_1"), false);
  assert.equal(stoppedByApp(events, "turn_2"), false);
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
