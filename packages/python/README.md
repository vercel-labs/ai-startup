# ai-startup (Python)

Generate a deployable AI-native startup: a marketing site, auth, a dashboard, and
an eve assistant wired to the integrations you pick.

This is the PyPI distribution of the npm CLI
[`ai-startup`](https://www.npmjs.com/package/ai-startup).
It runs the same bundled generator, so **Node.js 22.13 or newer must be on your
PATH** (the generated Next.js app needs it too).

```sh
pipx install ai-startup      # or: uv tool install ai-startup
ai-startup create my-startup
```

Run it once without installing:

```sh
uvx ai-startup create my-startup
```

Every flag matches the npm CLI; see `ai-startup help`. To use a specific Node
binary, set `AI_STARTUP_NODE=/path/to/node`.
