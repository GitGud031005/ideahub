CREATE TABLE IF NOT EXISTS ideahub_private.highlight_imports (
  idea_id text NOT NULL REFERENCES public.ideas(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  range_digest text NOT NULL,
  PRIMARY KEY (idea_id, user_id, range_digest)
);
ALTER TABLE ideahub_private.highlight_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ideahub_private.highlight_imports FROM PUBLIC, anon, authenticated;
