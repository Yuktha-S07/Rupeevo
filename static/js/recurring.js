(function () {
  const $ = (id) => document.getElementById(id);
  const rows = $("recurringRows");
  if (!rows) return;

  const modal = $("recurringModal");
  const paidModal = $("markPaidModal");
  const form = $("recurringForm");
  const paidForm = $("markPaidForm");
  const status = $("recurringStatus");
  let recurring = [];
  let accounts = [];

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));

  function cents(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0"));
    if (!match) return 0n;
    const amount = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
    return match[1] ? -amount : amount;
  }

  function decimalString(value) {
    const negative = value < 0n;
    const amount = negative ? -value : value;
    return `${negative ? "-" : ""}${amount / 100n}.${(amount % 100n).toString().padStart(2, "0")}`;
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

  function dateText(value) {
    const datePart = String(value || "").slice(0, 10);
    const date = new Date(`${datePart}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value || "—")
      : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  function showToast(message) {
    const toast = $("recurringToast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
  }

  function monthlyAmount(item) {
    const amount = cents(item.amount);
    if (item.frequency === "weekly") return (amount * 52n + 6n) / 12n;
    if (item.frequency === "yearly") return (amount + 6n) / 12n;
    return amount;
  }

  function render() {
    rows.innerHTML = recurring.length ? recurring.map((item) => `
      <tr data-recurring-id="${escapeHtml(item.id)}">
        <td><div class="tx-name"><span class="tx-icon">${escapeHtml((item.icon || item.name || "?").slice(0, 1).toUpperCase())}</span>
          <span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.frequency)} · ${escapeHtml(item.payment_method || "Not specified")}</small></span></div></td>
        <td class="muted">${escapeHtml(item.category)}</td>
        <td class="muted">${dateText(item.next_due)}</td>
        <td><label class="toggle"><input type="checkbox" data-recurring-auto ${item.auto_pay ? "checked" : ""} aria-label="Auto-pay for ${escapeHtml(item.name)}" /><span class="toggle-slider"></span></label></td>
        <td><span class="badge ${item.status === "paid" ? "badge-emerald" : item.status === "overdue" ? "badge-warning" : "badge-neutral"}">${escapeHtml(item.status)}</span></td>
        <td class="align-right amount">${money(item.amount)}</td>
        <td><button class="text-link" type="button" data-recurring-action="paid" ${item.status === "paid" ? "disabled" : ""}>Mark paid</button>
          <button class="text-link" type="button" data-recurring-action="edit">Edit</button>
          <button class="text-link" type="button" data-recurring-action="delete">Delete</button></td>
      </tr>`).join("") : '<tr><td colspan="7" class="muted">No recurring payments yet.</td></tr>';

    const monthly = recurring.reduce((sum, item) => sum + monthlyAmount(item), 0n);
    const autoPay = recurring.filter((item) => item.auto_pay)
      .reduce((sum, item) => sum + monthlyAmount(item), 0n);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dueSoon = recurring.filter((item) => {
      if (item.status === "paid") return false;
      const due = new Date(`${String(item.next_due).slice(0, 10)}T00:00:00`);
      const days = (due - today) / 86400000;
      return days >= 0 && days <= 10;
    }).length;
    $("monthlyCommitments").textContent = money(decimalString(monthly));
    $("autoPayTotal").textContent = money(decimalString(autoPay));
    $("recurringCount").textContent = `Across ${recurring.length} payments`;
    $("autoPayCount").textContent = `${recurring.filter((item) => item.auto_pay).length} payments`;
    $("dueSoonCount").textContent = String(dueSoon);
    fillAccounts();
  }

  function fillAccounts(selected = "") {
    $("paidAccount").innerHTML = accounts.map((account) => {
      const label = account.masked_number
        ? `${account.name} ${account.masked_number}`
        : account.name;
      return `<option value="${escapeHtml(account.id)}">${escapeHtml(label)}</option>`;
    }).join("");
    if (selected) $("paidAccount").value = String(selected);
    const cashAccount = accounts.find((account) => account.is_default_cash);
    if (!selected && cashAccount) $("paidAccount").value = String(cashAccount.id);
  }

  async function load() {
    const [bootstrap, result] = await Promise.all([
      window.RupeevoApi.get("/api/bootstrap"),
      window.RupeevoApi.get("/api/recurring"),
    ]);
    accounts = bootstrap.accounts || [];
    recurring = result.recurring || [];
    render();
  }

  function openRecurring(item = null) {
    form.reset();
    $("recurringId").value = item ? item.id : "";
    $("recurringName").value = item ? item.name : "";
    $("recurringCategory").value = item ? item.category : "";
    $("recurringAmount").value = item ? item.amount : "";
    $("recurringFrequency").value = item ? item.frequency : "monthly";
    $("recurringNextDue").value = item ? String(item.next_due).slice(0, 10) : "";
    $("recurringMethod").value = item ? item.payment_method || "" : "";
    $("recurringIcon").value = item ? item.icon || "" : "";
    $("recurringAutoPay").checked = item ? Boolean(item.auto_pay) : false;
    $("recurringModalTitle").textContent = item ? "Edit recurring payment" : "Add payment";
    $("saveRecurring").textContent = item ? "Save changes" : "Save payment";
    modal.hidden = false;
  }

  function closeModal(element) {
    element.hidden = true;
  }

  $("openRecurring").addEventListener("click", () => openRecurring());
  document.querySelectorAll("[data-close-recurring]").forEach((button) => {
    button.addEventListener("click", () => closeModal(button.closest(".modal")));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      [modal, paidModal].forEach((element) => {
        if (!element.hidden) closeModal(element);
      });
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = $("recurringId").value;
    const payload = {
      name: $("recurringName").value.trim(),
      category: $("recurringCategory").value.trim(),
      amount: $("recurringAmount").value,
      frequency: $("recurringFrequency").value,
      next_due: $("recurringNextDue").value,
      payment_method: $("recurringMethod").value.trim() || null,
      icon: $("recurringIcon").value.trim() || null,
      auto_pay: $("recurringAutoPay").checked,
    };
    try {
      if (id) await window.RupeevoApi.put(`/api/recurring/${id}`, payload);
      else await window.RupeevoApi.post("/api/recurring", payload);
      await load();
      closeModal(modal);
      setStatus("");
      showToast(id ? "Recurring payment updated" : "Recurring payment added");
    } catch (_error) {
      setStatus("The recurring payment could not be saved. Check its details and try again.", true);
    }
  });

  rows.addEventListener("change", async (event) => {
    const checkbox = event.target.closest("[data-recurring-auto]");
    if (!checkbox) return;
    const row = checkbox.closest("[data-recurring-id]");
    const item = recurring.find((payment) => String(payment.id) === row.dataset.recurringId);
    if (!item) return;
    checkbox.disabled = true;
    try {
      await window.RupeevoApi.put(`/api/recurring/${item.id}`, {
        name: item.name, category: item.category, amount: item.amount,
        frequency: item.frequency, next_due: String(item.next_due).slice(0, 10),
        payment_method: item.payment_method, auto_pay: checkbox.checked, icon: item.icon,
      });
      await load();
      setStatus("");
    } catch (_error) {
      checkbox.checked = !checkbox.checked;
      setStatus("Auto-pay could not be updated. Please try again.", true);
    } finally {
      checkbox.disabled = false;
    }
  });

  rows.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-recurring-action]");
    if (!action) return;
    const row = action.closest("[data-recurring-id]");
    const item = recurring.find((payment) => String(payment.id) === row.dataset.recurringId);
    if (!item) return;
    if (action.dataset.recurringAction === "edit") openRecurring(item);
    if (action.dataset.recurringAction === "paid") {
      $("markPaidId").value = item.id;
      $("markPaidName").textContent = `${item.name} · ${money(item.amount)}`;
      paidModal.hidden = false;
    }
    if (action.dataset.recurringAction === "delete" && window.confirm(`Delete ${item.name}?`)) {
      try {
        await window.RupeevoApi.del(`/api/recurring/${item.id}`);
        await load();
        setStatus("");
        showToast("Recurring payment deleted");
      } catch (_error) {
        setStatus("The recurring payment could not be deleted. Please try again.", true);
      }
    }
  });

  paidForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = $("markPaidId").value;
    try {
      await window.RupeevoApi.post(`/api/recurring/${id}/mark-paid`, {
        account_id: $("paidAccount").value,
      });
      await load();
      closeModal(paidModal);
      setStatus("");
      showToast("Payment recorded as an expense");
    } catch (_error) {
      setStatus("The payment could not be recorded. Please check the account and try again.", true);
    }
  });

  load().catch(() => setStatus("Recurring payments could not be loaded. Please try again later.", true));
})();
