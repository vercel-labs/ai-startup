import { readFileSync } from "node:fs";
import { join } from "node:path";

const groups = [
  { label: "", slugs: ["overview", "quick-start", "workspaces", "agents"] },
  { label: "Reference", slugs: ["commands", "setup", "doctor"] },
  {
    label: "Project guides",
    slugs: ["add", "pages", "features", "connections", "eve"],
  },
];

export function anchor(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

export const guides = groups.flatMap((group) =>
  group.slugs.map((slug) => {
    const markdown = readFileSync(
      join(process.cwd(), "public/docs", `${slug}.md`),
      "utf8",
    );
    const [intro, ...sections] = markdown.split(/^## /m);
    const [title, description] = intro.slice(2).trim().split("\n\n");
    const href = slug === "overview" ? "/docs" : `/docs/${slug}`;
    const headings = sections.map((section) => {
      const label = section.split("\n")[0];
      return { label, id: anchor(label) };
    });
    return {
      slug,
      markdown,
      title,
      description,
      href,
      headings,
      group: group.label,
    };
  }),
);

export type Guide = (typeof guides)[number];
export type NavEntry = Pick<Guide, "href" | "title" | "group">;

export const navigation: NavEntry[] = guides.map(({ href, title, group }) => ({
  href,
  title,
  group,
}));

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

// Index each section separately so a search opens at the matching example.
export const searchIndex = guides.flatMap(
  ({ href, markdown, title, headings }) =>
    markdown.split(/^## /m).map((section, index) => {
      const heading = headings[index - 1];
      const url = heading ? `${href}#${heading.id}` : href;
      return {
        href: url,
        commands: commands[url] ?? [],
        label: heading?.label ?? title,
        guide: heading ? title : "",
        text: section.toLowerCase().replace(/\s+/g, " "),
      };
    }),
);
