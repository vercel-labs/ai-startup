import type { EveToolPart } from "eve/react";

export function isWebTool(part: EveToolPart) {
  return part.name === "web_search" || part.name === "web_fetch";
}

export function webUrl(value: unknown) {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {
    return undefined;
  }
}

export function domain(url: URL) {
  return url.hostname.replace(/^www\./, "");
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Eve exposes Anthropic results directly, Parallel/Exa under results, OpenAI
// under sources and fetched pages as a single record. Never scan page bodies.
export function webSources(tools: EveToolPart[]) {
  const sources = new Map<string, { url: URL; title?: string }>();
  for (const { state, output } of tools) {
    if (state !== "completed" || !record(output) || output.error) continue;
    const results = Array.isArray(output)
      ? output
      : (output.results ?? output.sources ?? [output]);
    if (!Array.isArray(results)) continue;
    for (const result of results) {
      if (!record(result)) continue;
      const url = webUrl(result.url);
      if (!url) continue;
      const title =
        typeof result.title === "string" ? result.title.trim() : undefined;
      if (!sources.has(url.href) || title)
        sources.set(url.href, { url, title });
    }
  }
  return [...sources.values()];
}

export function webStatus(tools: EveToolPart[]) {
  if (tools.some((part) => part.state === "approval"))
    return "Needs your approval";
  if (tools.some((part) => part.state === "blocked"))
    return "Waiting for input";
  const active = tools.findLast(({ state }) =>
    ["streaming", "requested", "running"].includes(state),
  );
  if (active)
    return active.name === "web_search"
      ? "Searching the web…"
      : "Reading web pages…";
  const completed = tools.filter(
    ({ state, output }) =>
      state === "completed" && !(record(output) && output.error),
  );
  if (completed.length) {
    const searched = completed.some((part) => part.name === "web_search");
    const status = searched
      ? "Searched the web"
      : completed.length === 1
        ? "Read a web page"
        : "Read web pages";
    return completed.length === tools.length
      ? status
      : `${status} · Partial results`;
  }
  const search = tools.some((part) => part.name === "web_search");
  const action = search ? "Web search" : "Page request";
  if (tools.some((part) => part.state === "cancelled"))
    return `${action} cancelled`;
  if (tools.some((part) => part.state === "rejected"))
    return `${action} denied`;
  return `${action} failed`;
}
