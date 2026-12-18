import type { Metadata } from "next";
import Link from "next/link";
import { AddToAgent } from "./add-to-agent";
import { Customization } from "./customization";
import { Hero } from "./hero";
import styles from "./page.module.css";
import { UseCases } from "./use-cases";

export const metadata: Metadata = {
  title: { absolute: "ai-startup | Vercel Labs" },
  description:
    "Scaffold an AI SaaS or internal agent platform with npx ai-startup. Start with a Next.js dashboard, sign-in, Postgres, and connections to the apps you use.",
};

export default function PackageHome() {
  return (
    <main className={styles.home} id="main-content" tabIndex={-1}>
      <Hero />
      <UseCases />
      <section aria-labelledby="source" className={styles.source}>
        <Customization>
          <h2
            id="source"
            className="text-[clamp(2rem,4vw,3.5rem)] leading-[1.06] font-medium tracking-[-0.055em] text-balance"
          >
            Make it yours.
          </h2>
          <p className="mt-4 max-w-[40ch] text-base leading-relaxed text-pretty text-muted-foreground min-[600px]:text-lg">
            The CLI creates a Next.js project you own. Edit the code yourself or
            ask your coding agent to change anything from the homepage to how
            your agent works.
          </p>
        </Customization>
      </section>
      <section aria-labelledby="start" className={styles.closing}>
        <h2 id="start">
          You have the idea.
          <br />
          Let your agent build it.
        </h2>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3 min-[649px]:mt-12">
          <AddToAgent />
          <Link
            href="/docs"
            className="inline-flex h-11 items-center rounded-full border px-5 text-[15px] font-medium transition-colors hover:bg-muted"
          >
            Read the docs
          </Link>
        </div>
      </section>
    </main>
  );
}
