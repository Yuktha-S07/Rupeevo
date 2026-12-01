(function () {
  const $ = (id) => document.getElementById(id);
  const grid = $("goalGrid");
  if (!grid) return;

  const goalModal = $("goalModal");
  const contributionModal = $("contributionModal");
  const detailsModal = $("goalDetailsModal");
  const goalForm = $("goalForm");
  const contributionForm = $("contributionForm");
  const status = $("goalStatus");
  let goals = [];
  let contributions = [];

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));

  function cents(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0"));
    if (!match) return 0n;
    const result = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
    return match[1] ? -result : result;
  }

  function decimalString(value) {
    const negative = value < 0n;
    const absolute = negative ? -value : value;
    return `${negative ? "-" : ""}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
  }

  function money(value) {
    const amount = cents(value);
    const absolute = amount < 0n ? -amount : amount;
    const digits = (absolute / 100n).toString();
    const grouped = digits.length <= 3
      ? digits
      : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${digits.slice(-3)}`;
    return `${amount < 0n ? "-" : ""}₹${grouped}.${(absolute % 100n).toString().padStart(2, "0")}`;
  }

  function percent(saved, target) {
    const targetCents = cents(target);
    if (targetCents <= 0n) return 0;
    return Number((cents(saved) * 100n + targetCents / 2n) / targetCents);
  }

  function dateText(value) {
    if (!value) return "No deadline set";
    const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value)
      : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function showToast(message) {
    const toast = $("goalToast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
  }

  function render() {
    grid.innerHTML = goals.map((goal) => {
      const progress = percent(goal.saved_amount, goal.target_amount);
      const completed = goal.status === "completed";
      const remaining = cents(goal.target_amount) - cents(goal.saved_amount);
      const safeColor = /^[a-z0-9-]+$/i.test(goal.color || "") ? goal.color : "emerald";
      return `
        <article class="goal-card" data-goal-id="${escapeHtml(goal.id)}">
          <div class="goal-top">
            <span class="tx-icon ${escapeHtml(safeColor)}">${escapeHtml((goal.icon || goal.name || "?").slice(0, 1).toUpperCase())}</span>
            <div class="goal-ring" style="--pct:${Math.min(progress, 100)}"><span>${progress}%</span></div>
          </div>
          <h3>${escapeHtml(goal.name)}</h3>
          <p class="goal-amount">${money(goal.saved_amount)}</p>
          <p class="small muted">of ${money(goal.target_amount)} target</p>
          <div style="margin:16px 0 6px"><div class="progress" role="progressbar" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span class="progress-fill progress-${escapeHtml(safeColor)}" style="width:${Math.min(progress, 100)}%"></span></div></div>
          <div class="budget-meta"><span>${money(decimalString(remaining > 0n ? remaining : 0n))} to go</span><span>${progress}% complete</span></div>
          <p class="goal-deadline">Target ${dateText(goal.deadline)}</p>
          <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">
            ${completed ? "" : '<button class="btn btn-sm" type="button" data-goal-action="contribute" style="flex:1">Add money</button>'}
            <button class="btn btn-outline btn-sm" type="button" data-goal-action="details">Details</button>
            <button class="btn btn-ghost btn-sm" type="button" data-goal-action="edit">Edit</button>
            <button class="btn btn-ghost btn-sm" type="button" data-goal-action="delete">Delete</button>
          </div>
        </article>`;
    }).join("") || '<div class="empty-state" style="grid-column:1/-1"><strong>No savings goals yet</strong><p class="muted">Create a goal to start tracking your savings.</p></div>';

    const savedTotal = goals.reduce((sum, goal) => sum + cents(goal.saved_amount), 0n);
    const targetTotal = goals.reduce((sum, goal) => sum + cents(goal.target_amount), 0n);
    $("totalSaved").textContent = money(decimalString(savedTotal));
    $("totalTarget").textContent = money(decimalString(targetTotal));
    $("completedGoals").textContent = String(goals.filter((goal) => goal.status === "completed").length);

    $("recentContributions").innerHTML = contributions.length
      ? contributions.map((item) => `
        <tr><td><strong>${escapeHtml(item.goal_name)}</strong></td>
        <td class="muted">${dateText(item.contribution_date)}</td>
        <td class="muted">${escapeHtml(item.notes || "Contribution")}</td>
        <td class="align-right amount amount-income">+ ${money(item.amount)}</td></tr>`).join("")
      : '<tr><td colspan="4" class="muted">No contributions yet.</td></tr>';
  }

  async function load() {
    const data = await window.RupeevoApi.get("/api/goals");
    goals = data.goals || [];
    contributions = data.contributions || [];
    render();
  }

  function openGoal(goal = null) {
    goalForm.reset();
    $("goalId").value = goal ? goal.id : "";
    $("goalName").value = goal ? goal.name : "";
    $("goalTarget").value = goal ? goal.target_amount : "";
    $("goalDeadline").value = goal && goal.deadline ? String(goal.deadline).slice(0, 10) : "";
    $("goalIcon").value = goal ? goal.icon || "" : "";
    $("goalColor").value = goal ? goal.color || "" : "";
    $("goalModalTitle").textContent = goal ? "Edit savings goal" : "Create goal";
    $("saveGoal").textContent = goal ? "Save changes" : "Save goal";
    goalModal.hidden = false;
  }

  function closeModal(modal) {
    modal.hidden = true;
  }

  $("openGoal").addEventListener("click", () => openGoal());
  document.querySelectorAll("[data-close-goal]").forEach((button) => {
    button.addEventListener("click", () => button.closest(".modal").setAttribute("hidden", ""));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      [goalModal, contributionModal, detailsModal].forEach((modal) => {
        if (!modal.hidden) closeModal(modal);
      });
    }
  });

  goalForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = $("goalId").value;
    const payload = {
      name: $("goalName").value.trim(),
      target_amount: $("goalTarget").value,
      deadline: $("goalDeadline").value || null,
      icon: $("goalIcon").value.trim() || null,
      color: $("goalColor").value.trim() || null,
    };
    try {
      if (id) await window.RupeevoApi.put(`/api/goals/${id}`, payload);
      else await window.RupeevoApi.post("/api/goals", payload);
      await load();
      closeModal(goalModal);
      setStatus("");
      showToast(id ? "Savings goal updated" : "Savings goal created");
    } catch (_error) {
      setStatus("The goal could not be saved. Check its name and target amount.", true);
    }
  });

  function openContribution(goal) {
    $("contributionGoalId").value = goal.id;
    $("contributionGoalName").textContent = `${goal.name} · ${money(goal.saved_amount)} saved`;
    $("contributionDate").value = new Date().toISOString().slice(0, 10);
    $("contributionAmount").value = "";
    $("contributionNotes").value = "";
    contributionModal.hidden = false;
    $("contributionAmount").focus();
  }

  contributionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const goalId = $("contributionGoalId").value;
    try {
      await window.RupeevoApi.post(`/api/goals/${goalId}/contributions`, {
        amount: $("contributionAmount").value,
        contribution_date: $("contributionDate").value,
        notes: $("contributionNotes").value.trim() || null,
      });
      await load();
      closeModal(contributionModal);
      setStatus("");
      showToast("Contribution added");
    } catch (_error) {
      setStatus("The contribution could not be saved. Check the amount and try again.", true);
    }
  });

  function openDetails(goal) {
    $("goalDetailsTitle").textContent = goal.name;
    const items = contributions.filter((item) => String(item.goal_id) === String(goal.id));
    $("goalDetailsBody").innerHTML = `
      <p><strong>Saved:</strong> ${money(goal.saved_amount)} of ${money(goal.target_amount)}</p>
      <p><strong>Deadline:</strong> ${dateText(goal.deadline)}</p>
      <h3 style="margin-top:16px">Contributions</h3>
      ${items.length ? items.map((item) => `<p>${dateText(item.contribution_date)} · ${money(item.amount)}${item.notes ? ` · ${escapeHtml(item.notes)}` : ""}</p>`).join("") : '<p class="muted">No contributions yet.</p>'}`;
    detailsModal.hidden = false;
  }

  grid.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-goal-action]");
    if (!action) return;
    const card = action.closest("[data-goal-id]");
    const goal = goals.find((item) => String(item.id) === card.dataset.goalId);
    if (!goal) return;
    if (action.dataset.goalAction === "edit") openGoal(goal);
    if (action.dataset.goalAction === "contribute") openContribution(goal);
    if (action.dataset.goalAction === "details") openDetails(goal);
    if (action.dataset.goalAction === "delete" && window.confirm(`Delete the ${goal.name} goal and its contributions?`)) {
      try {
        await window.RupeevoApi.del(`/api/goals/${goal.id}`);
        await load();
        setStatus("");
        showToast("Savings goal deleted");
      } catch (_error) {
        setStatus("The goal could not be deleted. Please try again.", true);
      }
    }
  });

  load().catch(() => setStatus("Savings goals could not be loaded. Please try again later.", true));
})();
