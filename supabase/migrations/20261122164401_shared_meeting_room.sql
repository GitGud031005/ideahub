-- A null idea_id identifies the shared room. Legacy block sessions stay
-- scoped to their idea so the sweeper can finish and revoke existing grants.
ALTER TABLE ideahub_private.meeting_sessions ALTER COLUMN idea_id DROP NOT NULL;

CREATE UNIQUE INDEX meeting_sessions_one_open_shared
  ON ideahub_private.meeting_sessions ((1))
  WHERE idea_id IS NULL AND phase <> 'closed';
