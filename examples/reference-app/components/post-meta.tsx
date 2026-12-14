import { format, parseISO } from "date-fns";
import type { PostAuthor } from "@/lib/blog/posts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function PostDate({ date }: { date: string }) {
  return (
    <time dateTime={date} className="font-mono text-xs text-muted-foreground">
      {format(parseISO(date), "LLLL d, yyyy")}
    </time>
  );
}

export function PostMeta({
  author,
  date,
  className,
}: {
  author: PostAuthor;
  date: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Avatar size="sm">
        <AvatarFallback>{initials(author.name)}</AvatarFallback>
      </Avatar>
      <div className="flex flex-wrap items-center gap-x-2 text-sm">
        <span className="font-medium">{author.name}</span>
        {author.role ? (
          <span className="text-muted-foreground">{author.role}</span>
        ) : null}
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <PostDate date={date} />
      </div>
    </div>
  );
}
