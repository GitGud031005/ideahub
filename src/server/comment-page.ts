import type { Comment } from "@/lib/domain";

const COMMENT_PAGE_BYTES = 3_000_000;

// Keep long-message pages below the function response limit without shortening messages.
export function fitCommentPage(comments: Comment[], limit: number): Comment[] {
  const items: Comment[] = [];
  let bytes = 0;
  for (const comment of comments) {
    if (items.length >= limit) break;
    bytes += Buffer.byteLength(JSON.stringify(comment), "utf8") + 1;
    if (bytes > COMMENT_PAGE_BYTES && items.length) break;
    items.push(comment);
  }
  return items;
}
