(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const boot = byId("boot");
  const loginScreen = byId("sign-in-screen");
  const workspace = byId("workspace");
  const form = byId("sign-in-form");
  const signInButton = byId("sign-in-button");
  const signOutButton = byId("sign-out");
  const refreshButton = byId("refresh-access");
  const loginError = byId("login-error");
  const workspaceError = byId("workspace-error");
  let activeSession = null;
  let renderVersion = 0;
  let currentRole = null;
  let projectRows = [];
  let projectPage = 1;
  let projectLoadVersion = 0;
  let projectLoadState = "idle";
  const PAGE_SIZE = 10;
  const projectControls = ["project-search", "project-type", "project-status", "project-sort"];
  const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

  // An older cached page may load the updated script during a deployment.
  if (!byId("projects-section") || !byId("dashboard-section") || !byId("new-project-dialog") || !window.StudioProjectForm) {
    byId("boot-message").textContent = "Your workspace has been updated. Reload the page to continue.";
    byId("reload").hidden = false;
    byId("reload").addEventListener("click", () => {
      const fresh = new URL(window.location.href);
      fresh.searchParams.set("version", "5");
      window.location.replace(fresh.href);
    });
    return;
  }

  function clearProjectFilters() {
    byId("project-search").value = "";
    byId("project-type").value = "";
    byId("project-status").value = "";
    byId("project-sort").value = "due-asc";
    projectPage = 1;
  }

  function resetProjects() {
    projectLoadVersion += 1;
    projectRows = [];
    projectLoadState = "idle";
    byId("projects-section").hidden = true;
    byId("projects-body").replaceChildren();
    byId("dashboard-section").hidden = true;
    renderDashboard();
    clearProjectFilters();
  }

  function normalizedText(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  }

  function progressValue(row) {
    const value = Number(row.progress_pct);
    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  }

  function projectStatus(row) {
    if (Number(row.milestone_count) > 0 && Number(row.completed_milestones) >= Number(row.milestone_count)) return "complete";
    return Number(row.completed_milestones) > 0 ? "in-progress" : "not-started";
  }

  function dueDateLabel(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return "—";
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" })
      .format(new Date(year, month - 1, day));
  }

  function localToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function addCalendarDays(value, days) {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day + days);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function renderDashboard() {
    const ready = projectLoadState === "ready";
    const failed = projectLoadState === "error";
    const today = localToday();
    const through = addCalendarDays(today, 6);
    byId("dashboard-section").setAttribute("aria-busy", String(projectLoadState === "loading"));
    byId("dashboard-date").textContent = `Today · ${dueDateLabel(today)}`;
    byId("due-soon-window").textContent = `Today through ${dueDateLabel(through)}.`;
    byId("upcoming-deadlines").replaceChildren();
    byId("upcoming-deadlines").hidden = true;
    byId("snapshot-breakdown").hidden = !ready;
    byId("snapshot-state").hidden = ready;
    byId("upcoming-deadlines-state").hidden = false;
    if (!ready) {
      ["active-project-count", "due-soon-count", "overdue-milestone-count", "snapshot-complete-count", "snapshot-progress-count", "snapshot-not-started-count"]
        .forEach((id) => { byId(id).textContent = "—"; });
      ["complete", "progress", "not-started"].forEach((id) => {
        const bar = byId(`snapshot-${id}-bar`);
        bar.max = 1;
        bar.value = 0;
        bar.setAttribute("aria-valuetext", "Unavailable");
      });
      byId("snapshot-state").textContent = failed ? "Summary unavailable. Refresh your workspace to try again." : "Loading project progress…";
      byId("upcoming-deadlines-state").textContent = failed ? "Deadlines couldn’t load. Refresh your workspace to try again." : "Loading upcoming deadlines…";
      byId("dashboard-status").textContent = failed ? "Dashboard unavailable." : "Loading dashboard.";
      return;
    }

    const counts = { complete: 0, "in-progress": 0, "not-started": 0 };
    const active = projectRows.filter((row) => projectStatus(row) !== "complete");
    projectRows.forEach((row) => { counts[projectStatus(row)] += 1; });
    const upcoming = active.filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.due_date ?? "") && row.due_date >= today)
      .sort((a, b) => a.due_date.localeCompare(b.due_date) || nameOrder.compare(String(a.project_id), String(b.project_id)));
    const dueSoon = upcoming.filter((row) => row.due_date <= through).length;
    const overdue = projectRows.reduce((total, row) => {
      const count = Number(row.overdue_milestones);
      return total + (Number.isFinite(count) ? Math.max(0, count) : 0);
    }, 0);
    byId("active-project-count").textContent = String(active.length);
    byId("due-soon-count").textContent = String(dueSoon);
    byId("overdue-milestone-count").textContent = String(overdue);

    [["complete", "complete"], ["in-progress", "progress"], ["not-started", "not-started"]].forEach(([status, id]) => {
      byId(`snapshot-${id}-count`).textContent = String(counts[status]);
      const bar = byId(`snapshot-${id}-bar`);
      bar.max = Math.max(1, projectRows.length);
      bar.value = counts[status];
      bar.setAttribute("aria-valuetext", `${counts[status]} of ${projectRows.length} projects`);
    });
    if (upcoming.length) {
      const items = upcoming.slice(0, 5).map((row) => {
        const item = document.createElement("li");
        const details = document.createElement("div");
        details.append(textElement("span", row.title || "Untitled project", "deadline-title"),
          textElement("span", `${row.business_name || "Client"} · ${row.project_type || "Project"}`, "deadline-meta"));
        const time = textElement("time", row.due_date === today ? "Today" : dueDateLabel(row.due_date), `deadline-date${row.due_date === today ? " deadline-today" : ""}`);
        time.dateTime = row.due_date;
        item.append(details, time);
        return item;
      });
      byId("upcoming-deadlines").replaceChildren(...items);
      byId("upcoming-deadlines").hidden = false;
      byId("upcoming-deadlines-state").hidden = true;
    } else {
      byId("upcoming-deadlines-state").textContent = "No upcoming project deadlines. Active projects due today or later will appear here.";
    }
    byId("dashboard-status").textContent = `${projectRows.length} accessible projects, ${active.length} active projects, ${overdue} overdue milestones.`;
  }

  function textElement(tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function projectTableRow(row) {
    const tr = document.createElement("tr");
    tr.dataset.projectId = String(row.project_id);
    const status = projectStatus(row);
    const title = document.createElement("td");
    title.append(textElement("span", row.title || "Untitled project", "project-title"));
    const clientCell = textElement("td", row.business_name || "—", "project-client");
    const type = document.createElement("td");
    type.append(textElement("span", row.project_type || "—", `type-badge ${row.project_type === "Photo" ? "type-photo" : "type-video"}`));
    const due = document.createElement("td");
    const time = textElement("time", dueDateLabel(row.due_date));
    if (/^\d{4}-\d{2}-\d{2}$/.test(row.due_date ?? "")) time.dateTime = row.due_date;
    due.append(time);
    if (row.due_date && row.due_date < localToday() && status !== "complete") {
      due.append(textElement("span", "Overdue", "due-overdue"));
    }
    const milestones = document.createElement("td");
    const progressLine = document.createElement("div");
    progressLine.className = "project-progress-line";
    const progress = document.createElement("progress");
    progress.max = 100;
    progress.value = progressValue(row);
    progress.className = status === "complete" ? "is-complete" : "";
    progress.setAttribute("aria-label", `${row.title || "Project"} milestone progress`);
    progress.textContent = `${Math.round(progressValue(row))}%`;
    progressLine.append(progress, textElement("span", `${Math.round(progressValue(row))}%`));
    milestones.append(progressLine, textElement("span", `${row.completed_milestones ?? 0} of ${row.milestone_count ?? 0} complete`, "milestone-caption"));
    const statusCell = document.createElement("td");
    const labels = { complete: "Complete", "in-progress": "In progress", "not-started": "Not started" };
    statusCell.append(textElement("span", labels[status], `project-status status-${status}`));
    tr.append(title, clientCell, type, due, milestones, statusCell);
    return tr;
  }

  function renderProjects(revealProjectId = null) {
    const loading = projectLoadState === "loading";
    const failed = projectLoadState === "error";
    const ready = projectLoadState === "ready";
    byId("projects-section").setAttribute("aria-busy", String(loading));
    byId("projects-loading").hidden = !loading;
    byId("projects-error").hidden = !failed;
    byId("retry-projects").disabled = loading;
    projectControls.forEach((id) => { byId(id).disabled = !ready; });
    const search = normalizedText(byId("project-search").value.trim());
    const type = byId("project-type").value;
    const status = byId("project-status").value;
    const sort = byId("project-sort").value;
    const hasFilters = Boolean(search || type || status || sort !== "due-asc");
    byId("clear-project-filters").hidden = !ready || !hasFilters;
    if (!ready) {
      byId("projects-body").replaceChildren();
      byId("projects-table-wrap").hidden = true;
      byId("projects-pagination").hidden = true;
      byId("project-scroll-hint").hidden = true;
      byId("projects-empty").hidden = true;
      byId("project-results-status").textContent = failed ? "Project list unavailable" : "Loading projects…";
      return;
    }
    const filtered = projectRows.filter((row) =>
      (!search || normalizedText(`${row.title ?? ""} ${row.business_name ?? ""}`).includes(search)) &&
      (!type || row.project_type === type) && (!status || projectStatus(row) === status));
    filtered.sort((a, b) => {
      let comparison;
      if (sort === "title") comparison = nameOrder.compare(a.title || "", b.title || "");
      else if (sort === "progress") comparison = progressValue(b) - progressValue(a);
      else comparison = String(a.due_date || "9999-12-31").localeCompare(String(b.due_date || "9999-12-31")) * (sort === "due-desc" ? -1 : 1);
      return comparison || nameOrder.compare(String(a.project_id), String(b.project_id));
    });
    if (revealProjectId !== null) {
      const index = filtered.findIndex((row) => String(row.project_id) === String(revealProjectId));
      if (index >= 0) projectPage = Math.floor(index / PAGE_SIZE) + 1;
    }
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    projectPage = Math.min(Math.max(projectPage, 1), pages);
    const start = (projectPage - 1) * PAGE_SIZE;
    const shown = filtered.slice(start, start + PAGE_SIZE);
    byId("projects-body").replaceChildren(...shown.map(projectTableRow));
    byId("project-results-status").textContent = filtered.length === projectRows.length
      ? `${projectRows.length} ${projectRows.length === 1 ? "project" : "projects"}`
      : `${filtered.length} of ${projectRows.length} projects`;
    const empty = shown.length === 0;
    byId("projects-empty").hidden = !empty;
    byId("projects-empty-title").textContent = projectRows.length === 0 ? "No projects available yet." : "No matching projects.";
    byId("projects-empty-message").textContent = projectRows.length === 0
      ? "Projects will appear here when they’re available to your account."
      : "Try a different search or clear your filters.";
    byId("projects-table-wrap").hidden = empty;
    byId("projects-pagination").hidden = empty;
    byId("project-scroll-hint").hidden = empty;
    byId("projects-page-range").textContent = `Showing ${start + 1}–${start + shown.length} of ${filtered.length}`;
    byId("projects-page-number").textContent = `Page ${projectPage} of ${pages}`;
    byId("projects-previous").disabled = projectPage <= 1;
    byId("projects-next").disabled = projectPage >= pages;
  }

  async function loadProjects(sessionVersion) {
    const request = ++projectLoadVersion;
    projectRows = [];
    projectPage = 1;
    projectLoadState = "loading";
    renderProjects();
    renderDashboard();
    try {
      const rows = [];
      const batchSize = 500;
      for (let start = 0; ; start += batchSize) {
        const { data, error } = await client.schema("media_studio")
          .from("project_performance_report")
          .select("project_id,title,business_name,project_type,due_date,milestone_count,completed_milestones,overdue_milestones,progress_pct,post_count")
          .order("due_date", { ascending: true }).order("project_id", { ascending: true })
          .range(start, start + batchSize - 1);
        if (sessionVersion !== renderVersion || request !== projectLoadVersion) return;
        if (error || !Array.isArray(data)) throw new Error("Project request failed");
        rows.push(...data);
        if (data.length < batchSize) break;
      }
      projectRows = rows;
      projectLoadState = "ready";
      byId("project-count").textContent = String(rows.length);
      byId("project-help").textContent = currentRole === "account_manager"
        ? "You have access to every studio project."
        : "You have access to the projects assigned to you.";
      renderProjects();
      renderDashboard();
    } catch {
      if (sessionVersion !== renderVersion || request !== projectLoadVersion) return;
      projectRows = [];
      projectLoadState = "error";
      byId("project-count").textContent = "—";
      byId("project-help").textContent = "Your projects are temporarily unavailable.";
      renderProjects();
      renderDashboard();
    }
  }

  projectControls.forEach((id) => {
    byId(id).addEventListener(id === "project-search" ? "input" : "change", () => {
      projectPage = 1;
      renderProjects();
    });
  });
  byId("clear-project-filters").addEventListener("click", () => { clearProjectFilters(); renderProjects(); });
  byId("retry-projects").addEventListener("click", () => { if (activeSession) void loadProjects(renderVersion); });
  [["projects-previous", -1], ["projects-next", 1]].forEach(([id, direction]) => {
    byId(id).addEventListener("click", () => {
      projectPage += direction;
      renderProjects();
      byId("projects-heading").scrollIntoView({ block: "start" });
    });
  });

  byId("reload").addEventListener("click", () => window.location.reload());
  byId("toggle-password").addEventListener("click", (event) => {
    const input = byId("password");
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    event.currentTarget.textContent = reveal ? "Hide" : "Show";
    event.currentTarget.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
    event.currentTarget.setAttribute("aria-pressed", String(reveal));
  });

  const config = window.STUDIO_CONFIG;
  if (!window.supabase || !config?.supabaseUrl || !config?.supabasePublishableKey) {
    byId("boot-message").textContent = "Sign-in couldn’t start. Check your connection and reload the page.";
    byId("reload").hidden = false;
    return;
  }

  const client = window.supabase.createClient(
    config.supabaseUrl,
    config.supabasePublishableKey,
    {
      auth: {
        // GitHub Pages repositories share an origin. Keep this app's session
        // separate from other apps using the same Supabase project.
        storageKey: "studio-desk:302finalProj:lypmqhzybbbwikyotlve:auth:v1",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    },
  );

  const projectForm = window.StudioProjectForm({
    client,
    getContext: () => ({ session: activeSession, role: currentRole, version: renderVersion }),
    onCreated: async ({ projectId, title, context }) => {
      if (context.version !== renderVersion || context.session.user.id !== activeSession?.user.id) return;
      clearProjectFilters();
      message(byId("project-created-notice"), `“${title}” was created with six milestones. Updating your workspace…`);
      await loadProjects(context.version);
      if (context.version !== renderVersion || context.session.user.id !== activeSession?.user.id) return;
      if (projectLoadState === "ready") {
        message(byId("project-created-notice"), `“${title}” was created with six milestones.`);
        if (!byId("new-project-dialog").open) {
          renderProjects(projectId);
          const row = Array.from(byId("projects-body").children).find((item) => item.dataset.projectId === String(projectId));
          if (row) {
            row.classList.add("project-just-created");
            row.tabIndex = -1;
            row.focus({ preventScroll: true });
            row.scrollIntoView({ block: "center" });
          }
        }
      } else {
        message(byId("project-created-notice"), `“${title}” was created. Refresh the project list to see it.`);
      }
    },
  });

  function message(element, text = "") {
    element.textContent = text;
    element.hidden = !text;
  }

  function showSignedOut() {
    renderVersion += 1;
    activeSession = null;
    currentRole = null;
    projectForm.reset();
    message(byId("project-created-notice"));
    resetProjects();
    boot.hidden = true;
    workspace.hidden = true;
    loginScreen.hidden = false;
    signOutButton.hidden = true;
    byId("header-description").hidden = false;
    byId("password").value = "";
    byId("password").type = "password";
    byId("toggle-password").textContent = "Show";
    byId("toggle-password").setAttribute("aria-label", "Show password");
    byId("toggle-password").setAttribute("aria-pressed", "false");
    message(workspaceError);
    document.title = "Studio Desk · Sign in";
  }

  async function showSession(session) {
    if (!session) {
      showSignedOut();
      return;
    }
    const version = ++renderVersion;
    activeSession = session;
    currentRole = null;
    projectForm.reset();
    message(byId("project-created-notice"));
    resetProjects();
    boot.hidden = true;
    loginScreen.hidden = true;
    workspace.hidden = false;
    signOutButton.hidden = false;
    byId("header-description").hidden = true;
    byId("password").value = "";
    refreshButton.disabled = true;
    byId("employee-name").textContent = "Your account";
    byId("account-email").textContent = session.user.email || "";
    byId("role-badge").textContent = "Checking access…";
    byId("role-description").textContent = "";
    byId("workspace-title").textContent = "Welcome back.";
    byId("workspace-description").textContent = "Loading your account…";
    byId("project-count").textContent = "—";
    byId("project-help").textContent = "Loading your projects…";
    message(loginError);
    message(workspaceError);
    document.title = "Studio Desk · Your workspace";

    try {
      const { data: profile, error } = await client
        .from("app_user_roles")
        .select("role,employee_id")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (version !== renderVersion) return;
      if (error) throw new Error("We couldn’t load your account access. Please try Refresh.");
      if (!profile || !["account_manager", "production_staff"].includes(profile.role)) {
        byId("role-badge").textContent = "Access pending";
        byId("workspace-description").textContent = "Your account needs workspace access.";
        byId("project-help").textContent = "Projects will appear once your access is assigned.";
        throw new Error("You’re signed in, but workspace access hasn’t been assigned. Contact your account manager.");
      }

      const isManager = profile.role === "account_manager";
      currentRole = profile.role;
      projectForm.updateAccess();
      byId("role-badge").textContent = isManager ? "Account manager" : "Production staff";
      byId("role-description").textContent = isManager
        ? "Your account can manage studio projects and coordinate the team’s work."
        : "Your account can view assigned projects and check off their milestones.";
      byId("workspace-description").textContent = "You’re connected and ready to work.";

      byId("projects-section").hidden = false;
      byId("dashboard-section").hidden = false;
      byId("dashboard-heading").textContent = isManager ? "Studio dashboard" : "Your production dashboard";
      byId("dashboard-scope").textContent = isManager
        ? "Across all projects in your studio."
        : "Across the projects assigned to you.";
      byId("projects-heading").textContent = isManager ? "All projects" : "Your assigned projects";
      byId("projects-description").textContent = isManager
        ? "Keep an eye on dates, milestones, and the work ahead."
        : "The projects you’re part of, with the details you need to keep moving.";

      // The reporting view enforces database RLS for the signed-in user.
      const [employee] = await Promise.all([
        client.schema("media_studio").from("employee")
          .select("name").eq("employee_id", profile.employee_id).maybeSingle(),
        loadProjects(version),
      ]);
      if (version !== renderVersion) return;
      byId("employee-name").textContent = employee.data?.name || "Your studio account";
      if (employee.error) message(workspaceError, "We couldn’t load your employee name. Please try Refresh.");
    } catch (error) {
      if (version === renderVersion) {
        message(workspaceError, error.message || "We couldn’t load your workspace. Please try Refresh.");
      }
    } finally {
      if (version === renderVersion) refreshButton.disabled = false;
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || signInButton.disabled) return;
    message(loginError);
    signInButton.disabled = true;
    signInButton.textContent = "Signing in…";
    byId("login-status").textContent = "Signing in. Please wait.";
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: byId("email").value.trim(),
        password: byId("password").value,
      });
      if (error) {
        const text = error.code === "email_not_confirmed"
          ? "Your email needs to be confirmed before you can sign in."
          : error.code === "invalid_credentials"
            ? "That email and password weren’t recognized. Please try again."
            : "We couldn’t sign you in. Check your connection and try again.";
        message(loginError, text);
        return;
      }
      await showSession(data.session);
    } catch {
      message(loginError, "We couldn’t sign you in. Check your connection and try again.");
    } finally {
      signInButton.disabled = false;
      signInButton.replaceChildren(document.createTextNode("Sign in "));
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      arrow.setAttribute("aria-hidden", "true");
      signInButton.append(arrow);
      byId("login-status").textContent = "";
    }
  });

  signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      showSignedOut();
    } catch {
      message(workspaceError, "We couldn’t sign you out. Check your connection and try again.");
    } finally {
      signOutButton.disabled = false;
    }
  });

  refreshButton.addEventListener("click", () => { void showSession(activeSession); });

  // Run database requests outside the auth callback to avoid auth-lock deadlocks.
  client.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => {
      // A token refresh or tab-focus sign-in event must not discard an open draft.
      if (session?.user.id === activeSession?.user.id && byId("new-project-dialog").open &&
          ["TOKEN_REFRESHED", "SIGNED_IN", "INITIAL_SESSION"].includes(event)) {
        activeSession = session;
        return;
      }
      void showSession(session);
    }, 0);
  });

  client.auth.getSession()
    .then(({ data, error }) => {
      if (error) throw error;
      return showSession(data.session);
    })
    .catch(() => {
      showSignedOut();
      message(loginError, "We couldn’t restore your previous session. Please sign in again.");
    });
})();
