---
title: "The assistant is on, and the limits are what hold it back"
excerpt: "Every signed-in user can talk to the model. What keeps a runaway session from billing you is the session limits, not an off switch."
date: "2026-02-24T09:00:00.000Z"
author:
  name: "Reference Team"
  role: "ai-startup"
---

The chat box on the dashboard works the moment you sign in. There is no flag to
flip and no second setup step: give the app an `AI_GATEWAY_API_KEY` or a
linked-project token and the assistant answers.

Signing in is the gate. Each conversation is bound to the user who started it,
so the only people who can spend against your key are the people you let
into your database. Every message still costs money against whoever owns that
key, which is why the limits below matter more than any toggle would.

## Limits are still not guarantees

`agent/agent.ts` sets `limits.sessionUsage` to pause at $10 of token cost or
40 million new input tokens. Crossing it pauses the session and asks before
continuing. There is also an idle session lifetime, an inherited default.

None of that is a spending cap. It is a set of speed bumps that make a runaway
loop expensive-but-bounded rather than unbounded. Read them, change them, and
watch your provider dashboard anyway.

## Where the boundaries are

The root agent has no shell. `bash`, `read_file`, and `write_file` are disabled
on it, and the only sandbox in the app belongs to the `coder` subagent, with
deny-all egress and a per-session identity. Consequential tools need server
authorization; approving a step never bypasses a session limit.
