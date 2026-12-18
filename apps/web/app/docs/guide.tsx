import { ArrowLeft, ArrowRight, Link2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AddExample } from "./add-example";
import { Command } from "./command";
import { Contents } from "./contents";
import styles from "./docs.module.css";
import { anchor, type Guide, navigation } from "./sections";

export function metadataFor(guide: Guide): Metadata {
  const title = guide.title;
  const description = guide.description.replace(/\x60/g, "");
  return { title, description, openGraph: { title, description } };
}

export function DocsPage({ guide }: { guide: Guide }) {
  const position = navigation.findIndex((item) => item.href === guide.href);
  const previous = navigation[position - 1];
  const next = navigation[position + 1];

  return (
    <Contents key={guide.slug} guide={guide} navigation={navigation}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: () => null,
          h2: ({ children }) => {
            const id = anchor(String(children));
            return (
              <h2 id={id}>
                <a href={`#${id}`}>
                  {children}
                  <Link2 aria-hidden size={18} />
                </a>
              </h2>
            );
          },
          pre: ({ node }) => {
            const code = node?.children[0];
            if (code?.type !== "element") return null;
            const value = code.children[0];
            if (value?.type !== "text") return null;
            if (code.data?.meta === "builder") return <AddExample />;
            return <Command text={value.value.trimEnd()} />;
          },
          a: ({ children, href = "" }) => {
            // The same Markdown links must work in GitHub's file viewer.
            const url = href.replace(/^([a-z-]+)\.md(?=#|$)/, "/docs/$1");
            return url.startsWith("/") ? (
              <Link href={url}>{children}</Link>
            ) : (
              <a href={url}>{children}</a>
            );
          },
          table: ({ children }) => (
            <div className={styles.table}>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {guide.markdown}
      </Markdown>
      <nav className={styles.pager} aria-label="Adjacent guides">
        {previous && (
          <Link href={previous.href} rel="prev">
            <small>
              <ArrowLeft size={14} /> Previous
            </small>
            {previous.title}
          </Link>
        )}
        {next && (
          <Link href={next.href} rel="next">
            <small>
              Next <ArrowRight size={14} />
            </small>
            {next.title}
          </Link>
        )}
      </nav>
    </Contents>
  );
}
