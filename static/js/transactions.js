// Transactions management backed by the authenticated TiDB API.
(function () {
  const $ = (id) => document.getElementById(id);
  const rowsEl = $("transactionRows");
  if (!rowsEl) return;

  const storageStatus = $("storageStatus");
  const form = $("transactionForm");
  const modal = $("transactionModal");
  const viewModal = $("viewModal");
  const deleteModal = $("deleteModal");
  const PAGE_SIZE = 500;

  let transactions = [];
  let accounts = [];
  let accountById = new Map();
  let options = {};
  let activeTab = "all";
  let editingId = null;
  let deletingId = null;
  let lastFocused = null;
  let searchTimer = null;
  let requestVersion = 0;

  function setStatus(message) {
    if (storageStatus) storageStatus.textContent = message;
  }

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[char]));

  function moneyToCents(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0").trim());
    if (!match) return 0n;
    const cents = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
    return match[1] ? -cents : cents;
  }

  function formatCentsINR(cents) {
    const negative = cents < 0n;
    const absolute = negative ? -cents : cents;
    const whole = (absolute / 100n).toString();
    const grouped = whole.length <= 3
      ? whole
      : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${whole.slice(-3)}`;
    return `${negative ? "-" : ""}₹${grouped}.${(absolute % 100n).toString().padStart(2, "0")}`;
  }

  function formatINR(value) {
    return formatCentsINR(moneyToCents(value));
  }

  function formatDate(iso) {
    if (!iso) return "—";
    const date = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(date.getTime())) return escapeHtml(iso);
    return date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  function accountLabel(account) {
    if (!account) return "—";
    return account.masked_number
      ? `${account.name} ${account.masked_number}`
      : account.name;
  }

  function mapMovement(movement) {
    const accountId = String(movement.account_id);
    const account = accountById.get(accountId);
    return {
      id: String(movement.id),
      movement_type: movement.movement_type,
      direction: movement.direction,
      type: movement.movement_type,
      name: movement.title,
      title: movement.title,
      description: movement.description || movement.title,
      amount: String(movement.amount),
      category: movement.category || "",
      date_iso: movement.movement_date,
      method: movement.payment_method || "",
      mode: account && account.account_type === "cash" ? "Cash" : "Online",
      account_id: accountId,
      to_account_id: movement.to_account_id === null
        ? null
        : String(movement.to_account_id),
      account: accountLabel(account),
      notes: movement.notes || "",
      status: movement.status,
      idempotency_key: movement.idempotency_key,
    };
  }

  function fillSelect(select, values, placeholder, preserveEmpty = true) {
    if (!select) return;
    const current = select.value;
    const optionsHtml = values.map((item) => {
      const value = typeof item === "object" ? item.value : item;
      const label = typeof item === "object" ? item.label : item;
      return `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
    }).join("");
    select.innerHTML =
      (preserveEmpty ? `<option value="">${escapeHtml(placeholder)}</option>` : "") +
      optionsHtml;
    if (current && values.some((item) =>
      String(typeof item === "object" ? item.value : item) === current
    )) {
      select.value = current;
    }
  }

  function populateSelects(bootstrapMovements) {
    const categories = Array.from(new Set([
      ...(options.categories || []),
      ...bootstrapMovements.map((item) => item.category).filter(Boolean),
    ]));
    const methods = Array.from(new Set([
      ...(options.payment_methods || []),
      ...bootstrapMovements.map((item) => item.payment_method).filter(Boolean),
    ]));
    const accountOptions = accounts.map((account) => ({
      value: String(account.id),
      label: accountLabel(account),
    }));

    fillSelect($("filterCategory"), categories, "All categories");
    $("filterCategory").insertAdjacentHTML(
      "beforeend",
      '<option value="__uncategorized__">Uncategorized</option>'
    );
    fillSelect($("filterMethod"), methods, "All methods");
    fillSelect($("filterAccount"), accountOptions, "All accounts");
    fillSelect($("txCategory"), categories, "Uncategorized");
    fillSelect($("txOnlineMethod"), methods, "Select method", false);
    fillSelect($("txAccount"), accountOptions, "Select account", false);

    const cashAccount = accounts.find((account) =>
      account.is_default_cash === 1 || account.account_type === "cash"
    );
    if (cashAccount) $("txAccount").value = String(cashAccount.id);
  }

  function getFilterState() {
    const selectedType = $("filterType").value;
    const tabType = activeTab === "all" ? "" : activeTab;
    if (selectedType && tabType && selectedType !== tabType) {
      return { impossible: true };
    }

    return {
      impossible: false,
      search: $("searchInput").value.trim(),
      date_from: $("filterFrom").value,
      date_to: $("filterTo").value,
      type: selectedType || tabType,
      category: $("filterCategory").value,
      payment_method: $("filterMethod").value,
      account_id: $("filterAccount").value,
    };
  }

  function getFiltered() {
    const category = $("filterCategory").value;
    if (category !== "__uncategorized__") return transactions;
    return transactions.filter((transaction) => !transaction.category);
  }

  function setActiveTab(tab) {
    activeTab = tab;
    document.querySelectorAll(".tab").forEach((item) => {
      const active = item.dataset.tab === tab;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
    });
  }

  async function loadTransactions() {
    const version = ++requestVersion;
    const filters = getFilterState();
    if (filters.impossible) {
      transactions = [];
      render();
      return;
    }

    const params = new URLSearchParams({ status: "active" });
    for (const [key, value] of Object.entries(filters)) {
      if (key !== "impossible" && key !== "category" && value) {
        params.set(key, value);
      }
    }
    if (filters.category && filters.category !== "__uncategorized__") {
      params.set("category", filters.category);
    }

    try {
      const loaded = [];
      let offset = 0;
      while (true) {
        const pageParams = new URLSearchParams(params);
        pageParams.set("limit", String(PAGE_SIZE));
        pageParams.set("offset", String(offset));
        const result = await window.RupeevoApi.get(
          `/api/transactions?${pageParams.toString()}`
        );
        const page = Array.isArray(result.transactions) ? result.transactions : [];
        loaded.push(...page);
        offset += page.length;
        if (page.length < PAGE_SIZE) break;
      }
      if (version !== requestVersion) return;
      transactions = loaded.map(mapMovement);
      render();
      setStatus("Live data from TiDB");
    } catch (_error) {
      if (version === requestVersion) {
        setStatus("Could not load transactions. Please try again.");
      }
    }
  }

  function renderSummary() {
    let income = 0n;
    let expenses = 0n;
    let uncategorized = 0;
    transactions.forEach((transaction) => {
      if (transaction.movement_type === "income") {
        income += moneyToCents(transaction.amount);
      } else if (transaction.movement_type === "expense") {
        expenses += moneyToCents(transaction.amount);
      }
      if (!transaction.category) uncategorized += 1;
    });

    $("sumIncome").textContent = formatCentsINR(income);
    $("sumExpense").textContent = formatCentsINR(expenses);
    $("sumNet").textContent = formatCentsINR(income - expenses);
    $("sumCount").textContent = String(transactions.length);
    $("tabAllCount").textContent = String(transactions.length);
    $("tabIncomeCount").textContent = String(
      transactions.filter((item) => item.movement_type === "income").length
    );
    $("tabExpenseCount").textContent = String(
      transactions.filter((item) => item.movement_type === "expense").length
    );

    $("uncategorizedNote").textContent = uncategorized
      ? `${uncategorized} need a category`
      : "All categorized";
    $("uncategorizedNotice").hidden = uncategorized === 0;
    $("uncategorizedText").textContent =
      uncategorized === 1
        ? "1 transaction is uncategorized."
        : `${uncategorized} transactions are uncategorized.`;
  }

  function typeLabel(transaction) {
    return {
      income: "Income",
      expense: "Expense",
      transfer: "Transfer",
      adjustment: "Adjustment",
    }[transaction.movement_type] || "Transaction";
  }

  function amountSign(transaction) {
    if (transaction.movement_type === "transfer") return "↔";
    return transaction.direction === "in" ? "+" : "−";
  }

  function rowHtml(transaction) {
    const missing = !transaction.category;
    const income = transaction.movement_type === "income";
    const editable = ["income", "expense"].includes(transaction.movement_type);
    return `
      <tr class="${missing ? "row-uncategorized" : ""}">
        <td>
          <div class="tx-name">
            <span class="tx-icon ${income ? "" : "blue"}">${escapeHtml((transaction.name || "?").slice(0, 1))}</span>
            <span><strong>${escapeHtml(transaction.name)}</strong><small>${escapeHtml(transaction.description || "—")}</small></span>
          </div>
        </td>
        <td class="align-right amount ${income ? "amount-income" : ""}">${amountSign(transaction)} ${formatINR(transaction.amount)}</td>
        <td>${missing ? '<span class="badge badge-warning category-missing">Uncategorized</span>' : escapeHtml(transaction.category)}</td>
        <td class="muted">${formatDate(transaction.date_iso)}</td>
        <td class="muted">${escapeHtml(transaction.method || "—")}</td>
        <td class="muted">${escapeHtml(transaction.account || "—")}</td>
        <td><span class="badge ${income ? "badge-emerald" : ""}">${typeLabel(transaction)}</span></td>
        <td>
          <div class="action-group">
            <button class="action-btn" type="button" data-action="view" data-id="${escapeHtml(transaction.id)}">View</button>
            <button class="action-btn" type="button" data-action="edit" data-id="${escapeHtml(transaction.id)}" ${editable ? "" : "disabled"}>Edit</button>
            <button class="action-btn danger" type="button" data-action="delete" data-id="${escapeHtml(transaction.id)}">Delete</button>
          </div>
        </td>
      </tr>`;
  }

  function renderTable() {
    const filtered = getFiltered();
    rowsEl.innerHTML = filtered.length
      ? filtered.map(rowHtml).join("")
      : '<tr class="empty-row"><td colspan="8">No transactions match your filters.</td></tr>';
    $("resultCount").textContent = `Showing ${filtered.length} transactions`;
  }

  function render() {
    renderSummary();
    renderTable();
  }

  function openModal(target) {
    lastFocused = document.activeElement;
    target.hidden = false;
    document.body.style.overflow = "hidden";
    const focusable = target.querySelector("input:not([type=hidden]), select, textarea, button");
    if (focusable) focusable.focus();
  }

  function closeModal(target) {
    target.hidden = true;
    document.body.style.overflow = "";
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }

  function clearErrors() {
    document.querySelectorAll("#transactionModal .error").forEach((element) => {
      element.textContent = "";
    });
    document.querySelectorAll("#transactionModal [aria-invalid]").forEach((element) => {
      element.setAttribute("aria-invalid", "false");
    });
  }

  function setError(inputId, errorId, message) {
    const input = $(inputId);
    const error = $(errorId);
    if (error) error.textContent = message;
    if (input) input.setAttribute("aria-invalid", "true");
  }

  function defaultCashAccountId() {
    const account = accounts.find((item) =>
      item.is_default_cash === 1 || item.account_type === "cash"
    );
    return account ? String(account.id) : "";
  }

  function firstOnlineAccountId() {
    const account = accounts.find((item) => item.account_type !== "cash");
    return account ? String(account.id) : "";
  }

  function toggleOnlineFields() {
    const online = $("txMode").value === "Online";
    $("txOnlineMethodField").hidden = !online;
    $("txAccountField").hidden = !online;
    if (!online) {
      $("txAccount").value = defaultCashAccountId();
    } else if (
      !$("txAccount").value ||
      accountById.get($("txAccount").value)?.account_type === "cash"
    ) {
      $("txAccount").value = firstOnlineAccountId();
    }
  }

  function openAdd() {
    editingId = null;
    form.reset();
    clearErrors();
    $("editId").value = "";
    $("transactionModalTitle").textContent = "Add transaction";
    $("saveTransactionBtn").textContent = "Add transaction";
    $("txDate").value = new Date().toISOString().slice(0, 10);
    $("txAmount").value = "";
    $("txDescription").value = "";
    $("txNotes").value = "";
    toggleOnlineFields();
    openModal(modal);
    $("txAmount").focus();
  }

  function openEdit(transaction) {
    if (!["income", "expense"].includes(transaction.movement_type)) return;
    editingId = String(transaction.id);
    form.reset();
    clearErrors();
    $("editId").value = transaction.id;
    $("transactionModalTitle").textContent = "Edit transaction";
    $("saveTransactionBtn").textContent = "Save changes";
    document.querySelector(
      `input[name="type"][value="${transaction.movement_type}"]`
    ).checked = true;
    $("txAmount").value = transaction.amount;
    $("txDescription").value = transaction.title;
    $("txCategory").value = transaction.category || "";
    $("txDate").value = transaction.date_iso || "";
    $("txAccount").value = transaction.account_id;
    $("txMode").value = transaction.mode;
    if (Array.from($("txOnlineMethod").options).some(
      (option) => option.value === transaction.method
    )) {
      $("txOnlineMethod").value = transaction.method;
    }
    $("txNotes").value = transaction.notes || "";
    toggleOnlineFields();
    openModal(modal);
  }

  function openView(transaction) {
    const income = transaction.movement_type === "income";
    $("viewAmount").textContent =
      `${amountSign(transaction)} ${formatINR(transaction.amount)}`;
    $("viewAmount").className = `detail-amount ${income ? "text-emerald" : ""}`;
    $("viewTypeBadge").innerHTML =
      `<span class="badge ${income ? "badge-emerald" : ""}">${typeLabel(transaction)}</span>`;
    const details = [
      ["Description", transaction.description || "—"],
      ["Category", transaction.category || "Uncategorized"],
      ["Date", formatDate(transaction.date_iso)],
      ["Payment method", transaction.method || "—"],
      ["Payment mode", transaction.mode || "—"],
      ["Account", transaction.account || "—"],
      ["Notes", transaction.notes || "—"],
    ];
    if (transaction.to_account_id) {
      const destination = accountById.get(transaction.to_account_id);
      details.push(["To account", accountLabel(destination)]);
    }
    $("viewDetails").innerHTML = details.map(([label, value]) => `
      <div class="detail-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>
    `).join("");
    openModal(viewModal);
  }

  function validateForm() {
    clearErrors();
    let valid = true;
    const amount = $("txAmount").value.trim();
    if (moneyToCents(amount) <= 0n) {
      setError("txAmount", "txAmountError", "Enter an amount greater than zero.");
      valid = false;
    }
    if (!$("txDescription").value.trim()) {
      setError("txDescription", "txDescriptionError", "Enter a description.");
      valid = false;
    }
    if (!$("txDate").value) {
      setError("txDate", "txDateError", "Choose a date.");
      valid = false;
    }
    if (!$("txAccount").value) {
      setError("txAccount", "txAccountError", "Select an account.");
      valid = false;
    }
    if ($("txMode").value === "Online" && !$("txOnlineMethod").value) {
      setError("txMode", "txAccountError", "Select a payment method.");
      valid = false;
    }
    return valid;
  }

  async function saveTransaction(event) {
    event.preventDefault();
    if (!validateForm()) return;

    const type = document.querySelector('input[name="type"]:checked').value;
    const title = $("txDescription").value.trim();
    const online = $("txMode").value === "Online";
    const payload = {
      movement_type: type,
      direction: type === "income" ? "in" : "out",
      account_id: $("txAccount").value,
      amount: $("txAmount").value.trim(),
      title,
      description: title,
      category: $("txCategory").value || null,
      movement_date: $("txDate").value,
      payment_method: online ? $("txOnlineMethod").value : "Cash",
      notes: $("txNotes").value.trim() || null,
    };

    try {
      if (editingId !== null) {
        const result = await window.RupeevoApi.put(
          `/api/transactions/${encodeURIComponent(editingId)}`,
          payload
        );
        const replacement = mapMovement(result.transaction);
        const index = transactions.findIndex(
          (item) => String(item.id) === String(editingId)
        );
        if (index !== -1) transactions[index] = replacement;
      } else {
        const result = await window.RupeevoApi.post("/api/transactions", payload);
        transactions.unshift(mapMovement(result.transaction));
      }
      closeModal(modal);
      await loadTransactions();
    } catch (_error) {
      setStatus("Could not save the transaction. Please try again.");
    }
  }

  function exportCsv() {
    const visible = getFiltered();
    const headers = [
      "Name", "Description", "Amount", "Type", "Category", "Date",
      "Payment method", "Account", "Notes",
    ];
    const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.map(quote).join(",")];
    visible.forEach((transaction) => {
      lines.push([
        transaction.name,
        transaction.description,
        transaction.amount,
        transaction.movement_type,
        transaction.category || "Uncategorized",
        transaction.date_iso,
        transaction.method,
        transaction.account,
        transaction.notes,
      ].map(quote).join(","));
    });

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "rupeevo-transactions.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function initialize() {
    try {
      const data = await window.RupeevoApi.get("/api/bootstrap");
      accounts = Array.isArray(data.accounts) ? data.accounts : [];
      accountById = new Map(accounts.map((account) => [String(account.id), account]));
      options = data.options || {};
      populateSelects(Array.isArray(data.movements) ? data.movements : []);
      await loadTransactions();
    } catch (_error) {
      setStatus("Could not load transactions. Please try again.");
      render();
    }
  }

  $("addTransactionBtn").addEventListener("click", openAdd);
  form.addEventListener("submit", saveTransaction);
  $("txMode").addEventListener("change", toggleOnlineFields);
  $("exportBtn").addEventListener("click", exportCsv);

  $("searchInput").addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(loadTransactions, 250);
  });
  ["filterFrom", "filterTo", "filterType", "filterCategory", "filterMethod", "filterAccount"]
    .forEach((id) => $(id).addEventListener("change", loadTransactions));

  $("clearFilters").addEventListener("click", () => {
    ["searchInput", "filterFrom", "filterTo", "filterType", "filterCategory", "filterMethod", "filterAccount"]
      .forEach((id) => { $(id).value = ""; });
    loadTransactions();
  });

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      setActiveTab(tab.dataset.tab);
      loadTransactions();
    });
  });

  $("showUncategorized").addEventListener("click", () => {
    $("filterCategory").value = "__uncategorized__";
    loadTransactions();
    rowsEl.closest(".card").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  rowsEl.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const transaction = transactions.find(
      (item) => String(item.id) === String(button.dataset.id)
    );
    if (!transaction) return;

    if (button.dataset.action === "view") openView(transaction);
    if (button.dataset.action === "edit") openEdit(transaction);
    if (button.dataset.action === "delete") {
      deletingId = String(transaction.id);
      $("deleteModalText").textContent =
        `“${transaction.name}” will be removed from your transactions.`;
      openModal(deleteModal);
    }
  });

  $("confirmDeleteBtn").addEventListener("click", async () => {
    if (deletingId === null) return;
    try {
      await window.RupeevoApi.del(
        `/api/transactions/${encodeURIComponent(deletingId)}`
      );
      transactions = transactions.filter(
        (item) => String(item.id) !== String(deletingId)
      );
      deletingId = null;
      closeModal(deleteModal);
      await loadTransactions();
    } catch (_error) {
      setStatus("Could not delete the transaction. Please try again.");
    }
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-close-modal]");
    if (!trigger) return;
    const target = trigger.closest(".modal");
    if (target) closeModal(target);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    [modal, viewModal, deleteModal].forEach((target) => {
      if (!target.hidden) closeModal(target);
    });
  });

  setStatus("Loading live data from TiDB…");
  render();
  if (new URLSearchParams(window.location.search).get("add") === "1") {
    openAdd();
    const url = new URL(window.location.href);
    url.searchParams.delete("add");
    window.history.replaceState({}, "", url.toString());
  }
  initialize();
})();
