import type { Metadata } from "next";
import { PostGrid } from "@/components/post-card";
import { Badge } from "@/components/ui/badge";
import { getAllPosts } from "@/lib/blog/posts";

export const metadata: Metadata = {
  title: "Blog",
  description:
    "Notes on what this template does, what it leaves to you, and why.",
};

// Posts are read from _posts during the build, so this whole page prerenders.
// It is outside the proxy matcher, which keeps it readable signed in or out.
export default function BlogIndex() {
  const posts = getAllPosts();

  return (
    <div className="space-y-16">
      <section className="space-y-5">
        <Badge variant="outline" className="font-mono text-xs">
          BLOG
        </Badge>
        <h1 className="max-w-2xl text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
          Notes from the build.
        </h1>
        <p className="max-w-xl text-lg leading-8 text-muted-foreground">
          What this template does, what it leaves to you, and the reasoning
          behind the parts that look opinionated.
        </p>
      </section>

      {posts.length > 0 ? (
        <PostGrid posts={posts} />
      ) : (
        <p className="leading-7 text-muted-foreground">
          No posts yet. Add a Markdown file to <code>_posts</code> to publish
          the first one.
        </p>
      )}
    </div>
  );
}
