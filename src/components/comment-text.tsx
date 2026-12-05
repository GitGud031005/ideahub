import { Fragment, useContext, useMemo, type ReactNode } from "react";
import type { Mention } from "@/lib/domain";
import type { TextHighlight } from "@/lib/idea-highlights";
import { commentTables } from "@/lib/comment-tables";
import { validMentions } from "@/lib/mentions";
import { sharedLinks } from "@/lib/shared-content";
import { HighlightRanges } from "./idea-highlights";

type RenderedHighlight = TextHighlight & { focusStart: number };
const noRanges: TextHighlight[] = [];
const noMentions: Mention[] = [];

function markedText(text: string, offset: number, ranges: RenderedHighlight[], href?: string): ReactNode {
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
    parts.push(<mark key={`highlight:${start}`} className="ih-text-highlight" role="button" tabIndex={range.focusStart >= start && range.focusStart < stop || href ? 0 : -1}
      aria-haspopup="dialog" data-highlight-start={range.start} data-highlight-end={range.end} data-highlight-href={href}>
      {text.slice(start - offset, stop - offset)}
    </mark>);
    cursor = stop;
  }
  if (!parts.length) return plain(offset, end);
  if (cursor < end) parts.push(plain(cursor, end));
  return parts;
}

function linkedText(text: string, offset: number, ranges: RenderedHighlight[]) {
  let start = offset;
  return text.split(/(https?:\/\/[^\s<>"']+)/gi).filter(Boolean).map(part => {
    const key = start;
    start += part.length;
    const href = /^https?:\/\//i.test(part) ? sharedLinks(part)[0] : undefined;
    return <span key={key}>{markedText(part, key, ranges, href)}</span>;
  });
}

function renderComment(text: string, mentions: Mention[], ranges: RenderedHighlight[], tables: ReturnType<typeof commentTables>) {
  const mentionsInText = validMentions(text, mentions);
  const renderRange = (start: number, end: number) => {
    const parts: ReactNode[] = [];
    let cursor = start;
    for (const mention of mentionsInText) {
      if (mention.end <= start) continue;
      if (mention.start >= end) break;
      const from = Math.max(start, mention.start), to = Math.min(end, mention.end);
      parts.push(...linkedText(text.slice(cursor, from), cursor, ranges));
      parts.push(<strong className="ih-mention" key={"mention:" + from} data-user-id={mention.userId}>
        {markedText(text.slice(from, to), from, ranges)}
      </strong>);
      cursor = to;
    }
    parts.push(...linkedText(text.slice(cursor, end), cursor, ranges));
    return parts;
  };
  if (!tables.length) return renderRange(0, text.length);

  function renderProse(start: number, end: number) {
    const prose = text.slice(start, end);
    const leadingBreaks = start > 0 ? prose.match(/^(?:[^\S\r\n]*[\r\n])+/)?.[0] ?? "" : "";
    const trailingBreaks = end < text.length ? prose.slice(leadingBreaks.length).match(/[\r\n]\s*$/)?.[0] ?? "" : "";
    // The table supplies the visual break. Keep the original separators for highlight offsets.
    return <>
      {leadingBreaks && <span hidden>{leadingBreaks}</span>}
      {renderRange(start + leadingBreaks.length, end - trailingBreaks.length)}
      {trailingBreaks && <span hidden>{trailingBreaks}</span>}
    </>;
  }

  function renderRow(row: (typeof tables)[number]["rows"][number], header: boolean) {
    const Cell = header ? "th" : "td";
    return <tr key={row.start}>{row.cells.map((cell, index) => {
      const next = row.cells[index + 1]?.start ?? row.end;
      return <Cell key={index} scope={header ? "col" : undefined}>
        {renderRange(cell.start, cell.end)}
        {/* Keep raw offsets intact for shared highlights that cross cells or rows. */}
        {next > cell.end && <span hidden>{text.slice(cell.end, next)}</span>}
      </Cell>;
    })}</tr>;
  }
  let offset = 0;
  const sections = tables.map(table => {
    const previous = offset;
    offset = table.end;
    return <Fragment key={table.start}>
      {renderProse(previous, table.start)}
      <div className="ih-comment-table-scroll" tabIndex={0} role="region" aria-label="Bảng trong tin nhắn">
        <table className="ih-comment-table">
          <thead>{renderRow(table.rows[0], true)}</thead>
          <tbody>{table.rows.slice(1).map(row => renderRow(row, false))}</tbody>
        </table>
      </div>
    </Fragment>;
  });
  return <>{sections}{renderProse(offset, text.length)}</>;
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
  const tables = useMemo(() => comment ? commentTables(text) : [], [comment, text]);
  const Wrapper = tables.length && Tag === "p" ? "div" : Tag;
  const content = useMemo(() => {
    const visible = ranges.filter(range => range.end <= text.length).map(range => {
      let focusStart = range.start;
      while (focusStart < range.end && /[\t\r\n]/.test(text[focusStart])) focusStart++;
      return { ...range, focusStart };
    });
    return comment ? renderComment(text, mentions, visible, tables) : markedText(text, 0, visible);
  }, [ranges, comment, mentions, text, tables]);
  return <Wrapper id={id} className={className} data-highlight-source={source} tabIndex={source ? -1 : undefined}>
    {content}
  </Wrapper>;
}
