import "server-only";

import { remark } from "remark";
import html from "remark-html";

// remark-html sanitizes by default, so raw HTML written into a post is dropped
// rather than rendered. Keep that default: it is what makes the `PostBody`
// `dangerouslySetInnerHTML` safe if a post ever arrives from outside the repo.
const processor = remark().use(html);

export async function markdownToHtml(markdown: string): Promise<string> {
  return String(await processor.process(markdown));
}
