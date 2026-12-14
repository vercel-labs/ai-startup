import "server-only";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import matter from "gray-matter";

export type PostAuthor = {
  name: string;
  role?: string;
};

export type PostMeta = {
  slug: string;
  title: string;
  excerpt: string;
  date: string;
  author: PostAuthor;
};

export type Post = PostMeta & {
  content: string;
};

// Posts are Markdown committed next to the code, so every read here happens
// during the build: the index prerenders and `dynamicParams = false` keeps
// unknown slugs from reaching the filesystem at request time.
const postsDirectory = join(process.cwd(), "_posts");

function parsePost(slug: string, fileContents: string): Post {
  const { data, content } = matter(fileContents);
  const { title, excerpt, date, author } = data;

  if (typeof title !== "string" || typeof excerpt !== "string") {
    throw new Error(`_posts/${slug}.md needs a title and an excerpt`);
  }
  // gray-matter turns an unquoted YAML date into a Date, so normalize both
  // forms to the ISO string the pages and <time> elements expect.
  const published = date instanceof Date ? date : new Date(String(date));
  if (Number.isNaN(published.getTime())) {
    throw new Error(`_posts/${slug}.md needs an ISO 8601 date`);
  }
  if (typeof author?.name !== "string") {
    throw new Error(`_posts/${slug}.md needs an author name`);
  }

  return {
    slug,
    title,
    excerpt,
    date: published.toISOString(),
    author: { name: author.name, role: author.role },
    content,
  };
}

export function getPostSlugs(): string[] {
  return readdirSync(postsDirectory)
    .filter((entry) => entry.endsWith(".md"))
    .map((entry) => entry.replace(/\.md$/, ""));
}

export function getPostBySlug(slug: string): Post | null {
  // A slug reaching this from a URL must not be able to walk out of _posts.
  if (!getPostSlugs().includes(slug)) return null;
  return parsePost(
    slug,
    readFileSync(join(postsDirectory, `${slug}.md`), "utf8"),
  );
}

export function getAllPosts(): Post[] {
  return getPostSlugs()
    .map((slug) =>
      parsePost(slug, readFileSync(join(postsDirectory, `${slug}.md`), "utf8")),
    )
    .sort((a, b) => (a.date > b.date ? -1 : 1));
}
