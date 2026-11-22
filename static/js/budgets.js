const budgets = [
    { id: 1, category: "Food", limit: 12000, spent: 11250, previous: 11900, iconClass: "orange" },
    { id: 2, category: "Shopping", limit: 8000, spent: 9400, previous: 7200, iconClass: "blue" },
    { id: 3, category: "Transportation", limit: 5000, spent: 3240, previous: 4100, iconClass: "gray" },
    { id: 4, category: "Entertainment", limit: 4500, spent: 2870, previous: 5100, iconClass: "purple" },
    { id: 5, category: "Bills", limit: 11500, spent: 5120, previous: 4900, iconClass: "red" },
    { id: 6, category: "Healthcare", limit: 3000, spent: 1370, previous: 2200, iconClass: "orange" },
    { id: 7, category: "Education", limit: 4700, spent: 0, previous: 1800, iconClass: "blue" },
    { id: 8, category: "Other", limit: 1000, spent: 0, previous: 800, iconClass: "gray" }
];

const formatCurrency = (value) => new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
}).format(value);

const grid = document.getElementById("budget-grid");
const modal = document.getElementById("budget-modal");
const form = document.getElementById("budget-form");
const toast = document.getElementById("toast");

function categoryInitial(category) {
    return category === "Transportation" ? "TR"
        : category === "Entertainment" ? "EN"
        : category === "Healthcare" ? "HC"
        : category.slice(0, 2).toUpperCase();
}

function showToast(message) {
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function getStatus(percent) {
    if (percent > 100) return "danger";
    if (percent >= 80) return "warning";
    return "good";
}

function renderBudgets() {
    grid.innerHTML = budgets.length ? budgets.map((budget) => {
        const rawPercent = budget.limit ? (budget.spent / budget.limit) * 100 : 0;
        const percent = Math.round(rawPercent);
        const status = getStatus(rawPercent);
        const remaining = budget.limit - budget.spent;
        const statusLabel = status === "danger" ? "Exceeded" : status === "warning" ? "Near limit" : "On track";
        const previousChange = budget.previous
            ? Math.round(((budget.spent - budget.previous) / budget.previous) * 100)
            : 0;

        return `
            <article class="budget-card" data-budget-id="${budget.id}">
                <div class="budget-heading">
                    <div class="category-icon ${budget.iconClass}">${categoryInitial(budget.category)}</div>
                    <div class="budget-title">
                        <strong>${budget.category}</strong>
                        <span>${percent}% of monthly limit</span>
                    </div>
                    <div class="budget-menu">
                        <button class="icon-button budget-menu-toggle" type="button" aria-label="Actions for ${budget.category}" aria-expanded="false">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>
                        </button>
                        <div class="card-menu" hidden>
                            <button type="button" data-action="edit">Edit budget</button>
                            <button type="button" data-action="delete" class="danger">Delete budget</button>
                        </div>
                    </div>
                </div>
                <div class="budget-values">
                    <strong>${formatCurrency(budget.spent)}</strong>
                    <span>of ${formatCurrency(budget.limit)}</span>
                </div>
                <div class="budget-progress ${status === "good" ? "" : status}" aria-label="${budget.category} ${percent}% used">
                    <span style="width:${Math.min(percent, 100)}%"></span>
                </div>
                <div class="budget-meta">
                    <span class="budget-status ${status === "good" ? "" : status}">${statusLabel}</span>
                    <span>${previousChange > 0 ? "+" : ""}${previousChange}% vs previous month</span>
                </div>
                <div class="budget-footer">
                    <span>${remaining >= 0 ? "Remaining" : "Over budget"}</span>
                    <strong class="${remaining < 0 ? "danger" : ""}">${formatCurrency(Math.abs(remaining))}</strong>
                </div>
            </article>
        `;
    }).join("") : `
        <article class="budget-card" style="grid-column:1/-1;min-height:11rem;display:grid;place-items:center;text-align:center;">
            <div><strong>No category budgets yet</strong><p style="color:#929e96;font-size:.78rem;">Create a budget to set a monthly spending limit.</p></div>
        </article>
    `;

    const totalLimit = budgets.reduce((sum, budget) => sum + budget.limit, 0);
    const totalSpent = budgets.reduce((sum, budget) => sum + budget.spent, 0);
    const remaining = totalLimit - totalSpent;
    const percent = totalLimit ? Math.round((totalSpent / totalLimit) * 100) : 0;
    const status = getStatus(percent);

    document.getElementById("total-budget").textContent = formatCurrency(totalLimit);
    document.getElementById("total-spent").textContent = formatCurrency(totalSpent);
    document.getElementById("total-remaining").textContent = formatCurrency(Math.max(remaining, 0));
    document.getElementById("usage-percent").textContent = `${percent}%`;
    document.getElementById("hero-progress-bar").style.width = `${Math.min(percent, 100)}%`;
    document.getElementById("hero-progress-bar").parentElement.className =
        `hero-progress ${status === "good" ? "" : status}`;
    document.getElementById("usage-label").textContent =
        remaining < 0 ? "Over budget" : status === "warning" ? "Approaching limit" : "On track";
    document.getElementById("usage-label").className =
        `usage-label ${remaining < 0 ? "danger" : status === "good" ? "" : status}`;
}

function openModal(budget = null) {
    form.reset();
    document.getElementById("budget-id").value = budget?.id || "";
    document.getElementById("budget-modal-eyebrow").textContent = budget ? "EDIT LIMIT" : "MONTHLY LIMIT";
    document.getElementById("budget-modal-title").textContent = budget ? "Edit budget" : "Create budget";
    document.getElementById("save-budget").textContent = budget ? "Save changes" : "Create budget";
    if (budget) {
        document.getElementById("budget-category").value = budget.category;
        document.getElementById("budget-limit").value = budget.limit;
        document.getElementById("budget-spent").value = budget.spent;
    }
    modal.hidden = false;
    document.body.style.overflow = "hidden";
}

function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = "";
}

