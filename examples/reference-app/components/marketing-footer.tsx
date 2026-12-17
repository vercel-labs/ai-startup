import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

type FooterLink = { href: string; label: string };

export function MarketingFooter({
  name,
  homeHref = "/",
  links = [],
}: {
  name: string;
  homeHref?: string;
  links?: FooterLink[];
}) {
  const groups = [
    {
      title: "Product",
      items: [
        { href: "/product", label: "How it works" },
        { href: `${homeHref}#faq-heading`, label: "FAQs" },
        ...links,
      ],
    },
    {
      title: "Account",
      items: [
        { href: "/dashboard", label: "Dashboard" },
        { href: "/sign-in", label: "Sign in" },
        { href: "/sign-up", label: "Create account" },
      ],
    },
  ];

  return (
    <footer className="border-t bg-background">
      <div className="mx-auto max-w-5xl px-5 py-10 sm:px-6 sm:py-14">
        <div className="grid gap-10 md:grid-cols-2">
          <div>
            <Link
              href={homeHref}
              className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]"
            >
              {name}
            </Link>
            <p className="mt-3 max-w-xs text-sm leading-6 text-muted-foreground">
              Ask questions and get work done across your connected apps.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-4">
            {groups.map(({ title, items }) => (
              <div key={title}>
                <h2 className="mb-2 text-sm font-medium">{title}</h2>
                <ul>
                  {items.map(({ href, label }) => (
                    <li key={href}>
                      <Button
                        asChild
                        variant="link"
                        className="h-9 px-0 text-muted-foreground hover:text-foreground"
                      >
                        <Link href={href}>{label}</Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-10 flex items-center justify-between gap-4 border-t pt-6">
          <small className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            © {new Date().getFullYear()} {name}
          </small>
          <ThemeToggle />
        </div>
      </div>
    </footer>
  );
}
