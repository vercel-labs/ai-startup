// Anchor rendering. Base template files carry sentinel comment pairs; features
// declare what goes between them. Rendering is pure string work so the planner
// can put the finished text in the plan and `--dry-run` shows the real output.

import type { Anchor, ImportSpec, Injection } from "@ai-startup/feature-kit";
import { ResolveError } from "@ai-startup/feature-kit";

export interface AnchorContribution extends Injection {
  feature: string;
}

export interface RenderedAnchor {
  anchor: Anchor;
  kind: Injection["kind"];
  /** Feature ids contributing, in applied order. */
  features: string[];
  /** Body text, without the surrounding sentinels. */
  body: string;
  imports: ImportSpec[];
}

const DEFAULT_PRIORITY = 50;

function ordered(contributions: AnchorContribution[]): AnchorContribution[] {
  return [...contributions].sort((a, b) => {
    const byPriority =
      (a.priority ?? DEFAULT_PRIORITY) - (b.priority ?? DEFAULT_PRIORITY);
    if (byPriority !== 0) return byPriority;
    return a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : 0;
  });
}

/** Dedupe by module, merge named specifiers, sort everything. */
export function mergeImports(specs: ImportSpec[]): ImportSpec[] {
  const byModule = new Map<string, ImportSpec>();
  for (const spec of specs) {
    const key = `${spec.typeOnly ? "type:" : ""}${spec.from}`;
    const existing = byModule.get(key);
    if (!existing) {
      byModule.set(key, {
        ...spec,
        named: spec.named ? [...spec.named] : undefined,
      });
      continue;
    }
    if (spec.default && existing.default && spec.default !== existing.default) {
      throw new ResolveError(
        `Conflicting default import bindings for "${spec.from}": ${existing.default} and ${spec.default}.`,
      );
    }
    existing.default ??= spec.default;
    existing.sideEffect = existing.sideEffect || spec.sideEffect;
    if (spec.named)
      existing.named = [...new Set([...(existing.named ?? []), ...spec.named])];
  }
  return [...byModule.values()]
    .map((spec) => ({
      ...spec,
      named: spec.named ? [...spec.named].sort() : undefined,
    }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function renderImport(spec: ImportSpec): string {
  const keyword = spec.typeOnly ? "import type" : "import";
  if (spec.sideEffect && !spec.default && !spec.named?.length) {
    return `import "${spec.from}";`;
  }
  const clauses: string[] = [];
  if (spec.default) clauses.push(spec.default);
  if (spec.named?.length) clauses.push(`{ ${spec.named.join(", ")} }`);
  return `${keyword} ${clauses.join(", ")} from "${spec.from}";`;
}

/**
 * Collapses one anchor's contributions into a single body.
 *
 * `wrap` folds right to left so the lowest priority ends up outermost, which
 * is what makes provider nesting order predictable.
 */
export function renderAnchor(
  anchor: Anchor,
  contributions: AnchorContribution[],
  baseBody: string,
  regionIndent?: string,
): RenderedAnchor {
  const list = ordered(contributions);
  const kinds = new Set(list.map((entry) => entry.kind));
  if (kinds.size > 1) {
    throw new ResolveError(
      `Anchor "${anchor}" received mixed injection kinds (${[...kinds].join(", ")}) from ${list
        .map((entry) => entry.feature)
        .join(", ")}.`,
      list.map((entry) => entry.feature),
    );
  }
  const kind = list[0]?.kind ?? "append";
  // An empty region has no body to copy indentation from, so fall back to the
  // indentation of the sentinel itself.
  const indent = detectIndent(baseBody) || (regionIndent ?? "");

  let body: string;
  switch (kind) {
    case "wrap": {
      body = baseBody.trim();
      for (const entry of [...list].reverse()) {
        body = entry.content.replace("$children", body);
      }
      break;
    }
    case "compose": {
      const entries = list.map((entry) => `${entry.content},`);
      body = [...trimmedLines(baseBody), ...entries].join("\n");
      break;
    }
    case "merge": {
      const entries = list.map((entry) => entry.content.replace(/,\s*$/, ""));
      body = [...trimmedLines(baseBody), ...entries.map((e) => `${e},`)].join(
        "\n",
      );
      break;
    }
    default: {
      const entries = list.map((entry) => entry.content);
      body = [...trimmedLines(baseBody), ...entries].join("\n");
    }
  }

  return {
    anchor,
    kind,
    features: list.map((entry) => entry.feature),
    body: reindent(body, indent),
    imports: mergeImports(list.flatMap((entry) => entry.imports ?? [])),
  };
}

function trimmedLines(text: string): string[] {
  return text
    .split("\n")
    .filter((chunk) => chunk.trim() !== "")
    .map((chunk) => chunk.trim());
}

function detectIndent(body: string): string {
  for (const chunk of body.split("\n")) {
    if (chunk.trim() === "") continue;
    return chunk.slice(0, chunk.length - chunk.trimStart().length);
  }
  return "";
}

function reindent(body: string, indent: string): string {
  if (body === "") return "";
  return body
    .split("\n")
    .map((chunk) => (chunk.trim() === "" ? "" : `${indent}${chunk}`))
    .join("\n");
}

/* -------------------------------------------------------------------------- */
/* Sentinels                                                                  */

export const BEGIN = "ai-startup:begin";
export const END = "ai-startup:end";

export interface AnchorRegion {
  anchor: string;
  /** Index of the first character after the begin sentinel line. */
  bodyStart: number;
  bodyEnd: number;
  body: string;
  /** Index where hoisted imports belong (after the last top-level import). */
  indent: string;
}

const REGION_PATTERN = new RegExp(
  String.raw`^[ \t]*(?://\s*|\{?/\*\s*)${BEGIN}\s+([a-z-]+)\s*(?:\*/\}?)?[ \t]*$`,
);
const REGION_END_PATTERN = new RegExp(
  String.raw`^[ \t]*(?://\s*|\{?/\*\s*)${END}\s+([a-z-]+)\s*(?:\*/\}?)?[ \t]*$`,
);

/** Locates every `ai-startup:begin/end <anchor>` pair in a source file. */
export function findRegions(source: string): Map<string, AnchorRegion> {
  const lines = source.split("\n");
  const regions = new Map<string, AnchorRegion>();
  const open = new Map<string, { line: number; indent: string }>();

  for (const [index, text] of lines.entries()) {
    const begin = REGION_PATTERN.exec(text);
    if (begin) {
      const anchor = begin[1]!;
      if (open.has(anchor)) {
        throw new ResolveError(`Anchor "${anchor}" opened twice in one file.`);
      }
      open.set(anchor, {
        line: index,
        indent: text.slice(0, text.length - text.trimStart().length),
      });
      continue;
    }
    const end = REGION_END_PATTERN.exec(text);
    if (end) {
      const anchor = end[1]!;
      const start = open.get(anchor);
      if (!start) {
        throw new ResolveError(
          `Anchor "${anchor}" closed without being opened.`,
        );
      }
      open.delete(anchor);
      regions.set(anchor, {
        anchor,
        bodyStart: start.line + 1,
        bodyEnd: index,
        body: lines.slice(start.line + 1, index).join("\n"),
        indent: start.indent,
      });
    }
  }
  if (open.size > 0) {
    throw new ResolveError(
      `Unclosed anchor(s): ${[...open.keys()].sort().join(", ")}.`,
    );
  }
  return regions;
}

/**
 * Writes a rendered body back between its sentinels and hoists the imports the
 * contributions asked for. Sentinels stay in the output: they are the
 * documented, safe boundary for hand edits and for a future `add` command.
 */
export function applyRegion(
  source: string,
  anchor: string,
  body: string,
  imports: ImportSpec[],
): string {
  const regions = findRegions(source);
  const region = regions.get(anchor);
  if (!region) {
    throw new ResolveError(`Base template is missing anchor "${anchor}".`);
  }
  const lines = source.split("\n");
  const replaced = [
    ...lines.slice(0, region.bodyStart),
    ...(body === "" ? [] : body.split("\n")),
    ...lines.slice(region.bodyEnd),
  ];
  return hoistImports(replaced.join("\n"), imports);
}

/** Inserts import statements after the existing import block, deduped. */
export function hoistImports(source: string, imports: ImportSpec[]): string {
  if (imports.length === 0) return source;
  const lines = source.split("\n");
  let lastImport = -1;
  let directiveEnd = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]!.trim();
    if (/^["'](use client|use server|server-only)["'];?$/.test(trimmed)) {
      directiveEnd = index + 1;
      continue;
    }
    if (!/^import[\s{*"']/.test(trimmed) && !/^import\(/.test(trimmed))
      continue;
    // An import can span lines, and inserting between its first and last would
    // corrupt the statement. Advance to the line that terminates it.
    let end = index;
    while (end < lines.length - 1 && !lines[end]!.trimEnd().endsWith(";"))
      end += 1;
    lastImport = lines[end]!.trimEnd().endsWith(";") ? end : index;
    index = lastImport;
  }
  const insertAt = lastImport >= 0 ? lastImport + 1 : directiveEnd;
  const existing = new Set(lines.map((text) => text.trim()));
  const additions = imports
    .map(renderImport)
    .filter((statement) => !existing.has(statement));
  if (additions.length === 0) return source;
  return [
    ...lines.slice(0, insertAt),
    ...additions,
    ...lines.slice(insertAt),
  ].join("\n");
}
