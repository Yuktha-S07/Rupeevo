document.querySelectorAll("[data-profile-link]").forEach((button) => {
    button.addEventListener("click", () => window.location.href = "/profile");
});

document.querySelectorAll(".profile-button").forEach((button) => {
    if (!button.id || button.id === "profile-menu" || button.id === "settings-profile") {
        button.addEventListener("click", () => window.location.href = "/profile");
    }
});

document.querySelectorAll(".main-nav a").forEach((link) => {
    if (link.getAttribute("href") === "#") {
        const label = link.textContent.trim();
        const routes = {
            "Overview": "/overview",
            "Transactions": "/transactions",
            "Bank Accounts": "/",
            "Budgets": "/budgets",
            "Savings Goals": "/savings",
            "Recurring": "/recurring",
            "Smart Insights": "/insights",
            "Reports": "/reports"
        };
        if (routes[label]) link.setAttribute("href", routes[label]);
    }
});
