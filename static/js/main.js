const accounts = [
    {
        id: 1,
        bankName: "HDFC Bank",
        nickname: "Salary Account",
        accountNumber: "4589",
        accountType: "Salary Account",
        openingBalance: 45000,
        balance: 68450,
        status: "review",
        iconClass: "blue",
        transactions: [
            { name: "Salary credit", date: "Today, 9:30 AM", amount: 48500, credit: true, icon: "S" },
            { name: "BigBasket", date: "Yesterday", amount: 1840, credit: false, icon: "B" },
            { name: "Electricity bill", date: "18 Nov", amount: 2650, credit: false, icon: "E" }
        ]
    },
    {
        id: 2,
        bankName: "ICICI Bank",
        nickname: "Savings",
        accountNumber: "9214",
        accountType: "Savings Account",
        openingBalance: 62000,
        balance: 46230,
        status: "synced",
        iconClass: "",
        transactions: [
            { name: "Amazon India", date: "Today, 11:12 AM", amount: 2499, credit: false, icon: "A" },
            { name: "Interest credit", date: "20 Nov", amount: 382, credit: true, icon: "I" },
            { name: "Mutual Fund SIP", date: "18 Nov", amount: 5000, credit: false, icon: "M" }
        ]
    },
    {
        id: 3,
        bankName: "Axis Bank",
        nickname: "Travel Fund",
        accountNumber: "6731",
        accountType: "Savings Account",
        openingBalance: 30000,
        balance: 27900,
        status: "synced",
        iconClass: "purple",
        transactions: [
            { name: "Flight booking", date: "21 Nov", amount: 6200, credit: false, icon: "F" },
            { name: "Cashback", date: "19 Nov", amount: 450, credit: true, icon: "C" },
            { name: "Metro recharge", date: "17 Nov", amount: 750, credit: false, icon: "M" }
        ]
    }
];

const formatCurrency = (value) => new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
}).format(value);

const accountsGrid = document.getElementById("accounts-grid");
const accountModal = document.getElementById("account-modal");
const reconcileModal = document.getElementById("reconcile-modal");
const transactionsModal = document.getElementById("transactions-modal");
const accountForm = document.getElementById("account-form");
const reconcileForm = document.getElementById("reconcile-form");
const toast = document.getElementById("toast");

function bankInitial(bankName) {
    return bankName
        .replace(/[^a-zA-Z ]/g, "")
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => word[0])
        .join("")
        .toUpperCase() || "B";
}

function showToast(message) {
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => toast.classList.remove("visible"), 2600);
}

function transactionMarkup(transaction) {
    return `
        <div class="transaction-row">
            <span class="transaction-icon">${transaction.icon}</span>
            <span class="transaction-copy">
                <strong>${transaction.name}</strong>
                <small>${transaction.date}</small>
            </span>
            <span class="transaction-amount ${transaction.credit ? "credit" : ""}">
                ${transaction.credit ? "+" : "-"}${formatCurrency(transaction.amount)}
            </span>
        </div>
    `;
}

