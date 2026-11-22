const passwordFields = document.querySelectorAll("[data-password-toggle]");

passwordFields.forEach((button) => {
    button.addEventListener("click", () => {
        const field = document.getElementById(button.dataset.passwordToggle);
        const showPassword = field.type === "password";

        field.type = showPassword ? "text" : "password";
        button.textContent = showPassword ? "Hide" : "Show";
        button.setAttribute(
            "aria-label",
            `${showPassword ? "Hide" : "Show"} ${button.dataset.passwordToggle.replace("_", " ")}`
        );
    });
});

const registrationForm = document.querySelector("form");
const password = document.getElementById("password");
const confirmPassword = document.getElementById("confirm_password");

function validatePasswordMatch() {
    if (confirmPassword.value && password.value !== confirmPassword.value) {
        confirmPassword.setCustomValidity("The passwords do not match.");
        return;
    }

    confirmPassword.setCustomValidity("");
}

password.addEventListener("input", validatePasswordMatch);
confirmPassword.addEventListener("input", validatePasswordMatch);
registrationForm.addEventListener("submit", validatePasswordMatch);
