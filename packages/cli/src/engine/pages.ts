import { ResolveError } from "@ai-startup/feature-kit";
import type { AnchorContribution } from "./inject.ts";
import { assertSafeRelative } from "./paths.ts";

// Reserve optional routes even before they're installed so adding a page
// today doesn't prevent someone from enabling billing or a blog tomorrow.
const reserved = new Set([
  "api",
  "dashboard",
  "product",
  "sign-in",
  "sign-up",
  "blog",
  "plans",
  "pricing",
  "dashboard/agent",
  "dashboard/schedules",
  "dashboard/billing",
  "dashboard/integrations",
]);

export function pageIssue(path: string) {
  if (!/^(dashboard\/)?[a-z0-9]+(-[a-z0-9]+)*$/.test(path) || path.length > 80)
    return "Use a short lowercase slug like about-us or dashboard/reports.";
  if (reserved.has(path)) return `/${path} is reserved for a built-in route.`;
}

export function pageTemplate(path: string) {
  const issue = pageIssue(path);
  if (issue) throw new ResolveError(issue);
  const dashboard = path.startsWith("dashboard/");
  const title = path
    .replace(/^dashboard\//, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  const to = assertSafeRelative(
    `app/${dashboard ? "" : "(marketing)/"}${path}/page.tsx`,
  );
  const link: AnchorContribution = {
    feature: `page/${path}`,
    anchor: dashboard ? "sidebar-nav" : "nav",
    kind: "append",
    priority: 80,
    content: dashboard
      ? `{ title: "${title}", url: "/${path}", icon: <FileTextIcon /> },`
      : `<Link href="/${path}" className="px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground">${title}</Link>`,
    imports: dashboard
      ? [{ from: "lucide-react", named: ["FileTextIcon"] }]
      : [],
  };
  const contents = `import type { Metadata } from "next";
${dashboard ? 'import { SiteHeader } from "@/components/site-header";\n' : ""}
export const metadata: Metadata = { title: "${title}" };

export default function Page() {
  return (
    ${
      dashboard
        ? `<>
      <SiteHeader title="${title}" />
      <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
        <p className="text-muted-foreground">This page is ready for your content.</p>
      </div>
    </>`
        : `<section className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-4xl font-semibold tracking-tight">${title}</h1>
      <p className="text-lg text-muted-foreground">This page is ready for your content.</p>
    </section>`
    }
  );
}
`;
  return { link, file: { to, contents } };
}
