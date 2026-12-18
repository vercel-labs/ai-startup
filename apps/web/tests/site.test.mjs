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

  async function search(query) {
    const response = await get(
      `/api/search?query=${encodeURIComponent(query)}`,
    );
    return response.json();
  }

  await t.test(
    "search groups highlighted matches under each guide",
    async () => {
      const results = await search("ai");
      const pages = new Set();
      let current;
      for (const result of results) {
        if (result.type === "page") {
          current = result.url;
          assert.ok(!pages.has(current));
          pages.add(current);
          assert.equal(result.breadcrumbs[0], "Docs");
        } else {
          assert.equal(result.url.split("#")[0], current);
          assert.equal(result.breadcrumbs, undefined);
        }
      }
      assert.ok(pages.size > 1);
      assert.ok(
        results.some(
          (result) =>
            result.type === "text" &&
            result.contentWithHighlights.some(
              (part) =>
                part.styles?.highlight && part.content.toLowerCase() === "ai",
            ),
        ),
      );
    },
  );

  await t.test(
    "CLI shortcuts still open the relevant guide or section",
    async () => {
      assert.equal(
        (await search("npx ai-startup doctor"))[0].url,
        "/docs/doctor",
      );
      assert.equal(
        (await search("list"))[0].url,
        "/docs/commands#list-options",
      );
      assert.equal((await search("owner"))[0].url, "/docs/workspaces");
      assert.deepEqual(await search("   "), []);
    },
  );
});
