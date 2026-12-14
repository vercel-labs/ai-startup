import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { getEnv } from "@/lib/env";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const title = "__AI_STARTUP_PROJECT_TITLE__";

export const metadata: Metadata = {
  title: {
    default: title,
    template: `%s | ${title}`,
  },
  description: "Built with Next.js on Vercel.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  getEnv();
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full font-sans">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {/* ai-startup:begin providers */}
          {children}
          {/* ai-startup:end providers */}
          <Toaster richColors />
          {/* ai-startup:begin app-scripts */}
          {/* ai-startup:end app-scripts */}
        </ThemeProvider>
      </body>
    </html>
  );
}
