-- Apply after database/05_create_project.sql.
-- Adds atomic project creation with an optional new client and employee team.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_studio_project_with_team(
  p_request_id uuid,
  p_client_id bigint,
  p_new_client_business_name text,
  p_new_client_contact_name text,
  p_new_client_contact_email text,
  p_new_client_contact_phone text,
  p_title text,
  p_description text,
  p_start_date date,
  p_due_date date,
  p_project_type text,
  p_video_duration_seconds integer DEFAULT NULL,
  p_video_orientation text DEFAULT NULL,
  p_photo_count integer DEFAULT NULL,
  p_photo_intended_use text DEFAULT NULL,
  p_assignments jsonb DEFAULT '[]'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_client_id bigint;
  v_project_id bigint;
  v_existing_client_id bigint;
  v_existing_title text;
  v_existing_description text;
  v_existing_start_date date;
  v_existing_due_date date;
  v_existing_project_type text;
  v_existing_business_name text;
  v_existing_contact_name text;
  v_existing_contact_email text;
  v_existing_contact_phone text;
  v_title text := nullif(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_description text := nullif(regexp_replace(p_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_business_name text := nullif(regexp_replace(p_new_client_business_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_contact_name text := nullif(regexp_replace(p_new_client_contact_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_contact_email text := nullif(regexp_replace(p_new_client_contact_email, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_contact_phone text := nullif(regexp_replace(p_new_client_contact_phone, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
BEGIN
  IF NOT app_private.is_manager() THEN
    RAISE EXCEPTION 'Only account managers can create projects.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A save request ID is required.' USING ERRCODE = '22023';
  END IF;
  IF p_assignments IS NULL OR jsonb_typeof(p_assignments) <> 'array' THEN
    RAISE EXCEPTION 'Employee assignments must be a list.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_assignments) AS item(value)
    WHERE coalesce(item.value->>'employee_id', '') !~ '^[1-9][0-9]*$'
       OR nullif(regexp_replace(coalesce(item.value->>'role_on_project', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Choose an employee and project role for each assignment.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_assignments) AS item(value)
    GROUP BY (item.value->>'employee_id')::bigint, item.value->>'role_on_project'
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'An employee and role can only be assigned once to a project.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_assignments) AS item(value)
    WHERE NOT EXISTS (
      SELECT 1
      FROM media_studio.employee_role er
      WHERE er.employee_id = (item.value->>'employee_id')::bigint
        AND er.role_name = item.value->>'role_on_project'
    )
  ) THEN
    RAISE EXCEPTION 'Choose a project role that belongs to the selected employee.' USING ERRCODE = '22023';
  END IF;

  -- A repeated submission returns the original project without making a second client.
  SELECT p.project_id, p.client_id, p.title, p.description, p.start_date, p.due_date,
         p.project_type, c.business_name, c.contact_name, c.contact_email, c.contact_phone
  INTO v_project_id, v_existing_client_id, v_existing_title, v_existing_description,
       v_existing_start_date, v_existing_due_date, v_existing_project_type,
       v_existing_business_name, v_existing_contact_name, v_existing_contact_email,
       v_existing_contact_phone
  FROM media_studio.project p
  JOIN media_studio.client c ON c.client_id = p.client_id
  WHERE p.creation_request_id = p_request_id
  FOR UPDATE OF p;

  IF FOUND THEN
    IF ROW(v_existing_title, v_existing_description, v_existing_start_date, v_existing_due_date, v_existing_project_type)
       IS DISTINCT FROM ROW(v_title, v_description, p_start_date, p_due_date, p_project_type) THEN
      RAISE EXCEPTION 'This save request already saved different project details.' USING ERRCODE = '22023';
    END IF;
    IF p_client_id IS NOT NULL AND p_client_id <> v_existing_client_id THEN
      RAISE EXCEPTION 'This save request already belongs to a different client.' USING ERRCODE = '22023';
    END IF;
    IF p_client_id IS NULL AND ROW(v_existing_business_name, v_existing_contact_name, v_existing_contact_email, v_existing_contact_phone)
       IS DISTINCT FROM ROW(v_business_name, v_contact_name, v_contact_email, v_contact_phone) THEN
      RAISE EXCEPTION 'This save request already saved different client details.' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM media_studio.project_assignment a WHERE a.project_id = v_project_id)
       <> jsonb_array_length(p_assignments)
       OR EXISTS (
         SELECT 1
         FROM jsonb_array_elements(p_assignments) AS item(value)
         WHERE NOT EXISTS (
           SELECT 1
           FROM media_studio.project_assignment a
           WHERE a.project_id = v_project_id
             AND a.employee_id = (item.value->>'employee_id')::bigint
             AND a.role_on_project = item.value->>'role_on_project'
         )
       ) THEN
      RAISE EXCEPTION 'This save request already saved different employee assignments.' USING ERRCODE = '22023';
    END IF;
    RETURN v_project_id;
  END IF;

  IF p_client_id IS NULL THEN
    IF v_business_name IS NULL OR char_length(v_business_name) > 200
       OR v_contact_name IS NULL OR char_length(v_contact_name) > 200
       OR v_contact_email IS NULL OR char_length(v_contact_email) > 320
       OR char_length(v_contact_phone) > 50 THEN
      RAISE EXCEPTION 'Enter a business name, contact name, and valid contact email for the new client.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO media_studio.client (business_name, contact_name, contact_email, contact_phone)
    VALUES (v_business_name, v_contact_name, v_contact_email, v_contact_phone)
    RETURNING client_id INTO v_client_id;
  ELSE
    v_client_id := p_client_id;
  END IF;

  v_project_id := public.create_studio_project(
    p_request_id,
    v_client_id,
    p_title,
    p_description,
    p_start_date,
    p_due_date,
    p_project_type,
    p_video_duration_seconds,
    p_video_orientation,
    p_photo_count,
    p_photo_intended_use
  );

  INSERT INTO media_studio.project_assignment (
    employee_id, project_id, role_on_project, assigned_date, hours_worked
  )
  SELECT
    (item.value->>'employee_id')::bigint,
    v_project_id,
    item.value->>'role_on_project',
    p_start_date,
    0
  FROM jsonb_array_elements(p_assignments) AS item(value)
  ON CONFLICT (employee_id, project_id, role_on_project) DO NOTHING;

  RETURN v_project_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_studio_project_with_team(
  uuid,bigint,text,text,text,text,text,text,date,date,text,integer,text,integer,text,jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_studio_project_with_team(
  uuid,bigint,text,text,text,text,text,text,date,date,text,integer,text,integer,text,jsonb
) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT to_regprocedure(
  'public.create_studio_project_with_team(uuid,bigint,text,text,text,text,text,text,date,date,text,integer,text,integer,text,jsonb)'
) IS NOT NULL AS function_ready;
