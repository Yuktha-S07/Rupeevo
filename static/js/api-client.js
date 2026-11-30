(function () {
  let csrfTokenPromise;

  async function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.content) {
      return meta.content;
    }

    if (!csrfTokenPromise) {
      csrfTokenPromise = fetch("/api/csrf", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.csrf_token) {
            throw new Error(data.error || "Unable to retrieve a CSRF token.");
          }
          return data.csrf_token;
        })
        .catch((error) => {
          csrfTokenPromise = null;
          throw error;
        });
    }
    return csrfTokenPromise;
  }

  async function request(method, url, body) {
    const headers = { Accept: "application/json" };
    const options = {
      method,
      credentials: "same-origin",
      headers,
    };

    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["X-CSRFToken"] = await getCsrfToken();
      options.body = JSON.stringify(body === undefined ? {} : body);
    }

    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "The request could not be completed.");
    }
    return data;
  }

  window.RupeevoApi = {
    get: (url) => request("GET", url),
    post: (url, body) => request("POST", url, body),
    put: (url, body) => request("PUT", url, body),
    del: (url) => request("DELETE", url),
  };
})();
