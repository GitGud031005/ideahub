export interface TextHighlight {
  start: number;
  end: number;
}

export type IdeaHighlights = Record<string, TextHighlight[]>;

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

export function parseHighlights(raw: string): IdeaHighlights {
  const data: unknown = JSON.parse(raw);
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  return Object.fromEntries(Object.entries(data).filter(([, ranges]) => Array.isArray(ranges) &&
    ranges.every((range, index) => range && Number.isInteger(range.start) && Number.isInteger(range.end) &&
      range.end > range.start && range.start >= (index === 0 ? 0 : ranges[index - 1].end))));
}
