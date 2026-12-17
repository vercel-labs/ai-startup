import { CommandIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function Nav() {
  return (
    <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-md">
      <nav
        aria-label="Main navigation"
        className="mx-auto flex min-h-16 max-w-screen-2xl flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3 sm:px-6"
      >
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-[-0.05em] [overflow-wrap:anywhere] sm:text-2xl"
        >
          <CommandIcon aria-hidden="true" className="size-5 shrink-0" />
          ai-startup
        </Link>
        <div className="order-last flex w-full flex-wrap items-center gap-3 md:order-none md:w-auto md:gap-1">
          <Link
            href="/product"
            className="px-1 text-sm font-medium text-muted-foreground hover:text-foreground sm:px-2.5"
          >
            Product
          </Link>
          <Link
            href="/blog"
            className="px-1 sm:px-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Blog
          </Link>
          <Link
            href="/pricing"
            className="px-1 sm:px-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Pricing
          </Link>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <Link
            href="/sign-in"
            className="px-1 sm:px-2.5 text-sm font-medium outline-none hover:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Sign in
          </Link>
          <Button asChild className="hidden h-8 rounded-md px-3 sm:inline-flex">
            <Link href="/sign-up">Get started</Link>
          </Button>
        </div>
      </nav>
    </header>
  );
}
