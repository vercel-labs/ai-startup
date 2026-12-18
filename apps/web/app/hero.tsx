import { AddToAgent } from "./add-to-agent";
import { CopyCommand } from "./cli-preview";
import { StartupPreview } from "./startup-preview";

const command = "npx ai-startup";

export function Hero() {
  return (
    <section
      aria-labelledby="hero"
      className="mx-auto max-w-[1120px] px-5 min-[640px]:px-6"
    >
      <header className="mx-auto max-w-4xl text-center">
        <h1
          id="hero"
          className="text-[clamp(min(10.5vw,2.65rem),6vw,4.75rem)] leading-[1.02] font-medium tracking-[-0.065em] text-balance"
        >
          Your own AI platform,
          <br />
          in one command.
        </h1>
        <p className="mx-auto mt-5 max-w-[60ch] text-base leading-relaxed text-balance text-muted-foreground min-[600px]:text-lg">
          Build an AI agent platform with Next.js where each user can connect
          their own tools. Share it with your team or sell subscriptions with
          Stripe.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <CopyCommand command={command} showCommand />
          <AddToAgent />
        </div>
      </header>
      <StartupPreview />
    </section>
  );
}
