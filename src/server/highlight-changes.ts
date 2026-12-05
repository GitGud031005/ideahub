import { createHash } from "node:crypto";
import { addHighlight, splitHighlightSource, type HighlightChange, type HighlightRange, type IdeaHighlights } from "@/lib/idea-highlights";
import { AppError } from "./errors";

export function changeHighlights(current: IdeaHighlights, change: HighlightChange, lookup: (key: string) => string | undefined) {
  const next = { ...current };
  for (const { source, start, end } of change.ranges) {
    const old = next[source] ?? [];
    if (change.action !== "remove") {
      const text = lookup(source);
      if (text === undefined || end > text.length || !text.slice(start, end).trim()) {
        if (change.action === "import") continue;
        throw new AppError(409, "HIGHLIGHT_TEXT_CHANGED", "Đoạn chữ đã thay đổi. Hãy tải lại và chọn lại.");
      }
      next[source] = addHighlight(old, { start, end });
    } else {
      const remaining = old.flatMap(range => {
        if (range.end <= start || range.start >= end) return [range];
        return [
          ...(range.start < start ? [{ start: range.start, end: start }] : []),
          ...(range.end > end ? [{ start: end, end: range.end }] : []),
        ];
      });
      if (remaining.length) next[source] = remaining;
      else delete next[source];
    }
  }
  if (Object.values(next).reduce((count, ranges) => count + ranges.length, 0) > 2000) {
    throw new AppError(422, "HIGHLIGHT_LIMIT", "Block đã có tối đa 2.000 đoạn highlight. Hãy xóa bớt đoạn cũ.");
  }
  return JSON.stringify(next) === JSON.stringify(current) ? current : next;
}

export function highlightImportDigests(userId: string, ranges: HighlightRange[]) {
  return new Map(ranges.map(range => [
    createHash("sha256").update(JSON.stringify([userId, range.source, range.start, range.end])).digest("hex"), range,
  ]));
}

export function highlightedText(room: { title: string; description: string }, source: string, findComment: (id: string) =>
  { text: string; revision?: number; deletedAt?: unknown } | undefined) {
  if (source === "title" || source === "description") return room[source];
  const key = splitHighlightSource(source);
  if (!key) return;
  const comment = findComment(key.id);
  if (comment && !comment.deletedAt && (comment.revision ?? 0) === key.revision) return comment.text;
}
