(() => {
  "use strict";
  window.StudioProjectForm = ({ client, getContext, onCreated }) => {
    const el = (id) => document.getElementById(id);
    const dialog = el("new-project-dialog");
    const form = el("create-project-form");
    const clientSelect = el("create-project-client");
    const existingClientPicker = el("existing-client-picker");
    const newClientFields = el("new-client-fields");
    let clients = [];
    let employees = [];
    let clientsReady = false;
    let clientsLoading = false;
    let employeesReady = false;
    let employeesLoading = false;
    let newClientMode = false;
    let clientVersion = 0;
    let employeeVersion = 0;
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
      newClientFields.disabled = saving || !newClientMode;
      clientSelect.disabled = saving || clientsLoading || !clientsReady || newClientMode;
      el("reload-project-clients").disabled = saving || clientsLoading;
      el("reload-project-employees").disabled = saving || employeesLoading;
      el("add-project-assignment").disabled = saving || !employeesReady;
      el("save-project").disabled = saving || clientsLoading || !clientsReady;
      el("save-project").textContent = saving ? "Creating project…" : "Create project";
      el("cancel-project").disabled = saving;
      el("close-project-dialog").disabled = saving;
      el("add-new-client").disabled = saving || clientsLoading;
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

    function renderClientOptions() {
      const first = document.createElement("option");
      first.value = "";
      first.textContent = clientsLoading ? "Loading clients…" : "Choose an existing client";
      const options = [...clients]
        .sort((a, b) => a.business_name.localeCompare(b.business_name, undefined, { sensitivity: "base" }))
        .map((item) => {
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
        say("project-client-status", clients.length ? "" : "No existing clients yet. Add one above to continue.");
      } catch {
        if (version !== clientVersion || !sameContext(context) || !dialog.open) return;
        clientsLoading = false;
        renderClientOptions();
        say("project-client-status", "Clients couldn’t load. Use Reload list to try again.");
      } finally {
        if (version === clientVersion && sameContext(context)) updateControls();
      }
    }

    async function loadEmployees() {
      const context = getContext();
      if (context.role !== "account_manager" || !context.session || !dialog.open) return;
      const version = ++employeeVersion;
      employeesLoading = true;
      employeesReady = false;
      employees = [];
      el("project-assignment-list").replaceChildren();
      say("project-employee-status", "Loading employees and their roles…");
      updateControls();
      try {
        const [employeeResult, roleResult] = await Promise.all([
          client.schema("media_studio").from("employee")
            .select("employee_id,name").order("name").order("employee_id"),
          client.schema("media_studio").from("employee_role")
            .select("employee_id,role_name").order("role_name"),
        ]);
        if (version !== employeeVersion || !sameContext(context) || !dialog.open) return;
        if (employeeResult.error || roleResult.error || !Array.isArray(employeeResult.data) || !Array.isArray(roleResult.data)) {
          throw new Error("Employee request failed");
        }
        const rolesByEmployee = new Map();
        roleResult.data.forEach((row) => {
          if (!rolesByEmployee.has(String(row.employee_id))) rolesByEmployee.set(String(row.employee_id), []);
          rolesByEmployee.get(String(row.employee_id)).push(row.role_name);
        });
        employees = employeeResult.data.map((row) => ({
          ...row,
          roles: rolesByEmployee.get(String(row.employee_id)) || [],
        })).filter((row) => row.roles.length);
        employeesReady = true;
        employeesLoading = false;
        say("project-employee-status", employees.length ? "" : "No employees with project roles are available yet.");
      } catch {
        if (version !== employeeVersion || !sameContext(context) || !dialog.open) return;
        employeesLoading = false;
        say("project-employee-status", "Employees couldn’t load. Use Reload list to try again.");
      } finally {
        if (version === employeeVersion && sameContext(context)) updateControls();
      }
    }

    function updateAssignmentRoles(assignment) {
      const employee = employees.find((item) => String(item.employee_id) === assignment.employeeSelect.value);
      const first = document.createElement("option");
      first.value = "";
      first.textContent = employee ? "Choose a role" : "Choose an employee first";
      const roles = (employee?.roles || []).map((role) => {
        const option = document.createElement("option");
        option.value = role;
        option.textContent = role;
        return option;
      });
      assignment.roleSelect.replaceChildren(first, ...roles);
      assignment.employeeSelect.setCustomValidity("");
      assignment.roleSelect.setCustomValidity("");
      assignment.roleSelect.disabled = saving || !employee;
    }

    function addAssignmentRow() {
      const row = document.createElement("div");
      row.className = "assignment-row";
      const employeeSelect = document.createElement("select");
      employeeSelect.setAttribute("aria-label", "Employee");
      employeeSelect.required = false;
      const emptyEmployee = document.createElement("option");
      emptyEmployee.value = "";
      emptyEmployee.textContent = "Choose an employee";
      employeeSelect.append(emptyEmployee);
      employees.forEach((employee) => {
        const option = document.createElement("option");
        option.value = String(employee.employee_id);
        option.textContent = employee.name;
        employeeSelect.append(option);
      });
      const roleSelect = document.createElement("select");
      roleSelect.setAttribute("aria-label", "Project role");
      roleSelect.required = false;
      roleSelect.disabled = true;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-button remove-assignment";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove employee assignment");
      const assignment = { row, employeeSelect, roleSelect };
      employeeSelect.addEventListener("change", () => updateAssignmentRoles(assignment));
      remove.addEventListener("click", () => row.remove());
      row.append(employeeSelect, roleSelect, remove);
      el("project-assignment-list").append(row);
      updateAssignmentRoles(assignment);
    }

    function toggleNewClient() {
      if (saving) return;
      newClientMode = !newClientMode;
      newClientFields.hidden = !newClientMode;
      existingClientPicker.hidden = newClientMode;
      el("add-new-client").textContent = newClientMode ? "Use an existing client" : "＋ Add a new client";
      if (newClientMode) {
        clientSelect.value = "";
        el("create-client-name").focus();
        say("project-client-status");
      } else {
        el("create-client-name").value = "";
        el("create-client-contact").value = "";
        el("create-client-email").value = "";
        el("create-client-phone").value = "";
      }
      updateControls();
    }

    function closeDialog() {
      if (saving) return;
      saveVersion += 1;
      clientVersion += 1;
      employeeVersion += 1;
      clientsLoading = false;
      employeesLoading = false;
      clientsReady = false;
      employeesReady = false;
      requestId = null;
      newClientMode = false;
      if (dialog.open) dialog.close();
      form.reset();
      form.querySelectorAll("input, select, textarea").forEach((input) => input.setCustomValidity(""));
      el("project-assignment-list").replaceChildren();
      existingClientPicker.hidden = false;
      newClientFields.hidden = true;
      el("add-new-client").textContent = "＋ Add a new client";
      say("create-project-error");
      say("create-project-status");
      say("project-employee-status");
      say("project-client-status");
      updateType();
      updateDates();
      updateControls();
    }

    function openDialog() {
      const context = getContext();
      if (!context.session || context.role !== "account_manager" || dialog.open) return;
      form.reset();
      form.querySelectorAll("input, select, textarea").forEach((input) => input.setCustomValidity(""));
      el("project-assignment-list").replaceChildren();
      newClientMode = false;
      existingClientPicker.hidden = false;
      newClientFields.hidden = true;
      el("add-new-client").textContent = "＋ Add a new client";
      requestId = crypto.randomUUID();
      const start = new Date();
      const due = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      el("create-project-start").value = dateString(start);
      el("create-project-due").value = dateString(due);
      say("create-project-error");
      say("create-project-status");
      say("project-created-notice");
      say("project-client-status");
      say("project-employee-status");
      updateType();
      updateDates();
      updateControls();
      dialog.showModal();
      el("create-project-title").focus();
      if (!clientsReady) void loadClients();
      else say("project-client-status", clients.length ? "" : "No existing clients yet. Add one above to continue.");
      if (!employeesReady) void loadEmployees();
    }

    function saveError(error) {
      if (error?.code === "42501") return "Only account managers can create projects. Refresh your workspace to check your access.";
      if (error?.code === "22023") return error.message;
      if (["22007", "22008", "22P02"].includes(error?.code)) return "Check the project details and employee assignments, then try again.";
      if (error?.code === "23503") return "A selected client or employee role is no longer available. Reload the list and try again.";
      if (error?.code === "23505") return "This employee and role are already assigned to this project.";
      if (["PGRST202", "42883"].includes(error?.code)) return "Project creation isn’t ready yet. Please try again after the latest database setup is complete.";
      return "We couldn’t confirm the save. Try again with the same details; a retry won’t create a duplicate project.";
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const context = getContext();
      if (saving || !clientsReady || !sameContext(context) || !requestId) return;

      const title = el("create-project-title");
      title.setCustomValidity(title.value.trim() ? "" : "Enter a project name.");
      const intendedUse = el("create-photo-use");
      intendedUse.setCustomValidity(selectedType() === "Photo" && !intendedUse.value.trim() ? "Enter an intended use." : "");
      const clientName = el("create-client-name");
      const clientContact = el("create-client-contact");
      const clientEmail = el("create-client-email");
      if (newClientMode) {
        clientName.setCustomValidity(clientName.value.trim() ? "" : "Enter the business name.");
        clientContact.setCustomValidity(clientContact.value.trim() ? "" : "Enter a contact name.");
        clientEmail.setCustomValidity(clientEmail.value.trim() ? "" : "Enter a contact email.");
      }
      const assignments = [];
      let invalidAssignment = false;
      el("project-assignment-list").querySelectorAll(".assignment-row").forEach((row) => {
        const [employeeSelect, roleSelect] = row.querySelectorAll("select");
        if (!employeeSelect.value && !roleSelect.value) return;
        if (!employeeSelect.value || !roleSelect.value) {
          employeeSelect.setCustomValidity(employeeSelect.value ? "" : "Choose an employee.");
          roleSelect.setCustomValidity(roleSelect.value ? "" : "Choose a role.");
          invalidAssignment = true;
        } else {
          employeeSelect.setCustomValidity("");
          roleSelect.setCustomValidity("");
          assignments.push({
            employee_id: Number(employeeSelect.value),
            role_on_project: roleSelect.value,
          });
        }
      });
      if (invalidAssignment || !form.reportValidity()) return;
      const duplicate = assignments.some((item, index) => assignments.some((other, otherIndex) =>
        otherIndex !== index && other.employee_id === item.employee_id && other.role_on_project === item.role_on_project));
      if (duplicate) {
        say("create-project-error", "Remove duplicate employee and role assignments before saving.");
        el("create-project-error").focus();
        return;
      }

      const name = title.value.trim();
      const payload = {
        p_request_id: requestId,
        p_client_id: newClientMode ? null : Number(clientSelect.value),
        p_new_client_business_name: newClientMode ? clientName.value.trim() : null,
        p_new_client_contact_name: newClientMode ? clientContact.value.trim() : null,
        p_new_client_contact_email: newClientMode ? clientEmail.value.trim() : null,
        p_new_client_contact_phone: newClientMode ? (el("create-client-phone").value.trim() || null) : null,
        p_title: name,
        p_description: el("create-project-description").value.trim() || null,
        p_start_date: el("create-project-start").value,
        p_due_date: el("create-project-due").value,
        p_project_type: selectedType(),
        p_assignments: assignments,
      };
      if (payload.p_project_type === "Video") {
        payload.p_video_duration_seconds = el("create-video-duration").valueAsNumber;
        payload.p_video_orientation = el("create-video-orientation").value;
        payload.p_photo_count = null;
        payload.p_photo_intended_use = null;
      } else {
        payload.p_video_duration_seconds = null;
        payload.p_video_orientation = null;
        payload.p_photo_count = el("create-photo-count").valueAsNumber;
        payload.p_photo_intended_use = intendedUse.value.trim();
      }
      const version = ++saveVersion;
      saving = true;
      say("create-project-error");
      say("create-project-status", "Saving your project and team…");
      updateControls();
      let projectId;
      try {
        const { data, error } = await client.rpc("create_studio_project_with_team", payload);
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
    el("add-new-client").addEventListener("click", toggleNewClient);
    el("close-project-dialog").addEventListener("click", closeDialog);
    el("cancel-project").addEventListener("click", closeDialog);
    el("reload-project-clients").addEventListener("click", () => { void loadClients(); });
    el("reload-project-employees").addEventListener("click", () => { void loadEmployees(); });
    el("add-project-assignment").addEventListener("click", addAssignmentRow);
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeDialog(); });
    form.querySelectorAll('input[name="create_project_type"]').forEach((input) => input.addEventListener("change", updateType));
    ["create-project-start", "create-project-due"].forEach((id) => el(id).addEventListener("input", updateDates));
    ["create-project-title", "create-photo-use", "create-client-name", "create-client-contact", "create-client-email"].forEach((id) =>
      el(id).addEventListener("input", () => el(id).setCustomValidity("")));

    return {
      updateAccess() { el("new-project").hidden = getContext().role !== "account_manager"; },
      reset() {
        saving = false;
        closeDialog();
        clients = [];
        employees = [];
        clientsReady = false;
        employeesReady = false;
        renderClientOptions();
        say("project-client-status");
        say("project-employee-status");
        el("new-project").hidden = true;
        updateControls();
      },
    };
  };
})();
