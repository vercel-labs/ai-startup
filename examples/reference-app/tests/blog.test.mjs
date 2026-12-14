import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownToHtml } from "../lib/blog/markdown.ts";
import { getAllPosts, getPostBySlug, getPostSlugs } from "../lib/blog/posts.ts";

test("every committed post parses into the shape the pages render", () => {
  const posts = getAllPosts();
  assert.ok(posts.length > 0, "_posts must contain at least one post");
  assert.equal(posts.length, getPostSlugs().length);

  for (const post of posts) {
    assert.match(post.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(post.title.length > 0);
    assert.ok(post.excerpt.length > 0);
    assert.ok(post.content.trim().length > 0);
    assert.ok(post.author.name.length > 0);
    assert.equal(post.date, new Date(post.date).toISOString());
  }
});

test("the index orders posts newest first", () => {
  const dates = getAllPosts().map((post) => post.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test("a known slug resolves and an unknown one does not throw", () => {
  const [first] = getPostSlugs();
  assert.equal(getPostBySlug(first)?.slug, first);
  assert.equal(getPostBySlug("no-such-post"), null);
});

test("a slug cannot be used to read outside _posts", () => {
  for (const slug of [
    "../package",
    "../../package",
    "/etc/passwd",
    "..%2Fpackage",
  ]) {
    assert.equal(getPostBySlug(slug), null);
  }
});

test("markdown becomes HTML and raw markup in a post is dropped", async () => {
  const html = await markdownToHtml(
    "## Heading\n\nA [link](https://example.com) and `code`.\n\n<img src=x onerror=alert(1)>\n",
  );
  assert.match(html, /<h2>Heading<\/h2>/);
  assert.match(html, /<a href="https:\/\/example\.com">link<\/a>/);
  assert.match(html, /<code>code<\/code>/);
  assert.doesNotMatch(html, /onerror/);
});
