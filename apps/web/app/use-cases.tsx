"use client";

import {
  Check,
  CreditCard,
  FileText,
  Globe,
  Layers,
  Link2,
  LockKeyhole,
  MousePointer2,
  Sparkles,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { IntegrationIcon } from "@/components/integration-icon";
import styles from "./use-cases.module.css";

function Preview({
  children,
  className,
}: {
  children: ReactNode;
  className: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const [playing, setPlaying] = useState<boolean>();
  const [cycle, setCycle] = useState(0);

  // Each story starts separately when the cards stack on mobile.
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.4) setPlaying(true);
        else if (!entry.isIntersecting) setPlaying(false);
      },
      { threshold: [0, 0.4] },
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return (
    <figure
      className={`${styles.card} ${className}`}
      ref={ref}
      data-playing={playing}
      onAnimationIteration={(event) => {
        // Restart the scenes while the transition covers their contents.
        if (event.target === event.currentTarget) setCycle((n) => n + 1);
      }}
    >
      <Fragment key={playing ? cycle : "idle"}>{children}</Fragment>
    </figure>
  );
}

const pro = { name: "Pro", tokens: "500K", price: "$4.99" };
const plans = [
  { name: "Free", tokens: "50K", price: "$0" },
  pro,
  { name: "Team", tokens: "3M", price: "$19.99" },
];

function CustomerPlans() {
  return (
    <Preview className={styles.checkout}>
      <div className={styles.arrival}>
        <span className={styles.entry} aria-hidden>
          <Globe size={15} />
          Public signup
        </span>
        <span className={styles.joined}>
          <span className={styles.avatar} aria-hidden />
          Mia signed up
        </span>
      </div>
      <div className={styles.connector} />
      <div className={styles.window}>
        <strong>Choose a plan</strong>
        <ul>
          {plans.map((plan) => (
            <li
              key={plan.name}
              className={plan === pro ? styles.chosen : undefined}
            >
              {plan.name}
              <small>{plan.tokens} tokens</small>
              <span className={styles.price}>{plan.price}/mo</span>
              {plan === pro && (
                <span className={styles.selection}>
                  <Check aria-hidden size={12} strokeWidth={3} />
                  <MousePointer2
                    aria-hidden
                    className={styles.pointer}
                    size={23}
                  />
                  <span className="sr-only">Selected</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.connector} />
      <div className={styles.outcome}>
        <CreditCard size={18} />
        <div>
          <strong>Stripe payment received</strong>
          <p>Pro · {pro.price}/month</p>
        </div>
      </div>
    </Preview>
  );
}

const update =
  "We cut search time in half and added keyboard shortcuts. Saved searches are next.";

function WeeklyReply() {
  const [length, setLength] = useState(0);
  const frame = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function typeReply() {
    const start = performance.now();
    function tick(now: number) {
      const next = Math.max(0, Math.floor((now - start) / 32));
      setLength(next);
      if (next < update.length) frame.current = requestAnimationFrame(tick);
    }
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(tick);
  }

  return (
    <div className={styles.reply} onAnimationStart={typeReply}>
      <Sparkles size={17} aria-hidden />
      <div>
        <strong>This week</strong>
        <p>
          <span className={styles.fullText}>{update}</span>
          <span className={styles.stream} aria-hidden>
            {update.slice(0, length)}
            {length < update.length && <span className={styles.caret} />}
          </span>
        </p>
      </div>
    </div>
  );
}

function TeamSkills() {
  return (
    <Preview className={styles.workspace}>
      <figcaption className={styles.team}>
        <Layers aria-hidden size={20} />
        <div>
          <strong>Acme workspace</strong>
          <div className={styles.membership}>
            <span aria-hidden>Alex invited</span>
            <span>Alex joined by invite</span>
          </div>
        </div>
        <div className={styles.members} aria-hidden>
          <span />
          <span />
          <span />
        </div>
      </figcaption>
      <div className={styles.invite} aria-hidden>
        <Link2 size={24} />
        <strong>Private invite link</strong>
        alex@example.com
      </div>
      <div className={styles.chat}>
        <div className={styles.private}>
          <LockKeyhole aria-hidden size={13} /> Alex’s private chat
        </div>
        <div className={styles.request}>
          <span>
            <FileText aria-hidden size={14} /> Weekly update
          </span>
          <p>Recap this week’s work on search.</p>
        </div>
        <div className={styles.activity}>
          <IntegrationIcon id="github" />
          <IntegrationIcon id="notion" />
          Checked pull requests and notes
        </div>
        <WeeklyReply />
      </div>
    </Preview>
  );
}

export function UseCases() {
  return (
    <section aria-labelledby="customize" className={styles.section}>
      <h2
        id="customize"
        className="mx-auto max-w-3xl scroll-mt-24 text-center text-[clamp(2rem,4vw,3.5rem)] leading-[1.06] font-medium tracking-[-0.055em] text-balance"
      >
        Build for customers or your team.
      </h2>
      <div className={styles.panel}>
        <article>
          <header>
            <h3>A subscription product</h3>
            <p>
              Customers sign up and choose a plan. You set monthly token limits
              and Stripe handles billing.
            </p>
          </header>
          <CustomerPlans />
        </article>
        <article>
          <header>
            <h3>An internal workspace</h3>
            <p>
              Invite teammates to use shared skills. Each person’s chats and
              connected accounts stay private.
            </p>
          </header>
          <TeamSkills />
        </article>
      </div>
    </section>
  );
}
