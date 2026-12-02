(() => {
  "use strict";
  window.StudioProjectForm = ({ client, getContext, onCreated }) => {
    const el = (id) => document.getElementById(id);
    const dialog = el("new-project-dialog");
    const form = el("create-project-form");
    const clientSelect = el("create-project-client");
    let clients = [];
    let clientsReady = false;
    let clientsLoading = false;
    let clientVersion = 0;
    let saveVersion = 0;
    let saving = false;
    let requestId = null;

    const say = (id, text = "") => {
      el(id).textContent = text;
      el(id).hidden = !text;
    };
    const sameContext = (context) => {
      const current = getContext();
      return current.version === context.version && current.role === "account_manager" &&
        current.session?.user.id === context.session?.user.id;
    };
    const dateString = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const selectedType = () => form.querySelector('input[name="create_project_type"]:checked').value;

    function updateControls() {
      el("create-project-fields").disabled = saving;
      el("save-project").disabled = saving || clientsLoading || !clientsReady || !clients.length;
      el("save-project").textContent = saving ? "Creating project…" : "Create project";
      el("cancel-project").disabled = saving;
      el("close-project-dialog").disabled = saving;
      el("reload-project-clients").disabled = saving || clientsLoading;
      clientSelect.disabled = clientsLoading || !clientsReady || !clients.length;
      form.setAttribute("aria-busy", String(saving));
    }

    function updateType() {
      const video = selectedType() === "Video";
      el("create-video-fields").hidden = !video;
      el("create-video-fields").disabled = !video;
      el("create-photo-fields").hidden = video;
      el("create-photo-fields").disabled = video;
    }

    function updateDates() {
      const start = el("create-project-start").value;
      const due = el("create-project-due");
      due.min = start;
      due.setCustomValidity(start && due.value && due.value < start ? "The due date must be on or after the start date." : "");
    }

    function closeDialog() {
      if (saving) return;
      saveVersion += 1;
      clientVersion += 1;
      clientsLoading = false;
      requestId = null;
      if (dialog.open) dialog.close();
      form.reset();
      form.querySelectorAll("input, select, textarea").forEach((input) => input.setCustomValidity(""));
      say("create-project-error");
      say("create-project-status");
      updateType();
      updateDates();
      updateControls();
    }

    function renderClientOptions() {
      const first = document.createElement("option");
      first.value = "";
      first.textContent = clientsLoading ? "Loading clients…" : "Choose a client";
      const options = clients.map((item) => {
        const option = document.createElement("option");
        option.value = String(item.client_id);
        option.textContent = item.business_name;
        return option;
      });
      clientSelect.replaceChildren(first, ...options);
    }

    async function loadClients() {
      const context = getContext();
      if (context.role !== "account_manager" || !context.session || !dialog.open) return;
      const version = ++clientVersion;
      const previous = clientSelect.value;
      clientsLoading = true;
      clientsReady = false;
      clients = [];
      renderClientOptions();
      say("project-client-status", "Loading your clients…");
      updateControls();
      try {
        const rows = [];
        for (let start = 0; ; start += 500) {
          const { data, error } = await client.schema("media_studio").from("client")
            .select("client_id,business_name").order("business_name").order("client_id").range(start, start + 499);
          if (version !== clientVersion || !sameContext(context) || !dialog.open) return;
          if (error || !Array.isArray(data)) throw new Error("Client request failed");
          rows.push(...data);
          if (data.length < 500) break;
        }
        clients = rows;
        clientsReady = true;
        clientsLoading = false;
        renderClientOptions();
        if (clients.some((item) => String(item.client_id) === previous)) clientSelect.value = previous;
        say("project-client-status", clients.length ? "" : "There are no clients available yet. Add a client before creating a project.");
      } catch {
        if (version !== clientVersion || !sameContext(context) || !dialog.open) return;
        clientsLoading = false;
        renderClientOptions();
        say("project-client-status", "Clients couldn’t load. Use Reload list to try again.");
      } finally {
        if (version === clientVersion && sameContext(context)) updateControls();
      }
    }

    function openDialog() {
      const context = getContext();
      if (!context.session || context.role !== "account_manager" || dialog.open) return;
      form.reset();
      form.querySelectorAll("input, select, textarea").forEach((input) => input.setCustomValidity(""));
      requestId = crypto.randomUUID();
      const start = new Date();
      const due = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      el("create-project-start").value = dateString(start);
      el("create-project-due").value = dateString(due);
      say("create-project-error");
      say("create-project-status");
      say("project-created-notice");
      updateType();
      updateDates();
      updateControls();
      dialog.showModal();
      el("create-project-title").focus();
      if (!clientsReady) void loadClients();
      else say("project-client-status", clients.length ? "" : "There are no clients available yet. Add a client before creating a project.");
    }

    function saveError(error) {
      if (error?.code === "42501") return "Only account managers can create projects. Refresh your workspace to check your access.";
      if (error?.code === "22023") return error.message;
      if (["22007", "22008"].includes(error?.code)) return "Check the project dates and try again.";
      if (error?.code === "23503") return "That client is no longer available. Reload the client list and select another client.";
      if (["PGRST202", "42883"].includes(error?.code)) return "Project creation isn’t ready yet. Please try again after setup is complete.";
      return "We couldn’t confirm the save. Try again with the same details; a retry won’t create a second project.";
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const context = getContext();
      if (saving || !clientsReady || !sameContext(context) || !requestId) return;
      const title = el("create-project-title");
      title.setCustomValidity(title.value.trim() ? "" : "Enter a project name.");
      const intendedUse = el("create-photo-use");
      intendedUse.setCustomValidity(selectedType() === "Photo" && !intendedUse.value.trim() ? "Enter an intended use." : "");
      updateDates();
      if (!form.reportValidity()) return;
      const name = title.value.trim();
      const payload = {
        p_request_id: requestId,
        p_client_id: clientSelect.value,
        p_title: name,
        p_description: el("create-project-description").value.trim() || null,
        p_start_date: el("create-project-start").value,
        p_due_date: el("create-project-due").value,
        p_project_type: selectedType(),
      };
      if (payload.p_project_type === "Video") {
        payload.p_video_duration_seconds = el("create-video-duration").valueAsNumber;
        payload.p_video_orientation = el("create-video-orientation").value;
      } else {
        payload.p_photo_count = el("create-photo-count").valueAsNumber;
        payload.p_photo_intended_use = intendedUse.value.trim();
      }
      const version = ++saveVersion;
      saving = true;
      say("create-project-error");
      say("create-project-status", "Saving your project…");
      updateControls();
      let projectId;
      try {
        const { data, error } = await client.rpc("create_studio_project", payload);
        if (version !== saveVersion || !sameContext(context)) return;
        if (error) throw error;
        if (!/^[1-9]\d*$/.test(String(data))) throw new Error("Save result missing");
        projectId = String(data);
      } catch (error) {
        if (version === saveVersion && sameContext(context)) {
          say("create-project-error", saveError(error));
          el("create-project-error").focus();
        }
        return;
      } finally {
        if (version === saveVersion && sameContext(context)) {
          saving = false;
          say("create-project-status");
          updateControls();
        }
      }
      if (version !== saveVersion || !sameContext(context)) return;
      closeDialog();
      await onCreated({ projectId, title: name, context });
    });

    el("new-project").addEventListener("click", openDialog);
    el("close-project-dialog").addEventListener("click", closeDialog);
    el("cancel-project").addEventListener("click", closeDialog);
    el("reload-project-clients").addEventListener("click", () => { void loadClients(); });
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeDialog(); });
    form.querySelectorAll('input[name="create_project_type"]').forEach((input) => input.addEventListener("change", updateType));
    ["create-project-start", "create-project-due"].forEach((id) => el(id).addEventListener("input", updateDates));
    ["create-project-title", "create-photo-use"].forEach((id) => el(id).addEventListener("input", () => el(id).setCustomValidity("")));

    return {
      updateAccess() { el("new-project").hidden = getContext().role !== "account_manager"; },
      reset() {
        saving = false;
        closeDialog();
        clients = [];
        clientsReady = false;
        renderClientOptions();
        say("project-client-status");
        el("new-project").hidden = true;
        updateControls();
      },
    };
  };
})();
