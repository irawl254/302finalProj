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

  function message(element, text = "") {
    element.textContent = text;
    element.hidden = !text;
  }

  function showSignedOut() {
    renderVersion += 1;
    activeSession = null;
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
      byId("role-badge").textContent = isManager ? "Account manager" : "Production staff";
      byId("role-description").textContent = isManager
        ? "Your account can manage studio projects and coordinate the team’s work."
        : "Your account can view assigned projects and check off their milestones.";
      byId("workspace-description").textContent = "You’re connected and ready to work.";

      // User-specific data is authorized by Supabase RLS, not these UI labels.
      const [employee, projects] = await Promise.all([
        client.schema("media_studio").from("employee")
          .select("name").eq("employee_id", profile.employee_id).maybeSingle(),
        client.schema("media_studio").from("project")
          .select("project_id", { count: "exact", head: true }),
      ]);
      if (version !== renderVersion) return;
      byId("employee-name").textContent = employee.data?.name || "Your studio account";
      if (projects.error || projects.count === null) {
        byId("project-help").textContent = "Your project count is temporarily unavailable.";
        throw new Error("We couldn’t load your projects. Please try Refresh.");
      }
      byId("project-count").textContent = String(projects.count);
      byId("project-help").textContent = isManager
        ? "You have access to every studio project."
        : "You have access to the projects assigned to you.";
      if (employee.error) message(workspaceError, "Your projects are available, but we couldn’t load your employee name. Please try Refresh.");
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
  client.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => { void showSession(session); }, 0);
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
