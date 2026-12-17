import { CalendarDays, Check, Sparkles } from "lucide-react";
import { IntegrationIcon } from "@/components/integration-icon";
import styles from "./use-cases.module.css";

function CustomerAgent() {
  return (
    <figure className={styles.personal}>
      <figcaption>
        Mia’s assistant <span>Pro · $4.99/mo</span>
      </figcaption>
      <p className={styles.prompt}>Block two hours for writing tomorrow.</p>
      <p>I found a gap before lunch and saved it for you.</p>
      <div className={styles.event}>
        <CalendarDays />
        <div>
          <b>Writing time</b>
          <p>Tomorrow, 10 AM – 12 PM</p>
        </div>
        <small>
          <Check /> Scheduled
        </small>
      </div>
    </figure>
  );
}

function TeamAgent() {
  return (
    <figure className={styles.team}>
      <figcaption>Dashboard launch</figcaption>
      <ol className={styles.thread}>
        <li>
          <span aria-hidden="true">A</span>
          <div>
            <b>Alex</b>
            <p>What’s blocking the dashboard launch?</p>
          </div>
        </li>
        <li className={styles.activity}>
          <small>
            <IntegrationIcon id="notion" /> Read the launch checklist
          </small>
          <small>
            <IntegrationIcon id="github" /> Checked open pull requests
          </small>
          <small>
            <IntegrationIcon id="vercel" /> Verified the preview build
          </small>
        </li>
        <li>
          <span aria-hidden="true">
            <Sparkles />
          </span>
          <div>
            <b>Agent</b>
            <p>
              The preview passed all 12 checks. PR #142 fixes mobile filters and
              still needs a review.
            </p>
          </div>
        </li>
      </ol>
    </figure>
  );
}

export function UseCases() {
  return (
    <section aria-labelledby="customize" className={styles.section}>
      <h2
        id="customize"
        className="mx-auto max-w-3xl text-center text-[clamp(2rem,4vw,3.5rem)] leading-[1.06] font-medium tracking-[-0.055em] text-balance"
      >
        Build for customers or your team.
      </h2>
      <div className={styles.panel}>
        <article>
          <header>
            <h3>A subscription product</h3>
            <p>
              Sell subscriptions through Stripe. Each customer gets a private
              agent and connects their own apps.
            </p>
          </header>
          <div className={styles.card}>
            <CustomerAgent />
          </div>
        </article>
        <article>
          <header>
            <h3>An internal workspace</h3>
            <p>
              Give your team an internal agent. Each person can ask questions
              across the apps they connect.
            </p>
          </header>
          <div className={styles.card}>
            <TeamAgent />
          </div>
        </article>
      </div>
    </section>
  );
}
