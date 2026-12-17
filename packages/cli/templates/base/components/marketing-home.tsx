import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AgentDemo } from "@/components/agent-demo";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";

const steps = [
  {
    title: "Connect your apps",
    description:
      "Choose which accounts to connect. Your agent asks you to sign in when it needs access.",
  },
  {
    title: "Ask a question",
    description:
      "Ask what changed since your last meeting. Your agent checks project notes, issues, and updates together.",
  },
  {
    title: "Follow up",
    description:
      "See which tools your agent used, review approval requests, and ask for the next step in the same chat.",
  },
];

const faqs = [
  {
    question: "How do I connect an app?",
    answer:
      "Ask your agent about an app you use. If it needs access to a supported app, follow the sign-in prompt in the chat, then return to the conversation.",
  },
  {
    question: "What can I ask my agent to do?",
    answer:
      "Try asking, “What changed since our last project update?” Your agent can look up project notes and open issues in the apps you connect, then summarize what changed.",
  },
  {
    question: "How can I see what the agent did?",
    answer:
      "Expand the activity in a conversation to see which tools the agent used. If an action needs your approval, you can review it in the chat.",
  },
  {
    question: "Can I continue a chat later?",
    answer:
      "Yes. Sign in and select a recent conversation in the sidebar, or use a bookmarked chat link to pick up where you left off.",
  },
];

function Actions() {
  return (
    <div className="flex flex-wrap justify-center gap-3">
      <Button asChild size="lg" className="h-10 rounded-md px-5">
        <Link href="/sign-up">
          Get started <ArrowRightIcon aria-hidden="true" />
        </Link>
      </Button>
      <Button
        asChild
        variant="outline"
        size="lg"
        className="h-10 rounded-md px-5"
      >
        <Link href="/dashboard">Open dashboard</Link>
      </Button>
    </div>
  );
}

export function MarketingHome({ children }: { children?: ReactNode }) {
  return (
    <div className="landing divide-y">
      <section aria-labelledby="hero-heading">
        <div className="mx-auto max-w-5xl px-5 py-12 sm:px-6 sm:pt-24 sm:pb-16">
          <header className="mb-9 text-center sm:mb-12">
            <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase sm:text-sm">
              The connected workspace
            </p>
            <h1
              id="hero-heading"
              className="mt-4 text-[clamp(min(10vw,2.5rem),6.4vw,4.5rem)] leading-[1.05] font-semibold tracking-[-0.065em] text-balance"
            >
              One AI agent across your apps.
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">
              Find the launch plan, check open issues, and see what shipped. Ask
              one question and get an update from your connected tools.
            </p>
          </header>
          <AgentDemo />
          <div className="mt-10">
            <Actions />
          </div>
        </div>
      </section>
      <section aria-label="How it works">
        <ol className="mx-auto grid max-w-5xl gap-8 px-5 py-14 sm:px-6 md:grid-cols-3 md:gap-12 md:py-24">
          {steps.map(({ title, description }, index) => (
            <li key={title}>
              <span
                aria-hidden="true"
                className="font-mono text-xs text-muted-foreground"
              >
                0{index + 1}
              </span>
              <h2 className="mt-3 text-lg font-medium tracking-tight">
                {title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {description}
              </p>
            </li>
          ))}
        </ol>
      </section>
      {children}
      <section aria-labelledby="faq-heading">
        <div className="mx-auto grid max-w-5xl gap-6 px-5 py-14 sm:px-6 md:grid-cols-3 md:gap-12 md:py-24">
          <h2
            id="faq-heading"
            className="scroll-mt-28 text-2xl font-semibold tracking-tight"
          >
            Common questions
          </h2>
          <Accordion
            type="single"
            collapsible
            className="md:col-span-2 md:-mt-4"
          >
            {faqs.map(({ question, answer }) => (
              <AccordionItem key={question} value={question}>
                <AccordionTrigger className="items-center py-4 text-base">
                  {question}
                </AccordionTrigger>
                <AccordionContent className="pb-4 leading-6 text-muted-foreground">
                  {answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>
      <section className="space-y-6 px-5 py-16 text-center sm:py-24">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Start a conversation
        </h2>
        <Actions />
      </section>
    </div>
  );
}
