import type { DatabasePool } from "./postgres-repository";

const addHighlightsColumn = "ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS highlights jsonb NOT NULL DEFAULT '{}'::jsonb";
const hasHighlightsColumn = "SELECT 1 FROM pg_attribute WHERE attrelid = 'public.ideas'::regclass AND attname = 'highlights' AND NOT attisdropped";

// Older installations can initialize the additive column through the application role.
export async function ensureHighlightSchema(pool: DatabasePool) {
  if ((await pool.query(hasHighlightsColumn)).rowCount) return;
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(569920127)");
    if (!(await db.query(hasHighlightsColumn)).rowCount) await db.query(addHighlightsColumn);
    await db.query("COMMIT");
  } catch (error) {
    try { await db.query("ROLLBACK"); } catch { broken = true; }
    throw error;
  } finally {
    db.release(broken);
  }
}