function renderAccounts() {
    accountsGrid.innerHTML = accounts.length ? accounts.map((account) => `
        <article class="account-card" data-account-id="${account.id}">
            <header class="account-card-header">
                <div class="bank-icon ${account.iconClass}">${bankInitial(account.bankName)}</div>
                <div class="account-title">
                    <h3>${account.bankName}</h3>
                    <p>${account.nickname} · ${account.accountType}</p>
                </div>
                <div class="account-card-menu">
                    <button class="icon-button card-menu-toggle" type="button" aria-label="Actions for ${account.nickname}" aria-expanded="false">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>
                    </button>
                    <div class="card-menu" hidden>
                        <button type="button" data-action="edit">Edit account</button>
                        <button type="button" data-action="update">Update balance</button>
                        <button type="button" data-action="reconcile">Reconcile balance</button>
                        <button type="button" data-action="remove" class="danger">Remove account</button>
                    </div>
                </div>
            </header>
            <div class="account-balance">
                <span>Current recorded balance</span>
                <strong>${formatCurrency(account.balance)}</strong>
                <div class="account-meta">
                    <span>•••• •••• ${account.accountNumber}</span>
                    <span class="status-badge ${account.status === "review" ? "review" : ""}">
                        ${account.status === "review" ? "Needs review" : "Reconciled"}
                    </span>
                </div>
            </div>
            <div class="recent-transactions">
                <div class="recent-heading">
                    <span>Recent transactions</span>
                    <button type="button" data-action="transactions">View all</button>
                </div>
                ${account.transactions.slice(0, 3).map(transactionMarkup).join("")}
            </div>
            <div class="account-actions">
                <button type="button" data-action="transactions">View transactions</button>
                <button type="button" data-action="reconcile">Reconcile balance</button>
            </div>
        </article>
    `).join("") : `
        <article class="account-card" style="grid-column:1/-1;min-height:12rem;display:grid;place-items:center;text-align:center;">
            <div style="padding:2rem;">
                <strong>No bank accounts yet</strong>
                <p style="color:#929e96;font-size:.78rem;">Add an account to start tracking balances and transactions.</p>
                <button class="primary-button" type="button" onclick="openAccountModal()">Add bank account</button>
            </div>
        </article>
    `;

    const total = accounts.reduce((sum, account) => sum + account.balance, 0);
    document.getElementById("total-balance").textContent = formatCurrency(total);
    document.getElementById("account-count").textContent = accounts.length;
    document.getElementById("review-count").textContent =
        accounts.filter((account) => account.status === "review").length;
}

function openModal(modal) {
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    const firstInput = modal.querySelector("input:not([type='hidden']), select");
    window.setTimeout(() => firstInput?.focus(), 30);
}

function closeModal(modal) {
    modal.hidden = true;
    if (document.querySelector(".modal-backdrop:not([hidden])") === null) {
        document.body.style.overflow = "";
    }
}

function openAccountModal(account = null) {
    accountForm.reset();
    document.getElementById("account-id").value = account?.id || "";
    document.getElementById("account-modal-eyebrow").textContent = account ? "ACCOUNT SETTINGS" : "NEW ACCOUNT";
    document.getElementById("account-modal-title").textContent = account ? "Edit Bank Account" : "Add Bank Account";
    document.getElementById("save-account-button").textContent = account ? "Save changes" : "Add account";

    if (account) {
        document.getElementById("bank-name").value = account.bankName;
        document.getElementById("account-nickname").value = account.nickname;
        document.getElementById("account-number").value = account.accountNumber;
        document.getElementById("account-type").value = account.accountType;
        document.getElementById("opening-balance").value = account.openingBalance;
        document.getElementById("current-balance").value = account.balance;
    }
    openModal(accountModal);
}

function openReconcileModal(account) {
    document.getElementById("reconcile-account-id").value = account.id;
    document.getElementById("reconcile-account").innerHTML = `
        <div class="bank-icon ${account.iconClass}">${bankInitial(account.bankName)}</div>
        <div>
            <strong>${account.bankName} · ${account.nickname}</strong>
            <span>•••• •••• ${account.accountNumber} · ${account.accountType}</span>
        </div>
    `;
    document.getElementById("calculated-balance").textContent = formatCurrency(account.balance);
    document.getElementById("reported-balance").value = account.balance.toFixed(2);
    updateDifference(account);
    openModal(reconcileModal);
}

function openTransactionsModal(account) {
    document.getElementById("transactions-title").textContent = `${account.bankName} Transactions`;
    document.getElementById("transactions-account").innerHTML = `
        <div class="bank-icon ${account.iconClass}">${bankInitial(account.bankName)}</div>
        <div>
            <strong>${account.nickname}</strong>
            <span>•••• •••• ${account.accountNumber} · ${formatCurrency(account.balance)}</span>
        </div>
    `;
    document.getElementById("transaction-list").innerHTML =
        account.transactions.map(transactionMarkup).join("") ||
        '<p class="security-note">No transactions have been recorded for this account.</p>';
    openModal(transactionsModal);
}

