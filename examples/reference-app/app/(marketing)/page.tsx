import Link from "next/link";
import {
  ArrowRightIcon,
  CodeIcon,
  LayersIcon,
  ShieldCheckIcon,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InfiniteCarousel } from "@/components/ui/infinite-carousel";
import { PricingSection } from "@/components/pricing-section";

// Sample company names, not customers of this template. Replace them with your own.
const customers = [
  "Northwind",
  "Globex",
  "Initech",
  "Contoso",
  "Fabrikam",
  "Umbra Labs",
];

const faqs = [
  {
    value: "included",
    question: "What comes with the template?",
    answer:
      "Next.js with the App Router, TypeScript, Tailwind CSS, vendored shadcn components, email and password sign-in, Neon Postgres through Drizzle, and a small EVE agent wired into the dashboard.",
  },
  {
    value: "assistant",
    question: "Does the assistant work out of the box?",
    answer:
      "Yes, once you supply an AI Gateway key or a linked-project token. The assistant is on for every signed-in user, and those calls bill to your account.",
  },
  {
    value: "data",
    question: "Where does my data live?",
    answer:
      "Accounts and sessions live in the Neon database you connect, and sessions are validated on the server. Conversations are not stored: each one lasts only as long as the page, and only the user who started it can read or continue it.",
  },
  {
    value: "customize",
    question: "How do I make it mine?",
    answer:
      "Every component is vendored into the repository, so edit them directly. The agent is plain files too: change agent/instructions.md for behavior and register connections under agent/connections.",
  },
  {
    value: "deploy",
    question: "How do I deploy it?",
    answer:
      "Deploy to Vercel. One build compiles the agent and the Next.js app together, and the dashboard and assistant run behind the same sign-in.",
  },
];

// Nothing here reads the request, so the whole page prerenders to a static
// shell. The proxy redirects signed-in visitors before this ever renders.
export default function Home() {
  return (
    <div className="space-y-24">
      <section className="flex flex-col items-center gap-6 py-8 text-center sm:py-14">
        <Badge variant="outline" className="font-mono text-xs">
          AI-NATIVE STARTER
        </Badge>
        <h1 className="max-w-3xl text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">
          Your next idea,{" "}
          <span className="text-muted-foreground">ready on day one.</span>
        </h1>
        <p className="max-w-xl text-lg leading-8 text-muted-foreground">
          A place to welcome customers, a private workspace behind sign-in, and
          an AI assistant you can make your own.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild size="lg">
            <Link href="/sign-up">
              Get started <ArrowRightIcon aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/dashboard">Open dashboard</Link>
          </Button>
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          Next.js · TypeScript · Tailwind CSS · Neon
        </p>
      </section>

      <section aria-labelledby="customers-heading" className="space-y-6">
        <h2
          id="customers-heading"
          className="text-center font-mono text-xs tracking-widest text-muted-foreground"
        >
          YOUR CUSTOMERS GO HERE
        </h2>
        <InfiniteCarousel aria-label="Featured customers">
          {customers.map((customer) => (
            <div
              key={customer}
              className="flex h-16 w-40 shrink-0 items-center justify-center rounded-lg border bg-muted/30 px-3 text-center text-sm font-medium text-muted-foreground sm:w-48"
            >
              {customer}
            </div>
          ))}
        </InfiniteCarousel>
      </section>

      <section aria-labelledby="foundation-heading" className="space-y-8">
        <div className="mx-auto max-w-2xl space-y-3 text-center">
          <h2
            id="foundation-heading"
            className="text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Small surface. Room to grow.
          </h2>
          <p className="leading-7 text-muted-foreground">
            The essentials are built and tested. Everything else is yours to
            add.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <LayersIcon className="mb-3 size-5" aria-hidden="true" />
              <CardTitle>Make it yours</CardTitle>
              <CardDescription>
                A clean interface with room for your product.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm leading-6 text-muted-foreground">
              Start with a responsive landing page, accessible components, and
              light and dark themes. Add your brand and build from here.
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CodeIcon className="mb-3 size-5" aria-hidden="true" />
              <CardTitle>An assistant to build on</CardTitle>
              <CardDescription>
                AI belongs in your workspace, not a separate app.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm leading-6 text-muted-foreground">
              A small EVE agent is ready to customize with your instructions and
              tools. Connect your model to start a conversation.
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <ShieldCheckIcon className="mb-3 size-5" aria-hidden="true" />
              <CardTitle>A private workspace</CardTitle>
              <CardDescription>
                Sign in to a dashboard only you can reach.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm leading-6 text-muted-foreground">
              Email and password authentication, a protected dashboard, and
              conversations only you can see.
            </CardContent>
          </Card>
        </div>
      </section>

      <PricingSection />

      <section aria-labelledby="faq-heading" className="space-y-8">
        <div className="mx-auto max-w-2xl space-y-3 text-center">
          <h2
            id="faq-heading"
            className="text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Questions, answered.
          </h2>
          <p className="leading-7 text-muted-foreground">
            What the template does today, and what it leaves to you.
          </p>
        </div>
        <Accordion
          type="single"
          collapsible
          className="mx-auto max-w-2xl rounded-xl border px-5"
        >
          {faqs.map((faq) => (
            <AccordionItem key={faq.value} value={faq.value}>
              <AccordionTrigger className="text-base">
                {faq.question}
              </AccordionTrigger>
              <AccordionContent className="leading-6 text-muted-foreground">
                {faq.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      <section
        aria-labelledby="signup-heading"
        className="mx-auto flex w-fit max-w-full flex-col items-center gap-5 rounded-xl border bg-muted/30 p-10 text-center sm:p-14"
      >
        <h2
          id="signup-heading"
          className="max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Build something of your own.
        </h2>
        <p className="max-w-md leading-7 text-muted-foreground">
          Create an account with an email and a password. Your workspace is
          waiting on the other side.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <Link
            href="/sign-in"
            className="text-sm font-medium outline-none hover:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Sign in
          </Link>
          <Button asChild size="lg">
            <Link href="/sign-up">
              Create an account <ArrowRightIcon aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
