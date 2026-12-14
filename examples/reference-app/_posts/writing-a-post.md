---
title: "Writing a post"
excerpt: "Everything the blog needs is a Markdown file in _posts. Here is the front matter it expects and what happens at build time."
date: "2026-02-03T09:00:00.000Z"
author:
  name: "Reference Team"
  role: "ai-startup"
---

Add a file to `_posts` and you have a post. The filename becomes the URL, so
`_posts/writing-a-post.md` is served at `/blog/writing-a-post`.

## Front matter

Four fields are required, and the build fails loudly if one is missing or the
date will not parse:

```yaml
---
title: "Writing a post"
excerpt: "A sentence or two for the index and the page description."
date: "2026-02-03T09:00:00.000Z"
author:
  name: "Reference Team"
  role: "ai-startup"
---
```

`role` is the only optional one. Dates are ISO 8601 and sort the index newest
first, which also decides which post is featured at the top.

## What happens at build

`getAllPosts()` reads the directory once during `next build`, so the index and
every post are prerendered to static HTML. Nothing touches the filesystem when
a reader arrives. Because the set of posts is fixed at build time, the slug
route sets `dynamicParams = false` and an unknown URL is a plain 404 rather
than a server render that fails looking for a file.

Markdown becomes HTML through `remark`, with sanitizing left on. Raw HTML in a
post is dropped instead of rendered.
