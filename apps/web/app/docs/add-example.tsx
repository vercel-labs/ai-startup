"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Command } from "./command";

const additions = [
  {
    id: "about",
    label: "About page",
    flag: "--pages about",
    result: "A public /about page with a header link",
  },
  {
    id: "reports",
    label: "Reports dashboard",
    flag: "--pages dashboard/reports",
    result: "A signed-in /dashboard/reports page with a sidebar link",
  },
  {
    id: "blog",
    label: "Blog",
    flag: "--features blog",
    result: "A /blog route with Markdown posts in _posts/",
  },
  {
    id: "github",
    label: "GitHub",
    flag: "--integrations github",
    result: "A GitHub option on the integrations page for each user",
  },
];

const defaults = ["about", "blog"];

export function AddExample() {
  const fields = useRef<HTMLFieldSetElement>(null);
  const [selected, setSelected] = useState(defaults);
  const chosen = additions.filter((item) => selected.includes(item.id));

  const syncSelection = useCallback(() => {
    const checked =
      fields.current?.querySelectorAll<HTMLInputElement>("input:checked");
    if (checked) setSelected(Array.from(checked, (input) => input.value));
  }, []);

  useEffect(() => {
    // Browsers can restore form values after pageshow, or before React hydrates.
    let frame: number;
    function restore() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncSelection);
    }
    restore();
    window.addEventListener("pageshow", restore);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pageshow", restore);
    };
  }, [syncSelection]);

  return (
    <fieldset
      ref={fields}
      onChange={syncSelection}
      className="min-w-0 rounded-xl border p-5"
    >
      <legend className="px-2 text-sm font-medium text-foreground">
        Build a preview command
      </legend>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {additions.map(({ id, label }) => (
          <label
            key={id}
            className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
          >
            <input
              defaultChecked={defaults.includes(id)}
              value={id}
              className="size-4 accent-foreground"
              type="checkbox"
            />
            {label}
          </label>
        ))}
      </div>
      {chosen.length > 0 ? (
        <Command
          text={`npx ai-startup add ${chosen.map((item) => item.flag).join(" ")} --dry-run`}
        />
      ) : null}
      <div aria-live="polite" className="mt-4 text-sm">
        {chosen.length ? (
          <ul className="list-disc space-y-1 pl-5">
            {chosen.map(({ id, result }) => (
              <li key={id}>{result}</li>
            ))}
          </ul>
        ) : (
          "Select at least one addition to see the command."
        )}
      </div>
    </fieldset>
  );
}
