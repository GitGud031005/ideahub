import type { DatabasePool } from "./postgres-repository";

const addHighlightsColumn = "ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS highlights jsonb NOT NULL DEFAULT '{}'::jsonb";
const hasHighlightsColumn = "SELECT 1 FROM pg_attribute WHERE attrelid = 'public.ideas'::regclass AND attname = 'highlights' AND NOT attisdropped";

const highlightImportSchema = "CREATE TABLE IF NOT EXISTS ideahub_private.highlight_imports (\n  idea_id text NOT NULL REFERENCES public.ideas(id) ON DELETE CASCADE,\n  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,\n  range_digest text NOT NULL,\n  PRIMARY KEY (idea_id, user_id, range_digest)\n);\nALTER TABLE ideahub_private.highlight_imports ENABLE ROW LEVEL SECURITY;\nREVOKE ALL ON ideahub_private.highlight_imports FROM PUBLIC, anon, authenticated;";
const hasHighlightImports = "SELECT 1 WHERE to_regclass('ideahub_private.highlight_imports') IS NOT NULL";

export function ensureHighlightSchema(pool: DatabasePool) {
  return ensureSchema(pool, hasHighlightsColumn, addHighlightsColumn);
}

export function ensureHighlightImportSchema(pool: DatabasePool) {
  return ensureSchema(pool, hasHighlightImports, highlightImportSchema);
}

// Older installations can initialize the additive schema through the application role.
async function ensureSchema(pool: DatabasePool, exists: string, sql: string) {
  if ((await pool.query(exists)).rowCount) return;
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(569920127)");
    if (!(await db.query(exists)).rowCount) {
      for (const statement of sql.split(";").filter(value => value.trim())) await db.query(statement);
    }
    await db.query("COMMIT");
  } catch (error) {
    try { await db.query("ROLLBACK"); } catch { broken = true; }
    throw error;
  } finally {
    db.release(broken);
  }
}
