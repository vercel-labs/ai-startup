import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { PostMeta } from "@/components/post-meta";
import { markdownToHtml } from "@/lib/blog/markdown";
import { getAllPosts, getPostBySlug } from "@/lib/blog/posts";

// The set of posts is fixed when the app is built, so every slug below is
// prerendered and anything else is a 404 instead of a request-time read.
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllPosts().map((post) => ({ slug: post.slug }));
}

export async function generateMetadata(
  props: PageProps<"/blog/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const post = getPostBySlug(slug);
  if (!post) return {};

  return {
    title: post.title,
    description: post.excerpt,
    openGraph: {
      type: "article",
      title: post.title,
      description: post.excerpt,
      publishedTime: post.date,
      authors: [post.author.name],
    },
  };
}

export default async function PostPage(props: PageProps<"/blog/[slug]">) {
  const { slug } = await props.params;
  const post = getPostBySlug(slug);
  if (!post) notFound();

  const content = await markdownToHtml(post.content);

  return (
    <article className="mx-auto max-w-2xl">
      <header className="space-y-6">
        <Link
          href="/blog"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> All posts
        </Link>
        <h1 className="text-4xl font-medium tracking-tight text-balance sm:text-5xl">
          {post.title}
        </h1>
        <p className="max-w-2xl text-lg leading-8 text-muted-foreground">
          {post.excerpt}
        </p>
        <PostMeta author={post.author} date={post.date} className="text-left" />
      </header>
      <div
        className="blog-prose mt-10"
        dangerouslySetInnerHTML={{ __html: content }}
      />
    </article>
  );
}
