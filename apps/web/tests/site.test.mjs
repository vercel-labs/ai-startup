import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";

test("the standalone site serves the CLI homepage, guides and search", async (t) => {
  const app = next({ dev: false });
  t.after(() => app.close());
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function get(path) {
    const response = await fetch(origin + path, { redirect: "manual" });
    assert.equal(response.status, 200, path);
    return response;
  }

  const home = await (await get("/")).text();
  assert.match(home, /npx ai-startup/);
  assert.doesNotMatch(home, /href="\/(sign-up|pricing|dashboard)"/);
  for (const file of await readdir("public/docs")) {
    if (!file.endsWith(".md")) continue;
    const slug = file.slice(0, -3);
    const page = await get(slug === "overview" ? "/docs" : `/docs/${slug}`);
    const html = await page.text();
    assert.match(html, /href="\/docs\/workspaces"/);
    assert.doesNotMatch(html, /href="[a-z-]+\.md[#"']/);
    const markdown = await (await get(`/docs/${file}`)).text();
    assert.equal(markdown, await readFile(`public/docs/${file}`, "utf8"));
  }

  const results = await (
    await get("/api/search?query=npx+ai-startup+doctor")
  ).json();
  assert.equal(results[0].url, "/docs/doctor");
});
