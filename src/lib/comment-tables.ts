type TextRange = { start: number; end: number };

interface TableRow extends TextRange {
  cells: TextRange[];
}

interface CommentTable extends TextRange {
  rows: TableRow[];
}

export function commentTables(text: string): CommentTable[] {
  if (!text.includes("\t")) return [];
  const tables: CommentTable[] = [];
  let rows: TableRow[] = [];
  const finish = () => {
    if (rows.length >= 2) tables.push({ start: rows[0].start, end: rows.at(-1)!.end, rows });
    rows = [];
  };
  for (const match of text.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
    const [line, content] = match;
    if (!line) break;
    const start = match.index;
    const end = start + line.length;
    if (!content.includes("\t")) { finish(); continue; }

    const cells: TextRange[] = [];
    let offset = start;
    for (const cell of content.split("\t")) {
      cells.push({ start: offset, end: offset + cell.length });
      offset += cell.length + 1;
    }
    const count = rows[0]?.cells.length;
    // A message is trimmed before saving, which can strip empty trailing cells from its final row.
    const fits = count === cells.length || (end === text.length && count !== undefined && cells.length < count);
    if (rows.length && !fits) finish();
    if (!rows.length && cells.some(cell => !text.slice(cell.start, cell.end).trim())) continue;

    const width = rows[0]?.cells.length ?? cells.length;
    while (cells.length < width) cells.push({ start: end, end });
    rows.push({ start, end, cells });
  }
  finish();
  return tables;
}
