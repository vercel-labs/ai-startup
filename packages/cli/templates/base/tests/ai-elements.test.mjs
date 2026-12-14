import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
} from "../components/ai-elements/chain-of-thought.tsx";
import {
  Tool,
  ToolContent,
  ToolHeader,
} from "../components/ai-elements/tool.tsx";

function attribute(markup, tag, name) {
  const element = markup.match(new RegExp(`<${tag}\\b[^>]*>`))?.[0];
  assert.ok(element, `no <${tag}> in ${markup}`);
  return element.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
}

test("the work header controls the panel it expands", () => {
  const markup = renderToStaticMarkup(
    h(
      ChainOfThought,
      { defaultOpen: true },
      h(ChainOfThoughtHeader, null, "Searched GitHub"),
      h(ChainOfThoughtContent, null, h("p", null, "Listed 3 repositories")),
    ),
  );
  const controls = attribute(markup, "button", "aria-controls");
  assert.ok(controls);
  assert.equal(attribute(markup, "button", "aria-expanded"), "true");
  const panel = markup.match(
    /<div\b[^>]*data-slot="collapsible-content"[^>]*>/,
  )?.[0];
  assert.ok(panel, markup);
  assert.match(panel, new RegExp(` id="${controls}"`));
  assert.match(panel, /data-state="open"/);
  assert.match(markup, /Listed 3 repositories/);
});

test("an open tool card rotates its chevron", () => {
  const markup = renderToStaticMarkup(
    h(
      Tool,
      { defaultOpen: true },
      h(ToolHeader, { type: "tool-search", state: "output-available" }),
      h(ToolContent, null, "result"),
    ),
  );
  const root = markup.match(/^<div\b[^>]*>/)?.[0];
  assert.match(root, /data-state="open"/);
  assert.match(attribute(markup, "div", "class"), /(^| )group( |$)/);
  assert.match(markup, /group-data-\[state=open\]:rotate-180/);
});
