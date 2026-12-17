"use client";

import type { EveToolPart } from "eve/react";
import { ArrowUpRightIcon, ChevronRightIcon, GlobeIcon } from "lucide-react";

import { domain, webSources, webStatus } from "@/lib/agent/web";

export function WebActivity({ tools }: { tools: EveToolPart[] }) {
  const sources = webSources(tools);
  const count = sources.length;
  const status = (
    <>
      <GlobeIcon aria-hidden className="size-4 shrink-0" />
      <span aria-live="polite">
        {webStatus(tools)}
        {count > 0 && ` · ${count} ${count === 1 ? "source" : "sources"}`}
      </span>
    </>
  );
  if (!count)
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {status}
      </div>
    );

  return (
    <details className="group/web min-w-0">
      <summary className="flex min-h-6 w-fit cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        {status}
        <ChevronRightIcon
          aria-hidden
          className="size-3 transition-transform group-open/web:rotate-90"
        />
      </summary>
      <ul className="mt-2 ml-2 max-h-52 overflow-y-auto border-l pl-4">
        {sources.map(({ url, title }) => (
          <li key={url.href}>
            <a
              href={url.href}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 py-1.5 text-sm hover:underline"
            >
              <span className="min-w-0 line-clamp-2 wrap-anywhere">
                {title || domain(url)}{" "}
                <span className="text-xs text-muted-foreground">
                  {title ? domain(url) : url.pathname}
                </span>
              </span>
              <ArrowUpRightIcon
                aria-hidden
                className="size-3 shrink-0 text-muted-foreground"
              />
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