function updateDifference(account) {
    const reported = Number(document.getElementById("reported-balance").value || 0);
    const difference = reported - account.balance;
    const box = document.getElementById("difference-box");
    document.getElementById("difference-amount").textContent =
        `${difference > 0 ? "+" : difference < 0 ? "-" : ""}${formatCurrency(Math.abs(difference))}`;
    box.classList.toggle("variance", difference !== 0);
}

document.getElementById("open-add-account").addEventListener("click", () => openAccountModal());
document.getElementById("reconcile-all").addEventListener("click", () => {
    const account = accounts.find((item) => item.status === "review") || accounts[0];
    if (account) openReconcileModal(account);
});

accountForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = Number(document.getElementById("account-id").value);
    const accountNumber = document.getElementById("account-number").value.replace(/\D/g, "");
    const data = {
        bankName: document.getElementById("bank-name").value.trim(),
        nickname: document.getElementById("account-nickname").value.trim(),
        accountNumber: accountNumber.slice(-4),
        accountType: document.getElementById("account-type").value,
        openingBalance: Number(document.getElementById("opening-balance").value),
        balance: Number(document.getElementById("current-balance").value)
    };

    if (id) {
        const account = accounts.find((item) => item.id === id);
        Object.assign(account, data);
        showToast("Account details updated");
    } else {
        accounts.push({
            id: Date.now(),
            ...data,
            status: "review",
            iconClass: "",
            transactions: []
        });
        showToast("Bank account added");
    }
    renderAccounts();
    closeModal(accountModal);
});

reconcileForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = Number(document.getElementById("reconcile-account-id").value);
    const account = accounts.find((item) => item.id === id);
    const reported = Number(document.getElementById("reported-balance").value);
    if (account) {
        account.balance = reported;
        account.status = "synced";
        renderAccounts();
        closeModal(reconcileModal);
        showToast("Bank balance reconciled");
    }
});

document.getElementById("reported-balance").addEventListener("input", () => {
    const id = Number(document.getElementById("reconcile-account-id").value);
    const account = accounts.find((item) => item.id === id);
    if (account) updateDifference(account);
});

accountsGrid.addEventListener("click", (event) => {
    const card = event.target.closest(".account-card");
    if (!card) return;
    const account = accounts.find((item) => item.id === Number(card.dataset.accountId));
    if (!account) return;

    const menuToggle = event.target.closest(".card-menu-toggle");
    if (menuToggle) {
        const menu = card.querySelector(".card-menu");
        const willOpen = menu.hidden;
        document.querySelectorAll(".card-menu").forEach((item) => item.hidden = true);
        document.querySelectorAll(".card-menu-toggle").forEach((item) => item.setAttribute("aria-expanded", "false"));
        menu.hidden = !willOpen;
        menuToggle.setAttribute("aria-expanded", String(willOpen));
        return;
    }

    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.action;
    document.querySelectorAll(".card-menu").forEach((item) => item.hidden = true);

    if (action === "edit") openAccountModal(account);
    if (action === "update") {
        openAccountModal(account);
        document.getElementById("account-modal-title").textContent = "Update Account Balance";
        document.getElementById("save-account-button").textContent = "Update balance";
    }
    if (action === "reconcile") openReconcileModal(account);
    if (action === "transactions") openTransactionsModal(account);
    if (action === "remove") {
        if (window.confirm(`Remove ${account.bankName} - ${account.nickname}?`)) {
            const index = accounts.findIndex((item) => item.id === account.id);
            if (index >= 0) accounts.splice(index, 1);
            renderAccounts();
            showToast("Bank account removed");
        }
    }
});

document.getElementById("review-transactions").addEventListener("click", () => {
    const id = Number(document.getElementById("reconcile-account-id").value);
    const account = accounts.find((item) => item.id === id);
    if (account) {
        closeModal(reconcileModal);
        openTransactionsModal(account);
    }
});

document.querySelectorAll(".modal-close").forEach((button) => {
    button.addEventListener("click", () => closeModal(button.closest(".modal-backdrop")));
});

document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("mousedown", (event) => {
        if (event.target === backdrop) closeModal(backdrop);
    });
});

document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal);
});

renderAccounts();
