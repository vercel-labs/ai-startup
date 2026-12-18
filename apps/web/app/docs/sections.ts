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
