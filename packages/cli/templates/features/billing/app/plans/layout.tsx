import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

// The plan choice sits between sign-up and the dashboard, so it gets neither
// the marketing chrome nor the sidebar: just the three cards, wide enough to
// sit side by side.
export default function PlansLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col">
      <a
        href="#main-content"
        className="sr-only fixed left-4 top-4 z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only"
      >
        Skip to content
      </a>
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col items-center justify-center px-6 py-12"
      >
        <div className="flex w-full max-w-5xl flex-col gap-6">
          <Button asChild variant="ghost" className="self-start">
            <Link href="/">
              <ArrowLeftIcon data-icon="inline-start" className="cn-rtl-flip" />
              Back
            </Link>
          </Button>
          {children}
        </div>
      </main>
    </div>
  );
}
