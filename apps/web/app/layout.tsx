import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { defineConfig } from "@vercel/geistdocs/config";
import { Footer } from "@vercel/geistdocs/footer";
import { GeistdocsProvider } from "@vercel/geistdocs/layout";
import { Navbar } from "@vercel/geistdocs/navbar";
import "./globals.css";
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

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "ai-startup | Vercel Labs",
    template: "%s | ai-startup",
  },
  description:
    "Create a subscription product or an internal AI workspace with ai-startup.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full font-sans">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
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
          <Analytics />
        </ThemeProvider>
      </body>
    </html>
  );
}
