import Link from "next/link";
import { SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
      <nav
        aria-label="Main navigation"
        className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2"
      >
        <Link
          href="/"
          className="flex items-center gap-2 text-sm font-semibold tracking-tight"
        >
          <SparklesIcon className="size-4" aria-hidden="true" />
          {"__AI_STARTUP_PROJECT_TITLE__"}
        </Link>
        {/* ai-startup:begin nav */}
        {/* ai-startup:end nav */}
        <div className="ml-auto flex items-center gap-4">
          <Link
            href="/sign-in"
            className="px-2.5 text-sm font-medium outline-none hover:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Login
          </Link>
          <Button asChild>
            <Link href="/sign-up">Get started</Link>
          </Button>
        </div>
      </nav>
    </header>
  );
}
