"use client";

import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { IntegrationIcon } from "@/components/integration-icon";
import { BrowserDemo } from "./browser-demo";
import { CopyCommand } from "./cli-preview";
import styles from "./customization.module.css";
import { registryConnections } from "./registry-connections";

const posts = [
  { title: "How agents choose tools", date: "Dec 10", category: "Engineering" },
  { title: "Introducing shared projects", date: "Dec 3", category: "Product" },
  { title: "Our first 1,000 users", date: "Nov 21", category: "Company" },
];

function BlogDemo() {
  const featured = posts[0];
  return (
    <div className={styles.blog}>
      <ul className={styles.posts}>
        {posts.map(({ title, date, category }, index) => (
          <li key={title}>
            <svg viewBox="0 0 88 52" aria-hidden="true">
              {Array.from({ length: 16 }, (_, i) => i * 3).map((offset) => (
                <g key={offset}>
                  {index === 0 && (
                    <path
                      d={`M-5 ${offset + 16} Q20 ${offset - 27} 44 ${offset + 2} T95 ${offset - 4}`}
                    />
                  )}
                  {index === 1 && (
                    <circle
                      cx={27 + offset / 2}
                      cy="26"
                      r={offset * 0.85 + 2}
                    />
                  )}
                  {index === 2 && (
                    <path d={`M${offset - 30} 52 l42 -52 44 52`} />
                  )}
                </g>
              ))}
            </svg>
            <div>
              <p>
                {category} · {date}
              </p>
              <b>{title}</b>
            </div>
          </li>
        ))}
      </ul>
      <article className={styles.article}>
        <small>
          {featured.category} · {featured.date}
        </small>
        <h3>{featured.title}</h3>
        <p>
          “What shipped today?” sounds simple. But a merged pull request and a
          change that reached customers are two different things.
        </p>
        <h4>Start with the deployment</h4>
        <p>
          Our agent checks Vercel for the last two production deployments. It
          uses their commit IDs to find exactly what changed in GitHub.
        </p>
        <h4>Leave a trail</h4>
        <p>
          Each update links back to the pull request and the deployment. Anyone
          on the team can verify the answer.
        </p>
      </article>
    </div>
  );
}

const builtInConnections = [
  { id: "vercel", name: "Vercel" },
  { id: "notion", name: "Notion" },
  { id: "github", name: "GitHub" },
  { id: "google", name: "Google" },
];

const services = [
  ...builtInConnections.map(({ id, name }) => ({
    id,
    name,
    args: id,
    builtIn: true,
  })),
  ...registryConnections.map(({ id, name }) => ({
    id,
    name,
    args: `connection/${id}`,
    builtIn: false,
  })),
];

const pageSize = 12;
const pageCount = Math.ceil(services.length / pageSize);

