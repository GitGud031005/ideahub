export interface TextHighlight {
  start: number;
  end: number;
}

export type IdeaHighlights = Record<string, TextHighlight[]>;
export interface HighlightRange extends TextHighlight { source: string }
export interface HighlightChange {
  action: "add" | "remove" | "import";
  ranges: HighlightRange[];
}
export const HIGHLIGHT_SOURCE = /^(?:title|description|comment:[a-zA-Z0-9_-]{1,100}:[0-9]{1,10})$/;
export function commentHighlightSource(id: string, revision?: number) {
  return "comment:" + id + ":" + (revision ?? 0);
}
export function splitHighlightSource(source: string) {
  const [kind, id, revision] = source.split(":");
  return kind === "comment" && id ? { id, revision: Number(revision) } : undefined;
}

export function addHighlight(highlights: TextHighlight[], range: TextHighlight): TextHighlight[] {
  const result: TextHighlight[] = [];
  for (const next of [...highlights, range].sort((a, b) => a.start - b.start)) {
    const previous = result.at(-1);
    if (previous && previous.end > next.start) {
      result[result.length - 1] = { start: previous.start, end: Math.max(previous.end, next.end) };
    } else {
      result.push(next);
    }
  }
  return result;
}
