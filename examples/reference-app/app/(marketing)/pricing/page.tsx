import type { Metadata } from "next";
import { PlanCards } from "@/components/pricing-section";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { formatTokens, plans } from "@/lib/billing/plans";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Free, Pro, and Team plans. Every plan includes the workspace and the assistant.",
};

const faqs = [
  {
    value: "tokens",
    question: "What is a token?",
    answer:
      "Tokens measure how much text the assistant reads and writes. Every step of a conversation counts toward your plan's monthly allowance.",
  },
  {
    value: "limit",
    question: "What happens when I run out?",
    answer: `The assistant stops taking new requests until your allowance renews or you upgrade. Free includes ${formatTokens(plans.free.monthlyTokens)} tokens a month.`,
  },
  {
    value: "change",
    question: "Can I change or cancel my plan?",
    answer:
      "Yes, from the billing page in your dashboard. Switching between paid plans is prorated, and you can cancel at any time.",
  },
  {
    value: "card",
    question: "Do I need a card to start?",
    answer:
      "No. The Free plan needs no card. You only enter payment details when you choose Pro or Team.",
  },
];

// Reads only the plan table, so the page prerenders like the rest of the
// marketing site and is outside the proxy matcher, signed in or out.
export default function PricingPage() {
  return (
    <div className="space-y-16">
      <section className="space-y-5">
        <Badge variant="outline" className="font-mono text-xs">
          PRICING
        </Badge>
        <h1 className="max-w-2xl text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
          Start free. Pay as you grow.
        </h1>
        <p className="max-w-xl text-lg leading-8 text-muted-foreground">
          Every plan includes the workspace and the assistant. Plans differ in
          how much you can ask it each month. Prices are in US dollars, billed
          monthly.
        </p>
      </section>

      <PlanCards />

      <section aria-labelledby="pricing-faq-heading" className="space-y-8">
        <h2
          id="pricing-faq-heading"
          className="text-center text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Billing questions.
        </h2>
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
    </div>
  );
}
