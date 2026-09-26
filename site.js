const $ = (selector) => document.querySelector(selector);
const loginModal = $("#home-login-modal");
const consoleModal = $("#console-navigation-modal");
const loginError = $("#home-login-error");
let currentUser = null;

function setModal(modal, open) {
  if (!modal) return;
  modal.hidden = !open;
  document.body.style.overflow = document.querySelector(
    ".modal-backdrop:not([hidden])",
  )
    ? "hidden"
    : "";
  if (open) modal.querySelector(".modal-close")?.focus();
}

function showLoginError(message) {
  if (!loginError) return;
  loginError.replaceChildren(document.createTextNode(message + " "));
  const contact = document.createElement("a");
  contact.href = "https://zalo.me/g/metazvn";
  contact.target = "_blank";
  contact.rel = "noopener noreferrer";
  contact.textContent = "Liên hệ quản trị viên";
  loginError.append(contact);
}

function safeNext(value) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin &&
      ["/admin", "/admin-permissions"].includes(url.pathname)
      ? url.pathname + url.search
      : null;
  } catch {
    return null;
  }
}

function updateUser(user) {
  currentUser = user;
  const trigger = $("#profileTrigger");
  if (trigger) trigger.hidden = false;
  const loginButton = $("#home-login-btn");
  if (loginButton) loginButton.hidden = true;
  const compact = $("#home-user-email-compact");
  if (compact) compact.textContent = user.email || "Tài khoản";
  const avatar = $("#home-user-avatar");
  if (avatar) avatar.textContent = (user.email || "M").charAt(0).toUpperCase();
  const fullEmail = $("#home-user-email");
  if (fullEmail) fullEmail.textContent = user.email || "";
}

function openConsole() {
  if (!currentUser || !consoleModal) return;
  const keyCard = $("#nav-card-key-tool");
  const permissionCard = $("#nav-card-permissions");
  if (keyCard)
    keyCard.hidden =
      currentUser.role !== "super_admin" &&
      !(currentUser.permissions || []).length;
  if (permissionCard)
    permissionCard.hidden = currentUser.role !== "super_admin";
  setModal(consoleModal, true);
}

async function logout() {
  try {
    const response = await fetch("/api/auth/csrf-token", {
      credentials: "same-origin",
    });
    const data = await response.json();
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "x-csrf-token": data.csrfToken },
    });
  } finally {
    location.reload();
  }
}

async function initAuth() {
  $("#home-login-btn")?.addEventListener("click", () => {
    if (loginError) loginError.textContent = "";
    setModal(loginModal, true);
  });
  $("#profileTrigger")?.addEventListener("click", openConsole);
  $("#home-logout-btn")?.addEventListener("click", logout);
  $("#close-home-login")?.addEventListener("click", () =>
    setModal(loginModal, false),
  );
  $("#close-console-navigation")?.addEventListener("click", () =>
    setModal(consoleModal, false),
  );
  [loginModal, consoleModal].forEach((modal) =>
    modal?.addEventListener("click", (event) => {
      if (event.target === modal) setModal(modal, false);
    }),
  );
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setModal(loginModal, false);
      setModal(consoleModal, false);
    }
  });
  const params = new URLSearchParams(location.search);
  if (params.get("login") === "1") setModal(loginModal, true);

  try {
    const response = await fetch("/api/auth/session", {
      credentials: "same-origin",
    });
    if (response.ok) {
      const session = await response.json();
      if (session.success && session.user) updateUser(session.user);
    }
  } catch {
    /* Public pages remain available when the API is offline. */
  }

  if (!loginModal) return;
  try {
    const response = await fetch("/api/auth/google/client-id");
    const { clientId } = await response.json();
    if (!clientId) return;
    let checks = 0;
    const timer = setInterval(() => {
      if (!window.google?.accounts?.id) {
        if (++checks > 100) clearInterval(timer);
        return;
      }
      clearInterval(timer);
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async ({ credential }) => {
          try {
            const result = await fetch("/api/auth/google", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify({ credential }),
            });
            const data = await result.json();
            if (!result.ok || !data.success) {
              showLoginError(data.error || "Đăng nhập thất bại.");
              return;
            }
            updateUser(data.user);
            setModal(loginModal, false);
            const next = safeNext(params.get("next"));
            if (next) location.assign(next);
            else openConsole();
          } catch {
            showLoginError("Không thể kết nối đến hệ thống.");
          }
        },
      });
      const target = $("#google-home-signin-button");
      if (target)
        window.google.accounts.id.renderButton(target, {
          theme: "outline",
          size: "large",
          text: "signin_with",
          locale: "vi",
        });
    }, 100);
  } catch {
    /* Sign in may be unavailable without server configuration. */
  }
}

function initNavigation() {
  const menu = $("#siteNav");
  const toggle = $("#mobileToggle");
  toggle?.addEventListener("click", () => {
    const open = menu.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Đóng menu" : "Mở menu");
  });
  menu?.querySelectorAll("a").forEach((link) =>
    link.addEventListener("click", () => {
      menu.classList.remove("is-open");
      toggle?.setAttribute("aria-expanded", "false");
    }),
  );
  window.addEventListener(
    "scroll",
    () => $("#siteHeader")?.classList.toggle("is-scrolled", scrollY > 8),
    { passive: true },
  );
}

initNavigation();
initAuth();
