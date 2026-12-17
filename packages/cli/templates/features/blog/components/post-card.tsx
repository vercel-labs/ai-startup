import Link from "next/link";
import { PostMeta } from "@/components/post-meta";
import { Card, CardContent } from "@/components/ui/card";
import type { PostMeta as PostMetaType } from "@/lib/blog/posts";

function Cover({ index }: { index: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 360"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 size-full bg-neutral-950 text-white motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105"
    >
      {Array.from({ length: 46 }, (_, i) => (
        <ellipse
          key={i}
          cx={300}
          cy={180}
          rx={220}
          ry={64 + i * 1.4}
          transform={`rotate(${i * ((index % 3) + 1) * 1.7 - 36} 300 180) translate(${index % 2 ? i * 2 : 0} 0)`}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.18 + i / 65}
          strokeWidth="1.1"
        />
      ))}
    </svg>
  );
}

export function PostCard({
  post,
  index = 0,
}: {
  post: PostMetaType;
  index?: number;
}) {
  return (
    <Link
      href={`/blog/${post.slug}`}
      className="group flex rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring"
    >
      <Card className="w-full gap-0 overflow-hidden py-0">
        <div className="relative aspect-video overflow-hidden">
          <Cover index={index} />
        </div>
        <CardContent className="flex flex-1 flex-col gap-3 p-5">
          <h2 className="text-xl font-medium leading-snug tracking-tight">
            {post.title}
          </h2>
          <p className="flex-1 text-sm leading-6 text-muted-foreground">
            {post.excerpt}
          </p>
          <PostMeta className="mt-3" author={post.author} date={post.date} />
        </CardContent>
      </Card>
    </Link>
  );
}

export function PostGrid({ posts }: { posts: PostMetaType[] }) {
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {posts.map((post, index) => (
        <PostCard key={post.slug} post={post} index={index} />
      ))}
    </div>
  );
}
