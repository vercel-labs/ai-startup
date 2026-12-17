import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import {
  ActivityFeed,
  ScheduleReceipt,
  ToolActivity,
} from "../components/agent-activity.tsx";
import { integrationIds, integrations } from "../lib/integrations.ts";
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

test("connector calls show their logo while running, folded and expanded", () => {
  for (const id of integrationIds) {
    const part = {
      type: "tool",
      name: `${id}__search`,
      callId: "1",
      state: "running",
    };
    const mark = `data-connector="${id}"`;
    for (const element of [
      h(ActivityFeed, { parts: [part], busy: true }),
      h(ToolActivity, { part }),
    ]) {
      const html = renderToStaticMarkup(element);
      assert.ok(html.includes(mark), id);
      assert.ok(html.includes(integrations[id].name));
    }
    const done = { ...part, state: "completed" };
    const folded = renderToStaticMarkup(
      h(ActivityFeed, { parts: [done, { ...done, callId: "2" }], busy: false }),
    );
    assert.equal(folded.split(mark).length, 2);
  }
});

test("web searches and fetches share a single collapsed list of unique sources", () => {
  const search = {
    type: "tool",
    name: "web_search",
    state: "completed",
    label: "Search the full query",
    input: { query: "the full query" },
  };
  const url = "https://www.example.org/news";
  const parts = [
    {
      ...search,
      output: {
        results: [{ url, title: "Latest releases", excerpt: "raw excerpt" }],
      },
    },
    {
      ...search,
      output: [{ url: "https://another.org/", title: "Another story" }],
    },
    {
      ...search,
      output: {
        sources: [
          { url: "https://another.org" },
          { url: "https://third.org/article" },
          { url: "javascript:bad()" },
        ],
      },
    },
    { ...search, name: "web_fetch", output: { url, content: "raw page" } },
    {
      ...search,
      hidden: true,
      output: [{ url: "https://hidden.example.org/" }],
    },
  ];
  const html = renderToStaticMarkup(h(ActivityFeed, { parts, busy: false }));
  assert.match(html, /Searched the web · 3 sources/);
  assert.match(html, /lucide-globe/);
  assert.equal(html.match(/<summary/g)?.length, 1);
  assert.equal(html.match(/<a /g)?.length, 3);
  assert.match(html, /Latest releases/);
  assert.match(html, /Another story/);
  assert.match(html, /href="https:\/\/third.org\/article"/);
  assert.doesNotMatch(
    html,
    /<details[^>]* open|<button|Completed|the full query|raw |hidden.example|javascript:/,
  );
});

test("web status stays concise with no sources and keeps unrelated tools visible", () => {
  const search = {
    type: "tool",
    name: "web_search",
    callId: "one",
    input: { query: "long query" },
  };
  for (const [fields, message] of [
    [{ state: "running" }, "Searching the web…"],
    [{ state: "completed", output: { results: [] } }, "Searched the web"],
    [{ state: "completed", output: { error: "timeout" } }, "Web search failed"],
    [{ state: "cancelled" }, "Web search cancelled"],
    [{ state: "failed" }, "Web search failed"],
  ]) {
    const html = renderToStaticMarkup(
      h(ActivityFeed, {
        busy: fields.state === "running",
        parts: [{ ...search, ...fields }],
      }),
    );
    assert.ok(html.includes(message), html);
    assert.doesNotMatch(html, /<summary|<button|long query|0 sources/);
  }
  const html = renderToStaticMarkup(
    h(ActivityFeed, {
      busy: false,
      parts: [
        {
          ...search,
          state: "completed",
          output: { results: [{ url: "https://example.org/" }] },
        },
        {
          type: "tool",
          name: "schedule__tasks__create",
          callId: "two",
          state: "approval",
        },
      ],
    }),
  );
  assert.match(html, /Searched the web · 1 source</);
  assert.match(html, /Needs your approval/);
});

test("ordinary tools keep a generic icon", () => {
  const html = renderToStaticMarkup(
    h(ToolActivity, {
      part: {
        type: "tool",
        name: "read_file",
        state: "completed",
        callId: "test",
      },
    }),
  );
  assert.doesNotMatch(html, /data-connector/);
  assert.match(html, /Read file/);
});

test("tool status distinguishes failures, denials and pending approval", () => {
  const part = { type: "tool", name: "schedule__tasks__create", callId: "one" };
  const feed = (...states) =>
    renderToStaticMarkup(
      h(ActivityFeed, {
        parts: states.map((state, i) => ({
          ...part,
          callId: String(i),
          state,
        })),
        busy: false,
      }),
    );
  assert.match(feed("approval"), /Needs your approval/);
  assert.match(feed("completed"), /Create schedule · completed/);
  assert.match(
    feed("failed", "rejected", "completed"),
    /1 failed, 1 denied, 1 completed/,
  );
  assert.doesNotMatch(feed("cancelled"), /completed/);
});

