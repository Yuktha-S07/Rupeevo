// Cash management and reconciliation backed by TiDB.
(function () {
  const $ = (id) => document.getElementById(id);
  if (!$("recentCashRows")) return;

  const entryModal = $("cashEntryModal");
  const actualModal = $("actualModal");
  const historyModal = $("historyModal");
  let cashAccount = null;
  let cashSummary = null;
  let accounts = [];
  let entries = [];
  let cashCounts = [];
  let lastFocused = null;

  function setStatus(message) {
    $("cashStorageStatus").textContent = message;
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

  function formatDate(value) {
    if (!value) return "—";
    const datePart = String(value).slice(0, 10);
    const date = new Date(`${datePart}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value)
      : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
  }

  function accountLabel(account) {
    if (!account) return "Account";
    return account.masked_number
      ? `${account.name} ${account.masked_number}`
      : account.name;
  }

  function fillAccountSelect(select, selectedValue) {
    select.innerHTML = accounts.map((account) =>
      `<option value="${escapeHtml(account.id)}">${escapeHtml(accountLabel(account))}</option>`
    ).join("");
    if (selectedValue) select.value = String(selectedValue);
  }

  function cashAccountId() {
    return cashAccount ? String(cashAccount.id) : "";
  }

  function onlineAccountId() {
    const online = accounts.find((account) => account.account_type !== "cash");
    return online ? String(online.id) : "";
  }

  function populateFormOptions(bootstrap) {
    const categories = Array.from(new Set([
      ...(bootstrap.options?.cash_categories || []),
      ...(bootstrap.movements || []).map((movement) => movement.category).filter(Boolean),
    ]));
    $("cashCategory").innerHTML =
      '<option value="">Uncategorized</option>' +
      categories.map((category) =>
        `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`
      ).join("");

    fillAccountSelect($("cashSourceAccount"), onlineAccountId() || cashAccountId());
    fillAccountSelect($("cashDestinationAccount"), cashAccountId() || onlineAccountId());
  }

  function sortedEntries() {
    return [...entries].sort((left, right) =>
      String(right.date_iso || "").localeCompare(String(left.date_iso || "")) ||
      String(right.id || "").localeCompare(String(left.id || ""), undefined, { numeric: true })
    );
  }

  function rowHtml(entry, showType) {
    const counted = entry.type === "count";
    const received = entry.type === "in";
    const sign = counted ? "" : received ? "+" : "−";
    const category = entry.category || (counted ? "Cash count" : "Uncategorized");
    const typeBadge = counted
      ? '<span class="badge badge-neutral">Counted</span>'
      : received
        ? '<span class="badge badge-emerald">Received</span>'
        : '<span class="badge badge-warning">Spent</span>';
    return `
      <tr>
        <td>
          <div class="tx-name">
            <span class="tx-icon ${received ? "" : "amber"}">${escapeHtml((entry.description || "?").slice(0, 1))}</span>
            <span><strong>${escapeHtml(entry.description || "Cash entry")}</strong><small>${escapeHtml(category)}</small></span>
          </div>
        </td>
        ${showType ? `<td class="muted">${escapeHtml(category)}</td>` : ""}
        <td class="muted">${formatDate(entry.date_iso || entry.date)}</td>
        ${showType ? `<td>${typeBadge}</td>` : ""}
        <td class="align-right amount ${received ? "amount-income" : ""}">${sign} ${formatINR(entry.amount)}</td>
      </tr>`;
  }

  function renderRecent() {
    const recent = sortedEntries().slice(0, 5);
    $("recentCashRows").innerHTML = recent.length
      ? recent.map((entry) => rowHtml(entry, false)).join("")
      : '<tr class="empty-row"><td colspan="3">No cash transactions recorded yet.</td></tr>';
  }

  function renderHistory() {
    const countEntries = cashCounts.map((count) => ({
      id: count.id,
      date_iso: count.counted_at,
      description: "Cash count",
      category: "Reconciliation",
      type: "count",
      amount: count.counted_amount,
    }));
    const history = [...entries, ...countEntries].sort((left, right) =>
      String(right.date_iso || "").localeCompare(String(left.date_iso || "")) ||
      String(right.id || "").localeCompare(String(left.id || ""), undefined, { numeric: true })
    );
    $("historyRows").innerHTML = history.length
      ? history.map((entry) => rowHtml(entry, true)).join("")
      : '<tr class="empty-row"><td colspan="5">No cash transactions recorded yet.</td></tr>';
  }

  function latestDenominations() {
    if (!cashCounts.length) return [];
    let denominations = cashCounts[0].denominations;
    if (typeof denominations === "string") {
      try {
        denominations = JSON.parse(denominations);
      } catch (_error) {
        return [];
      }
    }
    return Array.isArray(denominations) ? denominations : [];
  }

  function renderDenominations() {
    const denominations = latestDenominations();
    $("denominationGrid").innerHTML = denominations.length
      ? denominations.map((item) => `
        <div class="denomination">
          <strong>${escapeHtml(item.note || "Note")}</strong>
          <span>${escapeHtml(item.count ?? 0)} notes</span>
          <span class="small strong">${item.value == null ? "" : formatINR(item.value)}</span>
        </div>
      `).join("")
      : '<p class="small muted">No denomination breakdown recorded.</p>';
  }

  function renderReconciliation() {
    const latestCount = cashCounts[0];
    if (!latestCount) {
      $("recExpected").textContent = formatINR(cashSummary.expected_balance);
      $("recActual").textContent = "Not counted";
      $("recDifference").textContent = "—";
      $("recDifferenceRow").classList.remove("match", "mismatch");
      $("recMessage").classList.remove("match");
      $("recMessageText").textContent =
        "No cash count recorded yet. Count your cash to compare it with the expected balance.";
      return;
    }

    const expected = latestCount.expected_amount ?? cashSummary.expected_balance;
    const actual = latestCount.counted_amount;
    const difference = moneyToCents(actual) - moneyToCents(expected);
    $("recExpected").textContent = formatINR(expected);
    $("recActual").textContent = formatINR(actual);
    $("recDifference").textContent = formatCentsINR(difference < 0n ? -difference : difference);

    const matched = difference === 0n;
    $("recDifferenceRow").classList.toggle("match", matched);
    $("recDifferenceRow").classList.toggle("mismatch", !matched);
    $("recMessage").classList.toggle("match", matched);
    if (matched) {
      $("recMessageText").textContent =
        "Your wallet matches the expected cash balance. Your cash records are in sync.";
    } else if (difference < 0n) {
      $("recMessageText").textContent =
        `Your actual cash is ${formatCentsINR(-difference)} less than expected. ` +
        "Review your recent cash transactions or add any forgotten expenses before deciding what caused the gap.";
    } else {
      $("recMessageText").textContent =
        `Your actual cash is ${formatCentsINR(difference)} more than expected. ` +
        "Review your recent cash transactions or correct any entries you may have missed before deciding what caused the gap.";
    }
  }

  function render() {
    if (!cashSummary || !cashAccount) return;
    $("expectedBalance").textContent = formatINR(cashSummary.expected_balance);
    $("totalReceived").textContent = formatINR(cashSummary.total_received);
    $("totalSpent").textContent = formatINR(cashSummary.total_spent);
    $("openingBalance").textContent = formatINR(cashAccount.opening_balance);
    $("movementCount").textContent = String(cashSummary.movement_count);
    $("lastCountedAt").textContent = cashSummary.last_counted_at
      ? formatDate(cashSummary.last_counted_at)
      : "Not counted";
    renderReconciliation();
    renderRecent();
    renderHistory();
    renderDenominations();
  }

  async function loadData() {
    try {
      const [bootstrap, summary, entriesResponse, countsResponse] = await Promise.all([
        window.RupeevoApi.get("/api/bootstrap"),
        window.RupeevoApi.get("/api/cash/summary"),
        window.RupeevoApi.get("/api/cash/entries"),
        window.RupeevoApi.get("/api/cash/counts"),
      ]);
      accounts = Array.isArray(bootstrap.accounts) ? bootstrap.accounts : [];
      cashAccount = accounts.find((account) =>
        account.is_default_cash === 1 || account.account_type === "cash"
      ) || null;
      cashSummary = summary;
      entries = Array.isArray(entriesResponse.entries) ? entriesResponse.entries : [];
      cashCounts = Array.isArray(countsResponse.cash_counts)
        ? countsResponse.cash_counts
        : [];
      populateFormOptions(bootstrap);
      render();
      setStatus("Live data from TiDB");
    } catch (_error) {
      setStatus("Could not load cash data. Please try again.");
    }
  }

  function openModal(target) {
    lastFocused = document.activeElement;
    target.hidden = false;
    document.body.style.overflow = "hidden";
    const focusable = target.querySelector("input:not([type=hidden]), select, button");
    if (focusable) focusable.focus();
  }

  function closeModal(target) {
    target.hidden = true;
    document.body.style.overflow = "";
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }

  function setEntryType(type) {
    $("cashTransferFields").hidden = type !== "transfer";
    $("cashEntryTitle").textContent = type === "transfer"
      ? "Record ATM withdrawal or cash deposit"
      : type === "in"
        ? "Add cash income"
        : "Add cash expense";
  }

  function openEntry(type) {
    $("cashEntryForm").reset();
    document.querySelector(`input[name="cashType"][value="${type}"]`).checked = true;
    $("cashAmount").value = "";
    $("cashDescription").value = "";
    $("cashDate").value = new Date().toISOString().slice(0, 10);
    $("cashCategory").value = "";
    $("cashAmountError").textContent = "";
    $("cashDescriptionError").textContent = "";
    $("cashDateError").textContent = "";
    $("cashSourceAccountError").textContent = "";
    $("cashDestinationAccountError").textContent = "";
    fillAccountSelect(
      $("cashSourceAccount"),
      type === "transfer" ? onlineAccountId() || cashAccountId() : cashAccountId()
    );
    fillAccountSelect(
      $("cashDestinationAccount"),
      type === "transfer" ? cashAccountId() || onlineAccountId() : onlineAccountId()
    );
    setEntryType(type);
    openModal(entryModal);
  }

  function openActual() {
    $("actualAmount").value = cashCounts.length
      ? String(cashCounts[0].counted_amount)
      : String(cashSummary?.expected_balance ?? "0.00");
    $("actualAmountError").textContent = "";
    $("actualAmount").setAttribute("aria-invalid", "false");
    openModal(actualModal);
  }

  function validateEntry() {
    let valid = true;
    const amount = $("cashAmount").value.trim();
    const description = $("cashDescription").value.trim();
    const date = $("cashDate").value;
    const type = document.querySelector('input[name="cashType"]:checked').value;
    $("cashAmountError").textContent = "";
    $("cashDescriptionError").textContent = "";
    $("cashDateError").textContent = "";
    $("cashSourceAccountError").textContent = "";
    $("cashDestinationAccountError").textContent = "";

    if (moneyToCents(amount) <= 0n) {
      $("cashAmountError").textContent = "Enter an amount greater than zero.";
      valid = false;
    }
    if (!description) {
      $("cashDescriptionError").textContent = "Enter a short description.";
      valid = false;
    }
    if (!date) {
      $("cashDateError").textContent = "Choose a date.";
      valid = false;
    }
    if (type === "transfer") {
      if (!$("cashSourceAccount").value) {
        $("cashSourceAccountError").textContent = "Select a source account.";
        valid = false;
      }
      if (!$("cashDestinationAccount").value) {
        $("cashDestinationAccountError").textContent = "Select a destination account.";
        valid = false;
      } else if ($("cashSourceAccount").value === $("cashDestinationAccount").value) {
        $("cashDestinationAccountError").textContent =
          "Choose a different destination account.";
        valid = false;
      } else {
        const source = accounts.find(
          (account) => String(account.id) === $("cashSourceAccount").value
        );
        const destination = accounts.find(
          (account) => String(account.id) === $("cashDestinationAccount").value
        );
        if (
          source &&
          destination &&
          source.account_type !== "cash" &&
          destination.account_type !== "cash"
        ) {
          $("cashDestinationAccountError").textContent =
            "Choose the cash account as either the source or destination.";
          valid = false;
        }
      }
    } else if (!cashAccount) {
      setStatus("Could not find your cash account. Please try again.");
      valid = false;
    }
    return valid;
  }

  async function saveEntry(event) {
    event.preventDefault();
    if (!validateEntry()) return;

    const type = document.querySelector('input[name="cashType"]:checked').value;
    const description = $("cashDescription").value.trim();
    const sourceAccountId = type === "transfer"
      ? $("cashSourceAccount").value
      : cashAccountId();
    const destinationAccountId = type === "transfer"
      ? $("cashDestinationAccount").value
      : null;
    const sourceAccount = accounts.find(
      (account) => String(account.id) === sourceAccountId
    );
    const payload = {
      movement_type: type === "transfer" ? "transfer" : type === "in" ? "income" : "expense",
      direction: type === "in" ? "in" : "out",
      amount: $("cashAmount").value.trim(),
      account_id: sourceAccountId,
      title: description,
      description,
      category: $("cashCategory").value || null,
      payment_method: type === "transfer"
        ? sourceAccount?.account_type === "cash" ? "Cash" : "ATM"
        : "Cash",
      movement_date: $("cashDate").value,
    };
    if (destinationAccountId) payload.to_account_id = destinationAccountId;

    try {
      await window.RupeevoApi.post("/api/transactions", payload);
      closeModal(entryModal);
      await loadData();
    } catch (_error) {
      setStatus("Could not save the cash entry. Please try again.");
    }
  }

  async function saveActual(event) {
    event.preventDefault();
    const amount = $("actualAmount").value.trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
      $("actualAmountError").textContent = "Enter a valid cash amount (zero or more).";
      $("actualAmount").setAttribute("aria-invalid", "true");
      return;
    }
    $("actualAmountError").textContent = "";
    $("actualAmount").setAttribute("aria-invalid", "false");

    try {
      await window.RupeevoApi.post("/api/cash/counts", {
        account_id: cashAccountId(),
        counted_amount: amount,
      });
      closeModal(actualModal);
      await loadData();
    } catch (_error) {
      setStatus("Could not save the cash count. Please try again.");
    }
  }

  $("addIncomeBtn").addEventListener("click", () => openEntry("in"));
  $("heroAddIncome").addEventListener("click", () => openEntry("in"));
  $("addExpenseBtn").addEventListener("click", () => openEntry("out"));
  $("heroAddExpense").addEventListener("click", () => openEntry("out"));
  $("addCashTransferBtn").addEventListener("click", () => openEntry("transfer"));
  $("updateActualBtn").addEventListener("click", openActual);
  $("recUpdateBtn").addEventListener("click", openActual);
  $("historyBtn").addEventListener("click", () => openModal(historyModal));
  $("recentViewAll").addEventListener("click", () => openModal(historyModal));
  $("cashEntryForm").addEventListener("submit", saveEntry);
  $("actualForm").addEventListener("submit", saveActual);
  document.querySelectorAll('input[name="cashType"]').forEach((input) => {
    input.addEventListener("change", () => setEntryType(input.value));
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-close-modal]");
    if (!trigger) return;
    const target = trigger.closest(".modal");
    if (target) closeModal(target);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    [entryModal, actualModal, historyModal].forEach((target) => {
      if (!target.hidden) closeModal(target);
    });
  });

  setStatus("Loading live data from TiDB…");
  loadData();
})();
