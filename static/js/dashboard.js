// Show the current user's browser-saved transactions on the dashboard.
(function () {
  const rows = document.getElementById("dashboardTransactionRows");
  const table = document.getElementById("dashboardTransactionTable");
  const emptyState = document.getElementById("dashboardEmptyState");
  const status = document.getElementById("dashboardStorageStatus");
  const storageKey = window.RUPEEVO_TRANSACTIONS_STORAGE_KEY;
  if (!rows || !table || !emptyState || !storageKey) return;

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[char]));

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === null) return;
    const transactions = JSON.parse(saved);
    if (!Array.isArray(transactions)) {
      throw new TypeError("Saved transactions must be an array.");
    }

    const recent = transactions
      .filter((transaction) => transaction && typeof transaction === "object")
      .sort((left, right) =>
        String(right.date_iso || "").localeCompare(String(left.date_iso || ""))
      )
      .slice(0, 5);

    rows.innerHTML = recent.map((transaction) => {
      const name = transaction.name || transaction.description || "Transaction";
      const category = transaction.category || "Uncategorized";
      const date = transaction.date || transaction.date_iso || "—";
      const amount = Number(transaction.amount);
      const formattedAmount = new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 2,
      }).format(Number.isFinite(amount) ? amount : 0);
      const income = transaction.type === "income";

      return `<tr>
        <td><div class="tx-name">
          <span class="tx-icon ${income ? "blue" : ""}">₹</span>
          <span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(category)}</small></span>
        </div></td>
        <td class="muted">${escapeHtml(date)}</td>
        <td class="align-right amount ${income ? "amount-income" : ""}">
          ${income ? "+" : "−"} ${formattedAmount}
        </td>
      </tr>`;
    }).join("");

    table.hidden = recent.length === 0;
    emptyState.hidden = recent.length !== 0;
  } catch (error) {
    console.error("Could not load saved transactions on the dashboard.", error);
    if (status) {
      status.textContent = "Could not load saved transactions in this browser.";
      status.hidden = false;
    }
  }
})();