test("schedule approval shows what runs and when before the user decides", async () => {
  const { ApprovalDetails } = await import("../components/agent-approval.tsx");
  const html = renderToStaticMarkup(
    h(ApprovalDetails, {
      call: {
        name: "schedule__tasks__create",
        input: {
          name: "daily-briefing",
          expression: {
            type: "cron",
            cron: "0 9 * * 1-5",
            timezone: "America/New_York",
          },
          payload: { task: "Summarize release notes." },
        },
      },
    }),
  );
  assert.match(html, /Daily briefing/);
  assert.match(html, /Weekdays at 9:00 AM · America\/New_York/);
  assert.match(html, /Summarize release notes/);
});

test("only successful schedule creations show a receipt linked to the dashboard", () => {
  const part = {
    type: "tool",
    name: "schedule__tasks__create",
    output: { name: "news", expression: { type: "cron", cron: "0 8 * * *" } },
  };
  const render = (state) =>
    renderToStaticMarkup(h(ScheduleReceipt, { part: { ...part, state } }));
  assert.equal(render("approval"), "");
  assert.equal(render("failed"), "");
  assert.match(render("completed"), /href="\/dashboard\/schedules"/);
  assert.match(render("completed"), /Daily at 8:00 AM/);
});

test("a cold schedule list never flashes a skeleton or a false empty state", async () => {
  const { ScheduleCacheProvider } = await import(
    "../components/schedule-cache.tsx"
  );
  const { ScheduleList } = await import("../components/schedule-list.tsx");
  const markup = renderToStaticMarkup(
    h(ScheduleCacheProvider, { accountId: "test" }, h(ScheduleList)),
  );
  assert.match(markup, /aria-busy="true"/);
  assert.doesNotMatch(markup, /data-slot="skeleton"|Loading schedules/);
  assert.doesNotMatch(markup, /No schedules yet/);
});

test("working and empty tool states have no dropdown or disabled trigger", () => {
  const part = { type: "tool", name: "search", callId: "search" };
  const working = renderToStaticMarkup(
    h(ActivityFeed, { busy: true, parts: [] }),
  );
  assert.match(working, /Working…/);
  assert.match(working, /Loader/);
  const noToggle =
    /<button|aria-expanded|aria-controls|chevron-down|collapsible-trigger/;
  assert.doesNotMatch(working, noToggle);
  for (const fields of [
    { state: "streaming", inputText: "  " },
    { state: "running", input: {} },
    { state: "completed", input: null, output: [] },
    { state: "completed", input: "{}", output: " " },
    { state: "failed", error: {} },
  ]) {
    const tool = { ...part, ...fields };
    for (const row of [
      h(ToolActivity, { part: tool }),
      h(ActivityFeed, { busy: fields.state === "running", parts: [tool] }),
    ]) {
      const html = renderToStaticMarkup(row);
      assert.match(html, /Search/);
      assert.doesNotMatch(html, noToggle);
    }
  }
});

test("tool details make both the work summary and tool row expandable", () => {
  for (const fields of [
    { state: "running", input: { query: "release notes" } },
    { state: "completed", output: false },
    { state: "completed", output: 0 },
    { state: "failed", error: { message: "Timed out" } },
  ]) {
    const part = { type: "tool", name: "search", callId: "search", ...fields };
    for (const row of [
      h(ToolActivity, { part }),
      h(ActivityFeed, { busy: false, parts: [part] }),
    ]) {
      assert.equal(
        attribute(renderToStaticMarkup(row), "button", "aria-expanded"),
        "false",
      );
    }
  }
});

test("both quota notices offer a plan upgrade and unrelated stops do not", async () => {
  const { QuotaNotice, StoppedReply } = await import(
    "../components/agent-notice.tsx"
  );
  for (const notice of [h(QuotaNotice), h(StoppedReply, { reason: "quota" })]) {
    const markup = renderToStaticMarkup(notice);
    assert.match(markup, /data-slot="card"/);
    assert.match(markup, /role="status"/);
    assert.match(markup, /Monthly token limit reached/);
    assert.match(markup, /first of next month/);
    assert.equal(attribute(markup, "a", "href"), "/dashboard/billing");
    assert.match(markup, /Upgrade plan/);
    assert.doesNotMatch(markup, /The app stopped|text-destructive/);
  }
  const other = renderToStaticMarkup(h(StoppedReply, { reason: "unknown" }));
  assert.match(other, /The app stopped/);
  assert.doesNotMatch(other, /Upgrade plan|\/dashboard\/billing/);
});
