import Link from "next/link";
import { Nav } from "@/components/nav";
import { ThemeToggle } from "@/components/theme-toggle";

// The signed-in dashboard renders its own sidebar chrome, and auth screens
// use a chrome-free layout, so the marketing header, container, and footer
// live here instead of the root layout.
export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only"
      >
        Skip to content
      </a>
      <Nav />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl px-6 py-12 sm:py-16"
      >
        {children}
      </main>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t px-6 py-6 text-xs text-muted-foreground">
        <span>ai-startup / reference application</span>
        <div className="flex items-center gap-3">
          <Link
            href="/blog"
            className="outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Blog
          </Link>
          <span>Next.js · Vercel · Open source</span>
          <ThemeToggle />
        </div>
      </footer>
    </>
  );
}
