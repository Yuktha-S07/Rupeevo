// Refresh the dashboard's recent activity from the authenticated API.
(function () {
  const rows = document.getElementById("dashboardTransactionRows");
  const table = document.getElementById("dashboardTransactionTable");
  const emptyState = document.getElementById("dashboardEmptyState");
  const status = document.getElementById("dashboardStorageStatus");
  if (!rows || !table || !emptyState) return;

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[char]));

  function formatINR(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? "0"));
    if (!match) return "₹0.00";
    const cents = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
    const whole = (cents / 100n).toString();
    const grouped = whole.length <= 3
      ? whole
      : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${whole.slice(-3)}`;
    return `${match[1]}₹${grouped}.${(cents % 100n).toString().padStart(2, "0")}`;
  }

  function formatDate(value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? escapeHtml(value || "—")
      : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
  }

  async function loadRecentMovements() {
    try {
      const data = await window.RupeevoApi.get("/api/bootstrap");
      const recent = (Array.isArray(data.movements) ? data.movements : []).slice(0, 5);
      rows.innerHTML = recent.map((movement) => {
        const income = movement.movement_type === "income";
        const sign = movement.direction === "in" ? "+" : "−";
        return `<tr>
          <td><div class="tx-name">
            <span class="tx-icon ${income ? "blue" : ""}">₹</span>
            <span><strong>${escapeHtml(movement.title || "Transaction")}</strong><small>${escapeHtml(movement.category || "Uncategorized")}</small></span>
          </div></td>
          <td class="muted">${formatDate(movement.movement_date)}</td>
          <td class="align-right amount ${income ? "amount-income" : ""}">
            ${sign} ${formatINR(movement.amount)}
          </td>
        </tr>`;
      }).join("");
      table.hidden = recent.length === 0;
      emptyState.hidden = recent.length !== 0;
      if (status) {
        status.textContent = "Live data from TiDB";
        status.hidden = false;
      }
    } catch (_error) {
      if (status) {
        status.textContent = "Could not load live dashboard data. Please try again.";
        status.hidden = false;
      }
    }
  }

  loadRecentMovements();
})();
