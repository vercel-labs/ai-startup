"use client";

import { ArrowUpRight, BookOpen } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { WorkspacePage } from "@/components/workspace";

async function loadSkills(
  path: string,
): Promise<{ name: string; description: string }[]> {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error("Couldn’t load skills.");
  return response.json();
}

export default function Skills() {
  const {
    data: skills,
    error,
    mutate,
  } = useSWR("/eve/v1/skills", loadSkills, {
    shouldRetryOnError: false,
  });
  return (
    <WorkspacePage
      title="Skills"
      description="Choose a team skill to start a private chat. Add context and review the message before you send it."
    >
      {error ? (
        <div role="alert" className="flex items-center gap-3 text-sm">
          Couldn’t load skills.
          <Button variant="outline" size="sm" onClick={() => void mutate()}>
            Try again
          </Button>
        </div>
      ) : !skills ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading skills…
        </p>
      ) : !skills.length ? (
        <p className="text-sm text-muted-foreground">No team skills yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {skills.map(({ name, description }) => (
            <li key={name}>
              <Link
                className="group flex items-start gap-4 rounded-xl p-5 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
                href={`/dashboard/agent?skill=${encodeURIComponent(name)}`}
              >
                <BookOpen aria-hidden className="mt-1 size-4 shrink-0" />
                <div className="flex-1 space-y-1 wrap-anywhere">
                  <h2 className="font-medium first-letter:uppercase">
                    {name.replace(/[-_]+/g, " ")}
                  </h2>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {description}
                  </p>
                </div>
                <ArrowUpRight
                  aria-hidden
                  className="mt-1 size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </WorkspacePage>
  );
}
