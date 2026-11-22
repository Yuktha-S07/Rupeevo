const categoryData = [
    { name: "Food", amount: 11250, color: "#4d9470" },
    { name: "Shopping", amount: 9400, color: "#d69a55" },
    { name: "Bills", amount: 5120, color: "#6f91a4" },
    { name: "Transportation", amount: 3240, color: "#8776a0" },
    { name: "Entertainment", amount: 2870, color: "#ce7770" },
    { name: "Other", amount: 2370, color: "#91a198" }
];

const incomeExpense = [
    { month: "Jun", income: 72, expense: 49 },
    { month: "Jul", income: 78, expense: 55 },
    { month: "Aug", income: 74, expense: 47 },
    { month: "Sep", income: 86, expense: 52 },
    { month: "Oct", income: 73, expense: 60 },
    { month: "Nov", income: 82, expense: 34 }
];

const formatCurrency = (value) => new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
}).format(value);

function showToast(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function renderCategoryLegend() {
    document.getElementById("category-legend").innerHTML = categoryData.map((item) => `
        <div class="legend-item">
            <i style="background:${item.color}"></i>
            <span>${item.name}</span>
            <strong>${formatCurrency(item.amount)}</strong>
        </div>
    `).join("");
}

function renderIncomeExpense() {
    document.getElementById("income-expense-chart").innerHTML = incomeExpense.map((item) => `
        <div class="bar-month" data-month="${item.month}">
            <div class="bar-group">
                <span class="bar income" style="height:${item.income}%"></span>
                <span class="bar expense" style="height:${item.expense}%"></span>
            </div>
        </div>
    `).join("");
}

function renderTrendChart() {
    const values = [42, 36, 44, 48, 37, 34];
    const labels = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];
    const width = 700;
    const height = 150;
    const pad = 18;
    const max = 55;
    const points = values.map((value, index) => {
        const x = pad + index * ((width - pad * 2) / (values.length - 1));
        const y = height - pad - (value / max) * (height - pad * 2);
        return [x, y];
    });
    const pointString = points.map((point) => point.join(",")).join(" ");
    const areaString = `${pad},${height - pad} ${pointString} ${width - pad},${height - pad}`;

    document.getElementById("trend-chart").innerHTML = `
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Monthly spending trend">
            <defs><linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4d9470" stop-opacity=".22"/><stop offset="1" stop-color="#4d9470" stop-opacity=".02"/></linearGradient></defs>
            <polygon points="${areaString}" fill="url(#trend-fill)"/>
            <polyline points="${pointString}" fill="none" stroke="#4d9470" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
            ${points.map((point, index) => `<circle cx="${point[0]}" cy="${point[1]}" r="4"/>`).join("")}
            ${points.map((point, index) => `<text x="${point[0]}" y="${height - 2}" text-anchor="middle">${labels[index]}</text>`).join("")}
        </svg>
    `;
}

function renderRankings() {
    const ranks = [
        { name: "Food", amount: "₹11,250", percent: 94 },
        { name: "Shopping", amount: "₹9,400", percent: 76 },
        { name: "Bills", amount: "₹5,120", percent: 43 },
        { name: "Transportation", amount: "₹3,240", percent: 28 }
    ];
    document.getElementById("rank-list").innerHTML = ranks.map((item, index) => `
        <div class="rank-row">
            <span class="rank-number">${index + 1}</span>
            <div class="rank-copy"><strong>${item.name}</strong><span><i style="width:${item.percent}%"></i></span></div>
            <strong>${item.amount}</strong>
        </div>
    `).join("");

    const banks = [
        { mark: "HDFC", name: "HDFC Bank", account: "•••• 4589", amount: "₹18,420" },
        { mark: "ICICI", name: "ICICI Bank", account: "•••• 9214", amount: "₹10,780" },
        { mark: "AXIS", name: "Axis Bank", account: "•••• 6731", amount: "₹5,050" }
    ];
    document.getElementById("bank-list").innerHTML = banks.map((bank) => `
        <div class="bank-row">
            <span class="bank-mark">${bank.mark}</span>
            <div class="bank-copy"><strong>${bank.name}</strong><span>${bank.account}</span></div>
            <strong>${bank.amount}</strong>
        </div>
    `).join("");
}

document.querySelectorAll(".period-tabs button").forEach((button) => {
    button.addEventListener("click", () => {
        document.querySelectorAll(".period-tabs button").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        showToast(`${button.dataset.period} report selected`);
    });
});

const exportButton = document.getElementById("download-menu-toggle");
const exportMenu = document.getElementById("export-menu");
exportButton.addEventListener("click", () => {
    const open = exportMenu.hidden;
    exportMenu.hidden = !open;
    exportButton.setAttribute("aria-expanded", String(open));
});

exportMenu.addEventListener("click", (event) => {
    const button = event.target.closest("[data-export]");
    if (!button) return;
    const type = button.dataset.export;
    exportMenu.hidden = true;
    exportButton.setAttribute("aria-expanded", "false");

    if (type === "CSV") {
        const csv = "Category,Amount\\n" + categoryData.map((item) => `${item.name},${item.amount}`).join("\\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "rupeevo-financial-report.csv";
        link.click();
        URL.revokeObjectURL(link.href);
        showToast("CSV report downloaded");
    } else {
        window.print();
    }
});

document.getElementById("range-start").addEventListener("change", () => showToast("Custom date range applied"));
document.getElementById("range-end").addEventListener("change", () => showToast("Custom date range applied"));
document.getElementById("month-a").addEventListener("change", () => showToast("Month comparison updated"));
document.getElementById("month-b").addEventListener("change", () => showToast("Month comparison updated"));

document.getElementById("category-view-toggle").addEventListener("click", (event) => {
    event.currentTarget.textContent =
        event.currentTarget.textContent === "View details" ? "Hide details" : "View details";
    document.getElementById("category-legend").style.opacity =
        event.currentTarget.textContent === "Hide details" ? "0.45" : "1";
});

document.addEventListener("click", (event) => {
    if (!event.target.closest(".topbar-actions")) {
        exportMenu.hidden = true;
        exportButton.setAttribute("aria-expanded", "false");
    }
});

renderCategoryLegend();
renderIncomeExpense();
renderTrendChart();
renderRankings();
