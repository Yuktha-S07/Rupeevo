(function () {
  const $ = (id) => document.getElementById(id);

  function showToast(id, message) {
    const toast = $(id);
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast[id]);
    showToast[id] = setTimeout(() => toast.classList.remove("visible"), 2600);
  }

  function setStatus(id, message, isError = false) {
    const status = $(id);
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", isError);
  }

  const profileForm = $("profileForm");
  if (profileForm) {
    const editableFields = ["profileMobile", "profileCity", "profileBio"];
    const editButton = $("editProfile");
    const actions = $("profileFormActions");
    let profile = null;

    function populateProfile(data) {
      profile = data;
      $("profileFullName").value = data.full_name || "";
      $("profileEmail").value = data.email || "";
      $("profileMobile").value = data.mobile || "";
      $("profileCity").value = data.city || "";
      $("profileBio").value = data.bio || "";
      const mobileSummary = $("profileMobileSummary");
      if (mobileSummary) mobileSummary.textContent = data.mobile || "Not added";
    }

    function setEditing(enabled) {
      editableFields.forEach((id) => { $(id).disabled = !enabled; });
      actions.hidden = !enabled;
      editButton.hidden = enabled;
    }

    editButton.addEventListener("click", () => {
      setEditing(true);
      $("profileMobile").focus();
    });

    $("cancelProfile").addEventListener("click", () => {
      if (profile) populateProfile(profile);
      setEditing(false);
      setStatus("profileStatus", "");
    });

    profileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const result = await window.RupeevoApi.put("/api/profile", {
          mobile: $("profileMobile").value.trim() || null,
          city: $("profileCity").value.trim() || null,
          bio: $("profileBio").value.trim() || null,
        });
        populateProfile(result.profile);
        setEditing(false);
        setStatus("profileStatus", "");
        showToast("profileToast", "Profile changes saved");
      } catch (_error) {
        setStatus("profileStatus", "Profile changes could not be saved. Check the details and try again.", true);
      }
    });

    window.RupeevoApi.get("/api/profile")
      .then((result) => populateProfile(result.profile))
      .catch(() => setStatus("profileStatus", "Profile details could not be loaded. Please try again later.", true));
  }

  const settingsForm = $("settingsForm");
  if (settingsForm) {
    function populateSettings(settings) {
      $("currency").value = settings.currency || "INR";
      $("weekStart").value = settings.week_start || "monday";
      $("dateFormat").value = settings.date_format || "DD MMM YYYY";
      $("theme").value = settings.theme || "light";
      const notifications = settings.notifications || {};
      $("budgetAlerts").checked = Boolean(notifications.budget_alerts);
      $("upcomingPayments").checked = Boolean(notifications.upcoming_payments);
      $("weeklySummary").checked = Boolean(notifications.weekly_summary);
    }

    settingsForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const result = await window.RupeevoApi.put("/api/settings", {
          currency: $("currency").value,
          week_start: $("weekStart").value,
          date_format: $("dateFormat").value,
          theme: $("theme").value,
          notifications: {
            budget_alerts: $("budgetAlerts").checked,
            upcoming_payments: $("upcomingPayments").checked,
            weekly_summary: $("weeklySummary").checked,
          },
        });
        populateSettings(result.settings);
        setStatus("settingsStatus", "");
        showToast("settingsToast", "Preferences saved");
      } catch (_error) {
        setStatus("settingsStatus", "Preferences could not be saved. Please check your selections.", true);
      }
    });

    window.RupeevoApi.get("/api/settings")
      .then((result) => populateSettings(result.settings))
      .catch(() => setStatus("settingsStatus", "Preferences could not be loaded. Please try again later.", true));
  }
})();
