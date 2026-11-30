ALTER TABLE public.comments
  ALTER COLUMN body TYPE text,
  ADD COLUMN deleted_at timestamptz,
  DROP CONSTRAINT comments_content_check,
  ADD CONSTRAINT comments_content_check CHECK (
    jsonb_typeof(attachments) = 'array' AND jsonb_array_length(attachments) <= 5
    AND (
      (deleted_at IS NULL AND (length(trim(body)) > 0 OR jsonb_array_length(attachments) > 0))
      OR (deleted_at IS NOT NULL AND body = '' AND attachments = '[]'::jsonb
        AND mentions = '[]'::jsonb AND search_text = '' AND pinned_at IS NULL)
    )
  );
