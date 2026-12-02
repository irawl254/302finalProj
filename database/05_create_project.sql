-- Run this file once in Supabase SQL Editor after the existing role/access SQL.
-- It is safe to rerun. It preserves existing projects and accounts.
BEGIN;

-- A stable request ID prevents duplicate projects when a save is retried.
ALTER TABLE media_studio.project
  ADD COLUMN IF NOT EXISTS creation_request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS project_creation_request_idx
  ON media_studio.project(creation_request_id);

CREATE OR REPLACE FUNCTION public.create_studio_project(
  p_request_id uuid,
  p_client_id bigint,
  p_title text,
  p_description text,
  p_start_date date,
  p_due_date date,
  p_project_type text,
  p_video_duration_seconds integer DEFAULT NULL,
  p_video_orientation text DEFAULT NULL,
  p_photo_count integer DEFAULT NULL,
  p_photo_intended_use text DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_id bigint;
  v_title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_description text := nullif(regexp_replace(p_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_intended_use text := nullif(regexp_replace(p_photo_intended_use, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
BEGIN
  IF NOT app_private.is_manager() THEN
    RAISE EXCEPTION 'Only account managers can create projects.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A save request ID is required.' USING ERRCODE = '22023';
  END IF;
  IF v_title IS NULL OR char_length(v_title) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Enter a project title of 1 to 200 characters.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_description) > 5000 THEN
    RAISE EXCEPTION 'Keep the description within 5000 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_client_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM media_studio.client WHERE client_id = p_client_id
  ) THEN
    RAISE EXCEPTION 'Select an existing client.' USING ERRCODE = '22023';
  END IF;
  IF p_start_date IS NULL OR p_due_date IS NULL OR p_due_date < p_start_date THEN
    RAISE EXCEPTION 'Choose dates with the due date on or after the start date.' USING ERRCODE = '22023';
  END IF;
  IF p_project_type IS NULL OR p_project_type NOT IN ('Video', 'Photo') THEN
    RAISE EXCEPTION 'Choose Video or Photo.' USING ERRCODE = '22023';
  END IF;
  IF p_project_type = 'Video' THEN
    IF p_video_duration_seconds IS NULL OR p_video_duration_seconds NOT BETWEEN 1 AND 86400
      OR p_video_orientation IS NULL OR p_video_orientation NOT IN ('Portrait', 'Landscape', 'Square') THEN
      RAISE EXCEPTION 'Enter a video duration of 1 to 86400 seconds and a valid orientation.' USING ERRCODE = '22023';
    END IF;
    IF p_photo_count IS NOT NULL OR p_photo_intended_use IS NOT NULL THEN
      RAISE EXCEPTION 'Photo details only apply to photo projects.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF p_photo_count IS NULL OR p_photo_count NOT BETWEEN 1 AND 10000
      OR v_intended_use IS NULL OR char_length(v_intended_use) > 500 THEN
      RAISE EXCEPTION 'Enter a photo count of 1 to 10000 and an intended use of 1 to 500 characters.' USING ERRCODE = '22023';
    END IF;
    IF p_video_duration_seconds IS NOT NULL OR p_video_orientation IS NOT NULL THEN
      RAISE EXCEPTION 'Video details only apply to video projects.' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO media_studio.project (
    client_id, title, description, start_date, due_date, project_type, creation_request_id
  ) VALUES (
    p_client_id, v_title, v_description, p_start_date, p_due_date, p_project_type, p_request_id
  ) ON CONFLICT (creation_request_id) DO NOTHING
  RETURNING project_id INTO v_id;

  IF v_id IS NULL THEN
    -- A repeat with identical details returns the original project.
    SELECT p.project_id INTO v_id
    FROM media_studio.project p
    WHERE p.creation_request_id = p_request_id
      AND ROW(p.client_id, p.title, p.description, p.start_date, p.due_date, p.project_type)
        IS NOT DISTINCT FROM ROW(p_client_id, v_title, v_description, p_start_date, p_due_date, p_project_type)
      AND (
        (p_project_type = 'Video' AND EXISTS (
          SELECT 1 FROM media_studio.video_project v WHERE v.project_id = p.project_id
            AND v.target_duration_seconds = p_video_duration_seconds AND v.orientation = p_video_orientation
        )) OR
        (p_project_type = 'Photo' AND EXISTS (
          SELECT 1 FROM media_studio.photo_project f WHERE f.project_id = p.project_id
            AND f.target_photo_count = p_photo_count AND f.intended_use = v_intended_use
        ))
      );
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'This save request already saved different details. Refresh your project list before starting another project.' USING ERRCODE = '22023';
    END IF;
    RETURN v_id;
  END IF;

  IF p_project_type = 'Video' THEN
    INSERT INTO media_studio.video_project (project_id, target_duration_seconds, orientation)
    VALUES (v_id, p_video_duration_seconds, p_video_orientation);
  ELSE
    INSERT INTO media_studio.photo_project (project_id, target_photo_count, intended_use)
    VALUES (v_id, p_photo_count, v_intended_use);
  END IF;

  -- The existing project trigger creates all six default milestones.
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_studio_project(uuid,bigint,text,text,date,date,text,integer,text,integer,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_studio_project(uuid,bigint,text,text,date,date,text,integer,text,integer,text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT to_regprocedure(
  'public.create_studio_project(uuid,bigint,text,text,date,date,text,integer,text,integer,text)'
) IS NOT NULL AS function_ready;
