# Studio Desk

Website checkpoint for a media production and social performance tracker.

This is a static HTML, CSS, and JavaScript website connected to an existing Supabase project. No build step is required. It signs in with Supabase Auth, reads the signed-in user's application role, and loads the project overview allowed by database Row Level Security.

## Current features

- Email/password sign-in and sign-out.
- Persistent sessions stored under an application-specific key, plus a password visibility control.
- Application-role lookup from `public.app_user_roles`.
- Employee name and role status from the `media_studio` schema.
- Separate account-manager and production-staff descriptions.
- Loading, invalid-login, missing-role, and connection-error states.
- Responsive layouts and keyboard-accessible controls.
- Project table powered by `media_studio.project_performance_report`, with client, type, due date, progress, and completion status.
- Search by project/client, type and status filters, sorting, and 10-row pages.
- Project-loading, empty, no-match, and retry states. Project text is rendered as text rather than HTML.
- Role-aware dashboard with active projects, due-soon projects, overdue milestones, upcoming deadlines, and completion-status counts.
- Manager-only project creation with alphabetical client selection, a new-client option, employee and role assignments, date validation, conditional Video/Photo details, duplicate-save protection, and automatic workspace refresh.
- Clickable project checklists with milestone completion for both roles, plus manager-only milestone editing and new milestone entry.
- Task tabs for upcoming project deadlines and individual overdue milestones, with shortcuts into each project checklist.
- Production stage labels (Filmed / shot, Edited, and Posted) that follow the corresponding completed checklist milestones.

## Enable project creation

Run [`database/05_create_project.sql`](database/05_create_project.sql) in **Supabase SQL Editor** after the existing database, login-role, and access-policy setup. Then run [`database/06_project_workflow.sql`](database/06_project_workflow.sql). Run these additive migrations in order; do not rerun the schema-reset script. Each should finish with `function_ready = true`.

The first migration adds a nullable request-ID column and installs `public.create_studio_project`. The second adds `public.create_studio_project_with_team`, which can create a client, project, subtype, and employee assignments in one transaction. Both preserve existing projects and are safe to rerun. The functions check the application role and run as the caller, so existing RLS still applies. The project trigger adds six starting milestones. Retried saves reuse a request ID to avoid duplicate projects.

The web form can open before these functions are installed, but saving requires both migrations.

## Publish with GitHub Pages

1. Open this repository's **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose **main** and **/ (root)**, then save.
4. Wait for GitHub's Pages deployment to finish. The Pages settings screen displays the live URL.

Expected URL after deployment: https://irawl254.github.io/302finalProj/

## Test with your private grader accounts

1. Sign in with the account-manager credentials saved in your private notes. Expect **Account manager** and **20** projects with the original sample data.
2. Sign out, then sign in with the production-staff credentials. Expect **Production staff** and **4** projects with the original sample assignments.
3. Refresh the page and confirm that the session is restored.
4. Sign out and try an incorrect password. Confirm an error appears and workspace data stays hidden.
5. As manager, expect 20 projects across two table pages. As staff, expect only assigned projects (1, 6, 11, and 16 with the original samples). Click a project name and check off an assigned project's milestone. Staff can complete milestones, but only managers can edit or add them.
6. Try a client-name search, a Video/Photo filter, a progress filter, sorting, and clearing filters. The project list and dashboard should remain correctly scoped while table filters change.
7. Check the dashboard as both user types. With the original sample records, the manager has 10 active projects and staff has 2. Deadline and overdue counts change with dates and data. Table filters do not change the dashboard scope.
8. After installing both project-creation migrations, sign in as manager and choose **New project**. Choose an existing client or add a new client, then add employee-role assignments. Create a photo or video project. Confirm it appears in the table with its starting checklist and team assignments, and remains after refreshing the browser. Click the project name to check off a milestone and confirm its percentage and stage update. As manager, edit a milestone and add one.
9. Sign in as staff and confirm that **New project** is not shown. A newly created project will not be visible to staff until an employee assignment is added.

For a database check after creating a project, replace `YOUR PROJECT NAME` below:

```sql
SELECT p.project_id, p.title, p.project_type, count(m.milestone_id) AS milestone_count
FROM media_studio.project p
JOIN media_studio.project_milestone m ON m.project_id = p.project_id
WHERE p.title = 'YOUR PROJECT NAME'
GROUP BY p.project_id, p.title, p.project_type;
```

Expect six milestones for each newly created project. New-project creation can include employee-role assignments. Managers can set or change milestone deadlines in the project checklist.

## Dashboard definitions

- **Active projects:** projects with unfinished milestones, including projects not started.
- **Due soon:** active projects due from today through six days later, covering seven calendar dates in the viewer's local time zone. The exact date window appears below the count.
- **Overdue milestones:** the sum of unfinished milestones past their target dates, as calculated by the PostgreSQL reporting view.
- **Upcoming deadlines:** the next five active projects due today or later. Already-overdue projects and completed projects are excluded.
- **Production snapshot:** project counts for Complete, In progress, and Not started, matching the table's progress labels.

Dashboard calculations use unfiltered, permission-scoped project and milestone rows. Searching or filtering the project table does not alter the dashboard totals. Loading and failures show unavailable values rather than stale counts; signing out clears the dashboard.

Counts change when database records or assignments change. Keep actual test credentials in private grader notes, outside this repository.

## Session isolation

GitHub Pages repositories under the same username share a browser origin. Studio Desk uses the custom Supabase Auth storage key `studio-desk:302finalProj:lypmqhzybbbwikyotlve:auth:v1` so it does not restore another app's saved session for the same Supabase project. Existing default-key sessions are left intact. The first visit after this change requires signing in to Studio Desk again; subsequent reloads restore only its own session.

## Supabase configuration

The browser's publishable key and project URL are in `config.js`. These public connection values are intended for frontend applications. Do not replace the publishable key with a secret or service-role key.

The website expects the earlier database and application-role SQL to be installed. The `public` and `media_studio` schemas must be exposed through the Data API. Leave `app_private` unexposed. RLS policies must be active: client-side visibility alone does not enforce permissions.

The Supabase browser SDK is pinned to version 2.120.0 and loaded from jsDelivr with a SHA-384 integrity check. If changing the SDK version, update the integrity hash as well.

## Local preview

Serve this folder over HTTP, for example:

```sh
python -m http.server 3000
```

Then open http://localhost:3000. Opening `index.html` directly as a `file://` URL is not the supported preview method.

## Database setup scripts

The existing database stays in Supabase. Publishing or updating this website does not rebuild it. Preserve the corrected database SQL separately for the course submission; the reset script deletes and recreates the project schema and should not run during website deployment.
