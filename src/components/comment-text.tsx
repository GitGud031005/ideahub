import { useContext, useMemo, type ReactNode } from "react";
import type { Mention } from "@/lib/domain";
import type { TextHighlight } from "@/lib/idea-highlights";
import { validMentions } from "@/lib/mentions";
import { sharedLinks } from "@/lib/shared-content";
import { HighlightRanges } from "./idea-highlights";

const noRanges: TextHighlight[] = [];
const noMentions: Mention[] = [];

function markedText(text: string, offset: number, ranges: TextHighlight[], href?: string): ReactNode {
  const end = offset + text.length;
  const plain = (start: number, stop: number) => {
    const fragment = text.slice(start - offset, stop - offset);
    return href && fragment ? <a key={start} href={href} target="_blank" rel="noopener noreferrer">{fragment}</a> : fragment;
  };
  const parts: ReactNode[] = [];
  let cursor = offset;
  for (const range of ranges) {
    if (range.end <= offset) continue;
    if (range.start >= end) break;
    const start = Math.max(offset, range.start), stop = Math.min(end, range.end);
    if (cursor < start) parts.push(plain(cursor, start));
    parts.push(<mark key={`highlight:${start}`} className="ih-text-highlight" role="button" tabIndex={start === range.start || href ? 0 : -1}
      aria-haspopup="dialog" data-highlight-start={range.start} data-highlight-end={range.end} data-highlight-href={href}>
      {text.slice(start - offset, stop - offset)}
    </mark>);
    cursor = stop;
  }
  if (!parts.length) return plain(offset, end);
  if (cursor < end) parts.push(plain(cursor, end));
  return parts;
}

function linkedText(text: string, offset: number, ranges: TextHighlight[]) {
  let start = offset;
  return text.split(/(https?:\/\/[^\s<>"']+)/gi).filter(Boolean).map(part => {
    const key = start;
    start += part.length;
    const href = /^https?:\/\//i.test(part) ? sharedLinks(part)[0] : undefined;
    return <span key={key}>{markedText(part, key, ranges, href)}</span>;
  });
}

function commentRuns(text: string, mentions: Mention[], ranges: TextHighlight[]) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const mention of validMentions(text, mentions)) {
    parts.push(...linkedText(text.slice(cursor, mention.start), cursor, ranges));
    parts.push(<strong className="ih-mention" key={`mention:${mention.start}`} data-user-id={mention.userId}>
      {markedText(text.slice(mention.start, mention.end), mention.start, ranges)}
    </strong>);
    cursor = mention.end;
  }
  parts.push(...linkedText(text.slice(cursor), cursor, ranges));
  return parts;
}

export function HighlightableText({ as: Tag = "p", id, className, source, text, comment, mentions = noMentions }: {
  as?: "p" | "h2";
  id?: string;
  className?: string;
  source?: string;
  text: string;
  comment?: boolean;
  mentions?: Mention[];
}) {
  const highlights = useContext(HighlightRanges);
  const ranges = (source && highlights[source]) || noRanges;
  const content = useMemo(() => {
    const visible = ranges.filter(range => range.end <= text.length);
    return comment ? commentRuns(text, mentions, visible) : markedText(text, 0, visible);
  }, [ranges, comment, mentions, text]);
  return <Tag id={id} className={className} data-highlight-source={source} tabIndex={source ? -1 : undefined}>
    {content}
  </Tag>;
}
