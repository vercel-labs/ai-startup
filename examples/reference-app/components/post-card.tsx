import Link from "next/link";
import type { PostMeta as PostMetaType } from "@/lib/blog/posts";
import { PostMeta } from "@/components/post-meta";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// The link is the whole card, so nothing inside it may be interactive: the
// author and date are plain text rather than links of their own.
export function PostCard({ post }: { post: PostMetaType }) {
  return (
    <Link
      href={`/blog/${post.slug}`}
      className="group/post flex rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Card className="flex-1 transition-colors group-hover/post:bg-muted/40 group-hover/post:ring-foreground/20">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">{post.title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          <p className="flex-1 leading-6 text-muted-foreground">
            {post.excerpt}
          </p>
          <PostMeta author={post.author} date={post.date} />
        </CardContent>
      </Card>
    </Link>
  );
}

export function PostGrid({ posts }: { posts: PostMetaType[] }) {
  return (
    <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {posts.map((post) => (
        <PostCard key={post.slug} post={post} />
      ))}
    </div>
  );
}
