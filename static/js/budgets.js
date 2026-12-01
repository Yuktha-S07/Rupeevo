(function () {
  const $ = (id) => document.getElementById(id);
  const rows = $("budgetRows");
  if (!rows) return;

  const form = $("budgetForm");
  const modal = $("budgetModal");
  const status = $("budgetStatus");
  let budgets = [];
  let currentPeriod = $("budgetPeriod").value;

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));

  function cents(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0"));
    if (!match) return 0n;
    const valueCents = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
    return match[1] ? -valueCents : valueCents;
  }

  function formatMoney(value) {
    const amount = cents(value);
    const whole = (amount < 0n ? -amount : amount) / 100n;
    const digits = whole.toString();
    const grouped = digits.length <= 3
      ? digits
      : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${digits.slice(-3)}`;
    const decimal = (amount < 0n ? -amount : amount) % 100n;
    return `${amount < 0n ? "-" : ""}₹${grouped}.${decimal.toString().padStart(2, "0")}`;
  }

  function decimalString(value) {
    const negative = value < 0n;
    const absolute = negative ? -value : value;
    return `${negative ? "-" : ""}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
  }

  function percentage(spent, limit) {
    const limitCents = cents(limit);
    return limitCents > 0n
      ? Number((cents(spent) * 100n + limitCents / 2n) / limitCents)
      : 0;
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function showToast(message) {
    const toast = $("budgetToast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
  }

  function render() {
    rows.innerHTML = budgets.length ? budgets.map((budget) => {
      const percent = percentage(budget.spent, budget.monthly_limit);
      const remaining = cents(budget.monthly_limit) - cents(budget.spent);
      return `
        <div class="budget-row" data-budget-id="${escapeHtml(budget.id)}">
          <div class="budget-head">
            <span class="tx-icon emerald">${escapeHtml((budget.category || "?").slice(0, 1).toUpperCase())}</span>
            <strong>${escapeHtml(budget.category)}</strong>
            <span class="amount">${formatMoney(budget.spent)} <span class="muted">/ ${formatMoney(budget.monthly_limit)}</span></span>
          </div>
          <div class="progress" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
            <span class="progress-fill progress-emerald" style="width:${Math.min(percent, 100)}%"></span>
          </div>
          <div class="budget-meta">
            <span>${percent}% used · ${formatMoney(decimalString(remaining))} ${remaining < 0n ? "over" : "left"}</span>
            <span><button class="text-link" type="button" data-budget-edit="${escapeHtml(budget.id)}">Edit</button>
            <button class="text-link" type="button" data-budget-delete="${escapeHtml(budget.id)}">Delete</button></span>
          </div>
        </div>`;
    }).join("") : '<p class="empty-state">No budgets for this month yet. Set a limit to start tracking.</p>';

    const totalLimit = budgets.reduce((sum, item) => sum + cents(item.monthly_limit), 0n);
    const totalSpent = budgets.reduce((sum, item) => sum + cents(item.spent), 0n);
    const remaining = totalLimit - totalSpent;
    const used = totalLimit > 0n
      ? Number((totalSpent * 100n + totalLimit / 2n) / totalLimit)
      : 0;
    const withinLimit = budgets.filter((item) => cents(item.spent) <= cents(item.monthly_limit)).length;

    $("totalBudget").textContent = formatMoney(decimalString(totalLimit));
    $("totalSpent").textContent = formatMoney(decimalString(totalSpent));
    $("totalRemaining").textContent = formatMoney(decimalString(remaining));
    $("budgetCount").textContent = `Across ${budgets.length} categories`;
    $("budgetUsage").textContent = `${used}% of your plan used`;
    $("withinLimit").textContent = `${withinLimit} of ${budgets.length} within limit`;
    $("trackedCategories").textContent = String(budgets.length);
    $("budgetHealthBadge").textContent = budgets.length && withinLimit === budgets.length ? "Good" : budgets.length ? "Review" : "—";
    $("budgetHealthBadge").className = `badge ${budgets.length && withinLimit === budgets.length ? "badge-emerald" : "badge-neutral"}`;
    $("budgetPeriodLabel").textContent = currentPeriod;
  }

  async function load(period = currentPeriod) {
    currentPeriod = period;
    const result = await window.RupeevoApi.get(`/api/budgets?period=${encodeURIComponent(period)}`);
    budgets = result.budgets || [];
    render();
  }

  function openModal(budget = null) {
    form.reset();
    $("budgetId").value = budget ? budget.id : "";
    $("budgetCategory").value = budget ? budget.category : "";
    $("budgetPeriod").value = budget ? budget.period : currentPeriod;
    $("budgetLimit").value = budget ? budget.monthly_limit : "";
    $("budgetModalTitle").textContent = budget ? "Edit budget" : "Set a budget";
    $("saveBudget").textContent = budget ? "Save changes" : "Save budget";
    modal.hidden = false;
    $("budgetCategory").focus();
  }

  function closeModal() {
    modal.hidden = true;
  }

  $("openBudgetModal").addEventListener("click", () => openModal());
  document.querySelectorAll("[data-close-budget]").forEach((button) => {
    button.addEventListener("click", closeModal);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) closeModal();
  });

  rows.addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-budget-edit]");
    if (edit) {
      const budget = budgets.find((item) => String(item.id) === edit.dataset.budgetEdit);
      if (budget) openModal(budget);
      return;
    }
    const remove = event.target.closest("[data-budget-delete]");
    if (remove) {
      const budget = budgets.find((item) => String(item.id) === remove.dataset.budgetDelete);
      if (!budget || !window.confirm(`Delete the ${budget.category} budget?`)) return;
      try {
        await window.RupeevoApi.del(`/api/budgets/${budget.id}`);
        await load();
        showToast("Budget deleted");
      } catch (_error) {
        setStatus("The budget could not be deleted. Please try again.", true);
      }
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = $("budgetId").value;
    const payload = {
      category: $("budgetCategory").value.trim(),
      period: $("budgetPeriod").value,
      monthly_limit: $("budgetLimit").value,
    };
    try {
      if (id) await window.RupeevoApi.put(`/api/budgets/${id}`, payload);
      else await window.RupeevoApi.post("/api/budgets", payload);
      await load(payload.period);
      closeModal();
      setStatus("");
      showToast(id ? "Budget updated" : "Budget created");
    } catch (_error) {
      setStatus("The budget could not be saved. Check the category and amount, then try again.", true);
    }
  });

  load().catch(() => setStatus("Budgets could not be loaded. Please try again later.", true));
})();
