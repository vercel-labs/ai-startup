import { structure } from "fumadocs-core/mdx-plugins/remark-structure";
import {
  createContentHighlighter,
  createSearchAPI,
} from "fumadocs-core/search/server";
import { guides } from "../../docs/sections";

// The Geistdocs dialog expects a page followed by its matching headings and text.
const indexes = guides.map(({ href, title, group, markdown }) => ({
  id: href,
  url: href,
  title,
  breadcrumbs: ["Docs", group || "Getting started"],
  // The page result already supplies the H1.
  structuredData: structure(markdown.replace(/^# .+\n/, ""), [], {
    types: ["heading", "paragraph", "blockquote", "tableCell", "code"],
  }),
}));

const search = createSearchAPI("advanced", { indexes });

// Route CLI names to their guides even when the page title uses plain language.
const commands: Record<string, string[]> = {
  "/docs/quick-start": ["create"],
  "/docs/workspaces": ["internal", "workspace", "owner"],
  "/docs/commands#command-help": ["help", "--help", "--version", "version"],
  "/docs/commands#list-options": ["list"],
  "/docs/setup": ["setup"],
  "/docs/doctor": ["doctor"],
  "/docs/add": ["add"],
  "/docs/pages": ["add pages", "add page"],
  "/docs/features": ["add features"],
  "/docs/connections": ["add connections"],
  "/docs/eve": ["list --registry", "--registry"],
};

export async function GET(request: Request) {
  const term = (new URL(request.url).searchParams.get("query") ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(?:npx )?ai-startup(?:@latest)? /, "");

  if (!term) return Response.json([]);

  const results = await search.search(term);
  const target = Object.keys(commands).find((url) =>
    commands[url].includes(term),
  );
  if (!target) return Response.json(results);

  // Keep the direct command shortcut and its matching snippets together.
  const [path] = target.split("#");
  const page = indexes.find((entry) => entry.url === path);
  if (!page) return Response.json(results);
  const belongsToPage = (url: string) => url.split("#")[0] === page.url;
  return Response.json([
    {
      id: page.id,
      type: "page",
      content: page.title,
      contentWithHighlights: createContentHighlighter(term).highlight(
        page.title,
      ),
      breadcrumbs: page.breadcrumbs,
      url: target,
    },
    ...results.filter(
      (item) => item.type !== "page" && belongsToPage(item.url),
    ),
    ...results.filter((item) => !belongsToPage(item.url)),
  ]);
}
