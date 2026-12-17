---
title: "A starting point, not a demo"
excerpt: "Why this template ships a landing page, one sign-in, and a single small assistant instead of a tour of every SDK on the platform."
date: "2026-01-14T09:00:00.000Z"
author:
  name: "Reference Team"
  role: "ai-startup"
---

Most starter templates are catalogues. They wire up every service the platform
sells, put a card on the dashboard for each one, and leave you to delete the
nine you do not need before you can ship the one you do.

This one goes the other way. It has a marketing page, email and password
sign-in, a private dashboard, and one small assistant. That is the whole
surface. Everything else is a decision you get to make later.

## What that buys you

The parts that are here are actually finished. Sessions are validated on the
server, not guessed at in the browser. You can reopen a saved chat from the
sidebar and continue it from another device with the same account.
The UI components are vendored into the repository rather than pulled from a
package, which means you can open them and change them.

## What it deliberately leaves out

There is no jobs framework, no approval framework, and no generic integration
layer waiting for you to fill in. Those are the parts of a template that look
like progress and then have to be torn out. When you need a queue, add a queue.

The assistant is the same idea in miniature: `agent/instructions.md` for how it
should behave, `agent/tools/` for what it can do, and nothing in between.
