import { searchIndex } from "../../docs/sections";

export function GET(request: Request) {
  const term = (new URL(request.url).searchParams.get("query") ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^(?:npx )?ai-startup(?:@latest)? /, "");

  function rank(item: (typeof searchIndex)[number]) {
    if (!term) return item.guide ? 0 : 1;
    const label = item.label.toLowerCase();
    if (item.commands.includes(term) || label === term) return 3;
    if (label.includes(term)) return 2;
    return item.text.includes(term) ? 1 : 0;
  }

  return Response.json(
    searchIndex
      .map((item) => ({ item, score: rank(item) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => ({
        id: item.href,
        url: item.href,
        type: item.guide ? "heading" : "page",
        content: item.label,
        breadcrumbs: item.guide ? [item.guide] : [],
      })),
  );
}
