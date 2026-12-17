import { defineConfig } from "@vercel/geistdocs/config";
import { Footer } from "@vercel/geistdocs/footer";
import { GeistdocsProvider } from "@vercel/geistdocs/layout";
import { Navbar } from "@vercel/geistdocs/navbar";
import "./navbar.css";

const config = defineConfig({
  title: "ai-startup",
  logo: (
    <span className="inline-grid whitespace-nowrap font-sans text-[24.4px] leading-none font-semibold tracking-[-0.05em] text-black dark:text-white">
      ai-startup
    </span>
  ),
  navbarActiveProduct: "ai-startup",
  navbarBrand: "labs",
  github: { owner: "vercel-labs", repo: "ai-startup" },
  nav: [
    { label: "Docs", href: "/docs" },
    {
      label: "npm",
      href: "https://www.npmjs.com/package/ai-startup",
      external: true,
    },
  ],
  ai: { enabled: false },
});

export default function LabsLayout({ children }: LayoutProps<"/">) {
  return (
    <GeistdocsProvider config={config} lang="en">
      <a
        href="#main-content"
        className="sr-only fixed top-4 left-4 z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only"
      >
        Skip to content
      </a>
      <Navbar config={config} />
      {children}
      <Footer />
    </GeistdocsProvider>
  );
}
