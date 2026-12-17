import type { Metadata } from "next";
import { PostGrid } from "@/components/post-card";
import { getAllPosts } from "@/lib/blog/posts";

export const metadata: Metadata = {
  title: "Blog",
  description:
    "Product insights and engineering notes from the team behind your AI agent.",
};

export default function BlogIndex() {
  const posts = getAllPosts();
  return (
    <div className="space-y-10">
      <header className="space-y-4">
        <h1 className="text-4xl font-medium tracking-tight sm:text-5xl">
          Blog
        </h1>
        <p className="max-w-lg text-lg text-muted-foreground sm:text-xl">
          Product insights and engineering notes from the team behind your AI
          agent.
        </p>
      </header>
      {posts.length ? (
        <PostGrid posts={posts} />
      ) : (
        <p className="text-center text-muted-foreground">No posts yet.</p>
      )}
    </div>
  );
}
