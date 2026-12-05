import { HIGHLIGHT_SOURCE, type HighlightRange } from "./idea-highlights";

export function legacyHighlightKey(userId: string | null, ideaId: string) {
  return "ih-highlights:v1:" + JSON.stringify([userId, ideaId]);
}

export function readLegacyHighlightRanges(raw: string): HighlightRange[] {
  let storage: unknown;
  try { storage = JSON.parse(raw); } catch { return []; }
  if (!storage || typeof storage !== "object" || Array.isArray(storage)) return [];
  const ranges: HighlightRange[] = [];
  for (const [source, entries] of Object.entries(storage)) {
    if (!HIGHLIGHT_SOURCE.test(source) || !Array.isArray(entries)) continue;
    for (const range of entries) {
      if (!range || typeof range !== "object") continue;
      const { start, end } = range;
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= 256_000) {
        ranges.push({ source, start, end });
      }
    }
  }
  return ranges;
}

export async function importLegacyHighlights(storage: Pick<Storage, "getItem" | "removeItem">, ideaId: string, userId: string,
  send: (ranges: HighlightRange[]) => Promise<void>, signal: AbortSignal) {
  let sent = false;
  for (const key of [legacyHighlightKey(userId, ideaId), legacyHighlightKey(null, ideaId)]) {
    signal.throwIfAborted();
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const ranges = readLegacyHighlightRanges(raw);
    for (let index = 0; index < ranges.length; index += 100) {
      signal.throwIfAborted();
      await send(ranges.slice(index, index + 100));
      sent = true;
    }
    if (ranges.length && storage.getItem(key) === raw) storage.removeItem(key);
  }
  return sent;
}