document.getElementById("open-budget").addEventListener("click", () => openModal());

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = Number(document.getElementById("budget-id").value);
    const category = document.getElementById("budget-category").value;
    const limit = Number(document.getElementById("budget-limit").value);
    const spent = Number(document.getElementById("budget-spent").value || 0);

    if (id) {
        const budget = budgets.find((item) => item.id === id);
        Object.assign(budget, { category, limit, spent });
        showToast("Budget updated");
    } else {
        if (budgets.some((budget) => budget.category === category)) {
            showToast("A budget already exists for this category");
            return;
        }
        budgets.push({
            id: Date.now(),
            category,
            limit,
            spent,
            previous: spent,
            iconClass: "gray"
        });
        showToast("Budget created");
    }
    renderBudgets();
    closeModal();
});

grid.addEventListener("click", (event) => {
    const card = event.target.closest(".budget-card");
    if (!card) return;
    const budget = budgets.find((item) => item.id === Number(card.dataset.budgetId));
    if (!budget) return;

    const toggle = event.target.closest(".budget-menu-toggle");
    if (toggle) {
        const menu = card.querySelector(".card-menu");
        const willOpen = menu.hidden;
        document.querySelectorAll(".card-menu").forEach((item) => item.hidden = true);
        document.querySelectorAll(".budget-menu-toggle").forEach((item) => item.setAttribute("aria-expanded", "false"));
        menu.hidden = !willOpen;
        toggle.setAttribute("aria-expanded", String(willOpen));
        return;
    }

    const action = event.target.closest("[data-action]");
    if (!action) return;
    document.querySelectorAll(".card-menu").forEach((item) => item.hidden = true);
    if (action.dataset.action === "edit") openModal(budget);
    if (action.dataset.action === "delete" && confirm(`Delete the ${budget.category} budget?`)) {
        budgets.splice(budgets.findIndex((item) => item.id === budget.id), 1);
        renderBudgets();
        showToast("Budget deleted");
    }
});

document.querySelectorAll(".modal-close").forEach((button) => {
    button.addEventListener("click", closeModal);
});

modal.addEventListener("mousedown", (event) => {
    if (event.target === modal) closeModal();
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) closeModal();
});

renderBudgets();