function Connections({
  selected,
  select,
}: {
  selected: string;
  select: (id: string) => void;
}) {
  const group = useId();
  const [page, setPage] = useState(() => {
    const index = services.findIndex((service) => service.id === selected);
    return Math.floor(Math.max(0, index) / pageSize);
  });
  const start = page * pageSize;
  function browse(direction: 1 | -1) {
    setPage((current) => (current + direction + pageCount) % pageCount);
  }
  return (
    <div className={styles.services}>
      <div className={styles.serviceHeader}>
        <strong>Connect your apps</strong>
        <button
          type="button"
          aria-label="Previous connections"
          onClick={() => browse(-1)}
        >
          <ChevronLeft size={17} />
        </button>
        <span className={styles.counter}>
          {page + 1} / {pageCount}
        </span>
        <button
          type="button"
          aria-label="Next connections"
          onClick={() => browse(1)}
        >
          <ChevronRight size={17} />
        </button>
      </div>
      <div
        className={styles.marks}
        role="radiogroup"
        aria-label="App to connect"
      >
        {services.slice(start, start + pageSize).map((service) => (
          <label key={service.id} title={service.name}>
            <input
              type="radio"
              name={group}
              checked={service.id === selected}
              onChange={() => select(service.id)}
            />
            {service.builtIn ? (
              <IntegrationIcon id={service.id} />
            ) : (
              <svg
                aria-hidden="true"
                className="size-5 text-black grayscale dark:invert"
              >
                <use href={`/docs/connection-marks.svg#${service.id}`} />
              </svg>
            )}
            <span>{service.name}</span>
            {service.id === selected && (
              <Check size={14} strokeWidth={2.5} aria-hidden="true" />
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

const examples = [
  { label: "Connections", args: null, preview: null },
  {
    label: "Browser automation",
    args: "extension/agent-browser",
    preview: <BrowserDemo />,
  },
  {
    label: "Blog",
    args: "blog",
    preview: <BlogDemo />,
  },
  {
    label: "Analytics",
    args: "analytics",
    preview: (
      <>
        <div className="flex justify-between text-muted-foreground">
          Vercel Web Analytics <span>Last 7 days</span>
        </div>
        <strong>2,481 visitors</strong>
        <svg viewBox="-1 -5 410 86" className={styles.chart} aria-hidden="true">
          <path
            pathLength="1"
            d="M0 72L22 64 45 68 74 40 98 54 130 50 148 59 167 38 194 49 213 32 240 38 272 16 300 24 330 15 356 24 382 8 400 4"
            stroke="currentColor"
            strokeWidth="2"
            fill="none"
          />
          <circle cx="400" cy="4" r="4" fill="currentColor" />
        </svg>
      </>
    ),
  },
  {
    label: "Speed Insights",
    args: "speed-insights",
    preview: (
      <div className={styles.speed}>
        <p>Vercel Speed Insights</p>
        <strong>Real Experience Score</strong>
        <ul className={styles.scores}>
          {[
            { route: "/", score: 98 },
            { route: "/blog", score: 94 },
            { route: "/dashboard", score: 89 },
          ].map(({ route, score }) => (
            <li key={route}>
              <div>
                <svg
                  viewBox="0 0 100 100"
                  fill="none"
                  strokeWidth="5"
                  aria-hidden="true"
                >
                  <circle
                    cx="50"
                    cy="50"
                    r="46"
                    stroke="var(--ds-gray-alpha-300)"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="46"
                    stroke="currentColor"
                    strokeLinecap="round"
                    pathLength="100"
                    strokeDasharray="100"
                    strokeDashoffset={100 - score}
                    transform="rotate(-90 50 50)"
                  />
                </svg>
                {score}
              </div>
              <code>{route}</code>
            </li>
          ))}
        </ul>
      </div>
    ),
  },
];

export function Customization({ children }: { children: ReactNode }) {
  const [label, setLabel] = useState(examples[0].label);
  const selected =
    examples.find((example) => example.label === label) ?? examples[0];
  const [serviceId, selectService] = useState(services[0].id);
  const service = services.find((item) => item.id === serviceId) ?? services[0];
  const command = `npx ai-startup add ${selected.args ?? service.args}`;
  return (
    <>
      <div>
        {children}
        <fieldset
          className={styles.choices}
          aria-label="Customization examples"
        >
          {examples.map((example) => (
            <button
              key={example.label}
              type="button"
              aria-pressed={selected === example}
              onClick={() => setLabel(example.label)}
            >
              {example.label}
            </button>
          ))}
        </fieldset>
      </div>
      <figure
        className={styles.preview}
        aria-label={`${selected.label} example`}
        aria-live="polite"
      >
        <div key={selected.label} className={styles.result}>
          {selected.preview ?? (
            <Connections selected={service.id} select={selectService} />
          )}
        </div>
        <figcaption className={styles.command}>
          <span aria-hidden="true" className="text-muted-foreground">
            $
          </span>
          <code>{command}</code>
          <CopyCommand key={command} command={command} />
        </figcaption>
      </figure>
    </>
  );
}
