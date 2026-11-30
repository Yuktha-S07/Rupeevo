// Account linking and export for the live account list.
(function () {
  const $ = (id) => document.getElementById(id);
  const modal = $("linkAccountModal");
  const form = $("linkAccountForm");
  if (!modal || !form) return;

  let lastFocused = null;

  function setStatus(message) {
    $("accountFormStatus").textContent = message;
  }

  function openModal() {
    lastFocused = document.activeElement;
    form.reset();
    $("accountOpeningBalance").value = "0.00";
    document.querySelectorAll("#linkAccountForm .error").forEach((element) => {
      element.textContent = "";
    });
    setStatus("");
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    $("accountName").focus();
  }

  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = "";
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }

  function validate() {
    let valid = true;
    const name = $("accountName").value.trim();
    const openingBalance = $("accountOpeningBalance").value.trim();
    $("accountNameError").textContent = "";
    $("accountOpeningBalanceError").textContent = "";

    if (!name) {
      $("accountNameError").textContent = "Enter an account name.";
      valid = false;
    }
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(openingBalance)) {
      $("accountOpeningBalanceError").textContent = "Enter a valid opening balance.";
      valid = false;
    }
    if (!["bank", "wallet"].includes($("accountType").value)) {
      setStatus("Choose a bank or wallet account.");
      valid = false;
    }
    return valid;
  }

  async function saveAccount(event) {
    event.preventDefault();
    if (!validate()) return;

    try {
      await window.RupeevoApi.post("/api/accounts", {
        name: $("accountName").value.trim(),
        account_type: $("accountType").value,
        institution: $("accountInstitution").value.trim() || null,
        masked_number: $("accountMaskedNumber").value.trim() || null,
        opening_balance: $("accountOpeningBalance").value.trim(),
      });
      setStatus("Account added. Refreshing your account list…");
      window.location.reload();
    } catch (_error) {
      setStatus("Could not add the account. Please review the details and try again.");
    }
  }

  function exportAccounts() {
    const accounts = Array.from(
      document.querySelectorAll(".account-card[data-account-id]")
    ).map((card) => ({
      name: card.dataset.accountName,
      type: card.dataset.accountType,
      institution: card.dataset.accountInstitution,
      masked_number: card.dataset.accountNumber,
      balance: card.dataset.accountBalance,
    }));
    const headers = ["Name", "Type", "Institution", "Masked number", "Balance"];
    const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const lines = [
      headers.map(quote).join(","),
      ...accounts.map((account) => [
        account.name,
        account.type,
        account.institution,
        account.masked_number,
        account.balance,
      ].map(quote).join(",")),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "rupeevo-accounts.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  $("linkAccountBtn").addEventListener("click", openModal);
  $("exportAccountsBtn").addEventListener("click", exportAccounts);
  form.addEventListener("submit", saveAccount);

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-close-modal]");
    if (trigger && trigger.closest("#linkAccountModal")) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) closeModal();
  });
})();
