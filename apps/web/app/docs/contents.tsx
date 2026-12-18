"use client";

import {
  ArrowUpCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Menu,
  X,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./docs.module.css";
import type { Guide, NavEntry } from "./sections";

// Preserve links to the earlier single-page CLI guide.
const oldLinks: Record<string, string> = {
  start: "/docs/quick-start",
  list: "/docs/commands#list-options",
  help: "/docs/commands#command-help",
  setup: "/docs/setup",
  add: "/docs/add",
  pages: "/docs/pages",
  features: "/docs/features",
  connections: "/docs/connections",
  integrations: "/docs/connections#connect-user-accounts",
  registry: "/docs/eve",
  agents: "/docs/agents",
  troubleshooting: "/docs/doctor",
  conflicts: "/docs/doctor#file-conflicts",
};

function TableOfContents({ headings }: { headings: Guide["headings"] }) {
  const [active, setActive] = useState(headings[0].id);

  useEffect(() => {
    const elements = headings
      .map(({ id }) => document.getElementById(id))
      .filter((el) => el !== null);
    function update() {
      const current = elements
        .filter((heading) => heading.getBoundingClientRect().top <= 164)
        .at(-1);
      const bottom =
        window.scrollY + innerHeight >=
        document.documentElement.scrollHeight - 1;
      const target = elements.find((el) => `#${el.id}` === location.hash);
      const last =
        target && target.getBoundingClientRect().top >= 88
          ? target
          : elements.at(-1);
      setActive((bottom ? last : current)?.id ?? headings[0].id);
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("hashchange", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("hashchange", update);
    };
  }, [headings]);

  return (
    <aside className={styles.right}>
      <nav className={styles.toc} aria-label="On this page">
        <p>On this page</p>
        {headings.map(({ id, label }) => (
          <a
            key={id}
            href={`#${id}`}
            aria-current={active === id ? "location" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <a className={styles.back} href="#top">
        <ArrowUpCircle size={16} /> Scroll to top
      </a>
    </aside>
  );
}

function PageActions({ guide }: { guide: Guide }) {
  const [status, setStatus] = useState("");
  const markdown = `/docs/${guide.slug}.md`;
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy(link = false) {
    try {
      await navigator.clipboard.writeText(
        link ? location.href : guide.markdown,
      );
      setStatus("Copied");
    } catch {
      setStatus("Copy failed");
    }
  }

  const icon = status === "Copied" ? <Check size={16} /> : <Copy size={16} />;
  return (
    <>
      <div className={styles.title}>
        <h1>{guide.title}</h1>
        <div className={styles.copy}>
          <button type="button" onClick={() => copy()}>
            {icon}
            {status || "Copy page"}
          </button>
          <details name="docs-menu">
            <summary aria-label="Open page actions">
              <ChevronDown size={18} />
              <FileText size={18} />
            </summary>
            <div className={styles.dropdown}>
              <button type="button" onClick={() => copy()}>
                Copy for LLM
              </button>
              <a href={markdown} target="_blank" rel="noreferrer">
                View Markdown
              </a>
              <button type="button" onClick={() => copy(true)}>
                Copy link
              </button>
            </div>
          </details>
        </div>
      </div>
      <div className={styles.mobileActions}>
        <button type="button" onClick={() => copy()}>
          {icon}
          {status || "Copy for LLM"}
        </button>
        <a href={markdown} target="_blank" rel="noreferrer">
          <FileText size={14} /> View Markdown
        </a>
      </div>
      <span role="status" className="sr-only">
        {status}
      </span>
    </>
  );
}

export function Contents({
  guide,
  navigation,
  children,
}: {
  guide: Guide;
  navigation: NavEntry[];
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();

  useEffect(() => {
    function redirect() {
      const hash = location.hash.slice(1);
      if (guide.slug === "overview" && Object.hasOwn(oldLinks, hash))
        location.replace(oldLinks[hash]);
    }
    redirect();
    const dismiss = (event: KeyboardEvent | MouseEvent) => {
      const open = document.querySelector<HTMLDetailsElement>(
        'details[name="docs-menu"][open]',
      );
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        open?.querySelector("summary")?.focus();
      } else if (open?.querySelector("summary")?.contains(event.target as Node))
        return;
      if (open) open.open = false;
    };
    document.addEventListener("click", dismiss);
    document.addEventListener("keydown", dismiss);
    window.addEventListener("hashchange", redirect);
    return () => {
      document.removeEventListener("click", dismiss);
      document.removeEventListener("keydown", dismiss);
      window.removeEventListener("hashchange", redirect);
    };
  }, [guide.slug]);

  const sidebar = (
    <nav aria-label="Documentation" className={styles.navigation}>
      {navigation.map(({ title, href, group }, i) => (
        <div key={href}>
          {group && group !== navigation[i - 1]?.group && <p>{group}</p>}
          <Link
            href={href}
            aria-current={guide.href === href ? "page" : undefined}
            onClick={close}
          >
            {title}
          </Link>
        </div>
      ))}
    </nav>
  );

  return (
    <div className={styles.docs}>
      <main id="main-content" tabIndex={-1} className={styles.layout}>
        <aside className={styles.sidebar}>{sidebar}</aside>
        <article className={styles.article}>
          <div className={styles.mobileMenu}>
            <button type="button" onClick={() => dialog.current?.showModal()}>
              <Menu size={16} /> Menu
            </button>
          </div>
          <PageActions guide={guide} />
          <div className={styles.prose}>{children}</div>
        </article>
        <TableOfContents headings={guide.headings} />
      </main>
      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-label="Documentation"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className={styles.mobilePanel}>
          <div>
            <strong>Documentation</strong>
            <button type="button" aria-label="Close menu" onClick={close}>
              <X size={18} />
            </button>
          </div>
          {sidebar}
        </div>
      </dialog>
      {guide.slug !== "agents" && (
        <Link className={styles.forAgents} href="/docs/agents">
          For agents <ArrowUpRight size={14} />
        </Link>
      )}
    </div>
  );
}
