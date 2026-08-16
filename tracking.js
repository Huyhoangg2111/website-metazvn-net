/**
 * TrackingBot Pro UI — Frontend logic (integrated)
 * Dark theme + Light theme, sidebar sheet nav, live console, stats grid, deep performance
 */
(function () {
  "use strict";

  var adminToken = "";

  async function ensureSession() {
    try {
      var res = await originalFetch("/api/auth/session");
      if (res.ok) return true;
    } catch (_) { }
    var redirectUrl = "/?login=1&next=" + encodeURIComponent("/tracking");
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      redirectUrl = "http://localhost:3000/?login=1&next=" + encodeURIComponent("/tracking");
    }
    location.href = redirectUrl;
    return false;
  }

  function getCsrfTokenFromCookie() {
    var match = document.cookie.match(/(?:^|; )metaz_csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  // Shadow window.fetch to prepend /api/admin/tracking prefix to all local API calls
  var originalFetch = window.fetch;
  var fetch = function (url, options) {
    if (typeof url === "string" && url.startsWith("/api/")) {
      url = "/api/admin/tracking" + url.substring(4);
    }
    options = options || {};
    options.headers = options.headers || {};
    var method = (options.method || "GET").toUpperCase();
    var safeMethods = ["GET", "HEAD", "OPTIONS"];
    if (safeMethods.indexOf(method) === -1) {
      var csrfToken = getCsrfTokenFromCookie();
      if (csrfToken) {
        if (options.headers instanceof Headers) {
          options.headers.set("X-CSRF-Token", csrfToken);
        } else {
          options.headers["X-CSRF-Token"] = csrfToken;
        }
      }
    }
    return originalFetch(url, options);
  };

  // Fetch CSRF token to initialize the cookie on load
  originalFetch("/api/auth/csrf-token").catch(function (err) {
    console.error("Failed to initialize CSRF:", err);
  });

  var socket = io({
    path: "/trackingbot/socket.io",
    withCredentials: true
  });

  socket.on("connect_error", function (err) {
    console.error("Socket connection error:", err.message);
    if (err.message && (err.message.indexOf("Unauthorized") !== -1 || err.message.indexOf("Forbidden") !== -1)) {
      var redirectUrl = "/?login=1&next=" + encodeURIComponent("/tracking");
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        redirectUrl = "http://localhost:3000/?login=1&next=" + encodeURIComponent("/tracking");
      }
      location.href = redirectUrl;
    }
  });

  var sheets = [];
  var runningKeys = new Set();
  var editMode = false;
  var allLogs = [];
  var sheetProgress = {};
  var lookupLogs = [];
  var codeResults = {};
  var timerStart = null;
  var timerInterval = null;
  var nextCronTime = null;
  var settingsLoaded = false;
  var syncingSettings = false;

  var $ = function (sel) { return document.querySelector(sel); };
  var getKey = function (s) { return s.spreadsheetId + "::" + s.sheetName; };
  var fmtTime = function (elapsed) {
    var h = String(Math.floor(elapsed / 3600)).padStart(2, "0");
    var m = String(Math.floor((elapsed % 3600) / 60)).padStart(2, "0");
    var s = String(elapsed % 60).padStart(2, "0");
    return h + ":" + m + ":" + s;
  };

  function emptyNode(message) {
    var el = document.createElement("div");
    el.className = "empty";
    el.textContent = message;
    return el;
  }

  function safeClassToken(value) {
    value = String(value || "");
    return /^[A-Za-z0-9_-]+$/.test(value) ? value : "";
  }

  var renderTimer = null;
  function raf(fn) {
    if (renderTimer) cancelAnimationFrame(renderTimer);
    renderTimer = requestAnimationFrame(fn);
  }

  function toast(msg) {
    var el = $("#toast"); if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._tid);
    el._tid = setTimeout(function () { el.classList.remove("show"); }, 2200);
  }

  async function secureFetch(url, options) {
    options = options || {};
    options.headers = options.headers || {};
    var res = await fetch(url, options);
    if (res.status === 401) {
      var redirectUrl = "/?login=1&next=" + encodeURIComponent("/tracking");
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        redirectUrl = "http://localhost:3000/?login=1&next=" + encodeURIComponent("/tracking");
      }
      location.href = redirectUrl;
      throw new Error("Unauthorized");
    }
    return res;
  }

  async function loadSession() {
    return await ensureSession();
  }

  window.logout = async function () {
    await originalFetch("/api/auth/logout", { method: "POST" }).catch(function () {});
    location.href = "/";
  };

  window.toggleTheme = function () {
    var root = document.documentElement;
    if (root.classList.contains("light")) {
      root.classList.remove("light");
      localStorage.setItem("tracking_theme", "dark");
    } else {
      root.classList.add("light");
      localStorage.setItem("tracking_theme", "light");
    }
  };

  // ── Sidebar sheet nav ──
  function renderSidebarNav() {
    var el = $("#sheetNav"); if (!el) return;
    el.textContent = "";
    if (!sheets.length) {
      el.appendChild(emptyNode("Chưa có sheet"));
      return;
    }
    sheets.forEach(function (s, i) {
      var key = getKey(s);
      var running = runningKeys.has(key);
      var display = s.label || s.sheetName || "Sheet " + (i + 1);
      var item = document.createElement("div");
      item.className = running ? "nav-item running" : "nav-item";
      var title = document.createElement("strong");
      title.textContent = display;
      var meta = document.createElement("span");
      meta.textContent = key;
      item.append(title, meta);
      el.appendChild(item);
    });
    var sheetCountEl = $("#sheetCount");
    if (sheetCountEl) sheetCountEl.textContent = sheets.length;
  }

  // ── Sheet card list ──
  function renderSheets() {
    var container = $("#sheetsList"); if (!container) return;
    var sheetCountEl = $("#sheetCount");
    if (sheetCountEl) sheetCountEl.textContent = sheets.length;
    container.textContent = "";
    if (!sheets.length) {
      container.appendChild(emptyNode("Chưa có sheet nào. Nhấn + Thêm Sheet."));
      container.classList.remove("edit-mode");
      return;
    }
    container.classList.toggle("edit-mode", editMode);
    sheets.forEach(function (s, i) {
      var key = getKey(s);
      var running = runningKeys.has(key);
      var display = s.label || s.sheetName || "Sheet " + (i + 1);

      var card = document.createElement("div");
      card.className = running ? "sheet-card running" : "sheet-card";
      card.dataset.index = String(i);

      var row = document.createElement("div");
      row.className = "sheet-row-main";

      var titleWrap = document.createElement("div");
      titleWrap.className = "sheet-title";
      var title = document.createElement("strong");
      title.textContent = display;
      titleWrap.appendChild(title);

      var actions = document.createElement("div");
      actions.className = "sheet-actions";

      var runButton = document.createElement("button");
      runButton.className = running ? "stop" : "start";
      runButton.title = running ? "Dừng" : "Chạy";
      runButton.textContent = running ? "\u23F9" : "\u25B6";

      var deleteButton = document.createElement("button");
      deleteButton.className = "delete";
      deleteButton.title = "Xóa";
      deleteButton.textContent = "\uD83D\uDDD1";

      actions.append(runButton, deleteButton);
      row.append(titleWrap, actions);
      card.appendChild(row);

      if (editMode) {
        var edit = document.createElement("div");
        edit.className = "sheet-edit";
        [
          ["Tên hiển thị", "label", s.label || ""],
          ["Spreadsheet ID", "spreadsheetId", s.spreadsheetId || ""],
          ["Sheet Name", "sheetName", s.sheetName || ""],
        ].forEach(function (field) {
          var input = document.createElement("input");
          input.className = "select";
          input.placeholder = field[0];
          input.dataset.field = field[1];
          input.value = field[2];
          edit.appendChild(input);
        });
        card.appendChild(edit);
      }

      container.appendChild(card);
    });
    renderSidebarNav();
  }

  // ── Live console ──
  function renderLiveLog() {
    var el = $("#liveLog"); if (!el) return;
    var filter = ($("#logFilter") ? $("#logFilter").value : "all") || "all";
    var filtered = filter === "all" ? allLogs : allLogs.filter(function (l) { return l.type === filter; });
    el.textContent = "";
    if (!filtered.length) {
      el.appendChild(emptyNode("Chưa có log"));
      return;
    }
    filtered.forEach(function (l) {
      var line = document.createElement("div");
      line.className = "log-line";
      var typeClass = safeClassToken(l.type);
      if (typeClass) line.classList.add(typeClass);
      line.textContent = String(l.msg || "");
      el.appendChild(line);
    });
    el.scrollTop = el.scrollHeight;
  }

  // ── Stats grid ──
  function renderGlobalStats() {
    var s = 0, h = 0, k = 0, t = 0, e = 0;
    for (var key in sheetProgress) {
      var p = sheetProgress[key];
      if (!p || !p.stats) continue;
      s += p.stats.thanhCong;
      h += p.stats.hoan;
      k += p.stats.khac;
      t += p.stats.ton || 0;
      e += p.stats.khongDuLieu;
    }
    $("#gsSuccess").textContent = s;
    $("#gsReturn").textContent = h;
    $("#gsOther").textContent = k;
    $("#gsTon").textContent = t;
    $("#gsNodata").textContent = e;
  }

  function updateGlobalStatus() {
    var badge = $("#statusBadge");
    var count = runningKeys.size;
    if (count > 0) {
      badge.classList.add("running");
      badge.childNodes[1] && (badge.childNodes[1].textContent = "Đang chạy " + count + " sheet");
    } else {
      badge.classList.remove("running");
      badge.childNodes[1] && (badge.childNodes[1].textContent = "Sẵn sàng");
    }
  }

  function updateRunTimer() {
    var el = $("#runTimer"); if (!el) return;
    if (runningKeys.size > 0) {
      if (!timerStart) timerStart = Date.now();
      if (!timerInterval) timerInterval = setInterval(function () {
        var elapsed = Math.floor((Date.now() - timerStart) / 1000);
        el.textContent = "\u23F1 " + fmtTime(elapsed);
      }, 1000);
    } else {
      if (timerInterval) { clearInterval(timerInterval); timerInterval = null; timerStart = null; }
      if (nextCronTime) {
        tickCronTimer();
      } else {
        el.textContent = "\u23ED Chờ lệnh";
      }
    }
  }

  function tickCronTimer() {
    var el = $("#runTimer"); if (!el || !nextCronTime) return;
    var diff = Math.floor((nextCronTime - Date.now()) / 1000);
    if (diff <= 0) { el.textContent = "\uD83D\uDE80 Sắp chạy..."; return; }
    var m = String(Math.floor(diff / 60)).padStart(2, "0");
    var s = String(diff % 60).padStart(2, "0");
    el.textContent = "\u23ED " + m + ":" + s;
  }

  // ── Sheet CRUD ──
  window.addSheet = function () {
    sheets.push({ label: "", spreadsheetId: "", sheetName: "" });
    if (!editMode) toggleEditMode();
    updateAll();
    localStorage.setItem("tracking_sheets", JSON.stringify(sheets));
  };
  window.removeSheet = function (i) { sheets.splice(i, 1); updateAll(); saveSheets(); };
  window.updateSheet = function (i, f, v) {
    sheets[i][f] = v;
    localStorage.setItem("tracking_sheets", JSON.stringify(sheets));
    if (!hasDraftSheets()) saveSheets();
  };
  window.toggleEditMode = function () {
    editMode = !editMode;
    var btn = $("#btnEditMode");
    if (btn) { btn.textContent = editMode ? "\u2705 Xong" : "\u270F\uFE0F Sửa"; btn.classList.toggle("active", editMode); }
    renderSheets();
  };

  async function saveSheets() {
    localStorage.setItem("tracking_sheets", JSON.stringify(sheets));
    var sheetsCache = sheets.filter(function (s) { return s.spreadsheetId.trim() && s.sheetName.trim(); });
    try {
      await secureFetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheetsCache: sheetsCache })
      });
    } catch (_) { }
  }

  async function loadSheetsFromStorage() {
    try {
      var res = await secureFetch("/api/sheets?t=" + Date.now());
      if (res.ok) {
        var data = await res.json();
        if (data && data.success && Array.isArray(data.sheets)) {
          sheets = data.sheets;
          localStorage.setItem("tracking_sheets", JSON.stringify(sheets));
          updateAll();
          return;
        }
      }
    } catch (_) { }
    var raw = localStorage.getItem("tracking_sheets");
    if (raw) { try { sheets = JSON.parse(raw); updateAll(); } catch (_) { } }
  }

  function hasDraftSheets() {
    return sheets.some(function (s) {
      return !s.spreadsheetId || !s.spreadsheetId.trim() || !s.sheetName || !s.sheetName.trim();
    });
  }

  function updateAll() { renderSheets(); renderGlobalStats(); }

  // ── Credentials ──
  window.openCredModal = function () { $("#credModal").classList.remove("hidden"); };
  window.closeCredModal = function (e) { if (e && e.target !== $("#credModal")) return; $("#credModal").classList.add("hidden"); };
  window.togglePaste = function () { $("#pasteArea").classList.toggle("hidden"); };

  async function loadCredentials() {
    try {
      var res = await secureFetch("/api/credentials/status");
      var d = await res.json();
      var info = $("#credInfo");
      if (d.configured) {
        if (info) info.textContent = d.info ? "\uD83D\uDCE7 " + d.info.client_email : "Đã cấu hình";
      } else {
        if (info) info.textContent = "\u26A0 Chưa cấu hình credentials";
      }
    } catch (_) { }
  }

  window.uploadCredFile = async function (e) {
    var file = e && e.target && e.target.files && e.target.files[0]; if (!file) return;
    var fd = new FormData(); fd.append("file", file);
    var res = await secureFetch("/api/credentials", { method: "POST", body: fd });
    var d = await res.json();
    if (d.success) { loadCredentials(); closeCredModal(); toast("Credentials đã cập nhật"); }
  };

  window.savePastedCred = async function () {
    var el = $("#credJson"); var json = el && el.value && el.value.trim(); if (!json) return;
    var res = await secureFetch("/api/credentials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ json: json }) });
    var d = await res.json();
    if (d.success) {
      loadCredentials();
      if (el) el.value = "";
      var pa = $("#pasteArea"); if (pa) pa.classList.add("hidden");
      closeCredModal();
      toast("Credentials đã lưu");
    }
  };

  // ── Settings ──
  window.openSettingsModal = async function () {
    await loadAppConfig();
    $("#settingsModal").classList.remove("hidden");
  };
  window.closeSettingsModal = function (e) { if (e && e.target !== $("#settingsModal")) return; $("#settingsModal").classList.add("hidden"); };

  async function loadAppConfig() {
    try {
      var res = await secureFetch("/api/settings");
      var d = await res.json();
      updateConfigUI(d);
    } catch (_) { }
  }

  function updateConfigUI(d) {
    syncingSettings = true;
    var c = $("#cronEnable"), i = $("#cronInterval"), m = $("#executionMode"), t = $("#sheetThreadCount");
    if (c) c.checked = !!d.cronEnabled;
    if (i) i.value = d.cronInterval || 30;
    if (m) m.value = d.executionMode || "concurrent";
    if (t) t.value = d.sheetThreads || 3;
    nextCronTime = d.nextRunTime || null;
    settingsLoaded = true;
    syncingSettings = false;
    updateRunTimer();
  }

  window.saveAppConfig = async function () {
    var modal = $("#settingsModal");
    if (syncingSettings || !settingsLoaded || !modal || modal.classList.contains("hidden")) return;
    var enabledEl = $("#cronEnable"); var enabled = enabledEl && enabledEl.checked;
    var intervalEl = $("#cronInterval"); var intervalMin = intervalEl && intervalEl.value;
    var modeEl = $("#executionMode"); var executionMode = modeEl && modeEl.value;
    var threadsEl = $("#sheetThreadCount"); var sheetThreads = threadsEl && threadsEl.value;
    var sheetsCache = sheets.filter(function (s) { return s.spreadsheetId.trim() && s.sheetName.trim(); });
    var res = await secureFetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: enabled, intervalMin: intervalMin, executionMode: executionMode, sheetThreads: sheetThreads, sheetsCache: sheetsCache }) });
    var d = await res.json();
    if (d.success) { updateConfigUI(d.settings); loadAppConfig(); }
  };

  // ── Lookup ──
  window.openLookupModal = function () { $("#lookupModal").classList.remove("hidden"); };
  window.closeLookupModal = function (e) { if (e && e.target !== $("#lookupModal")) return; $("#lookupModal").classList.add("hidden"); };
  window.clearLookupLog = function () { lookupLogs = []; renderLookupLog(); };

  function renderLookupLog() {
    var el = $("#lookupLogOutput"); if (!el) return;
    el.textContent = "";
    if (!lookupLogs.length) {
      el.appendChild(emptyNode("Chưa có log"));
      return;
    }
    lookupLogs.forEach(function (l) {
      var line = document.createElement("div");
      line.className = "log-line";
      var typeClass = safeClassToken(l.type);
      if (typeClass) line.classList.add(typeClass);
      line.textContent = String(l.msg || "");
      el.appendChild(line);
    });
    el.scrollTop = el.scrollHeight;
  }

  window.lookupAll = async function () {
    var ta = $("#lookupCodes"); var raw = ta && ta.value && ta.value.trim(); if (!raw) return;
    var codes = raw.split("\n").map(function (c) { return c.trim(); }).filter(Boolean);
    if (!codes.length) return;
    var validSheets = sheets.filter(function (s) { return s.spreadsheetId.trim() && s.sheetName.trim(); });
    if (!validSheets.length) return toast("Chưa có sheet nào!");

    lookupLogs = [];
    var btn = $("#btnLookupAll"); if (btn) { btn.disabled = true; btn.textContent = "\u23F3 Đang tra..."; }
    var threadsEl = $("#lookupThreads"); var maxParallel = parseInt(threadsEl && threadsEl.value) || 3;
    try {
      await secureFetch("/api/lookup-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes: codes, sheets: validSheets, maxParallel: maxParallel }) });
    } catch (_) { }
    if (btn) { btn.disabled = false; btn.textContent = "Tra cứu"; }
  };

  // ── Actions ──
  window.startAll = async function () {
    var valid = sheets.filter(function (s) { return s.spreadsheetId.trim() && s.sheetName.trim(); });
    if (!valid.length) return;
    await secureFetch("/api/start-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sheets: valid }) });
  };

  window.stopAll = async function () {
    await secureFetch("/api/stop-all", { method: "POST" });
  };

  window.startSheet = async function (i) {
    var s = sheets[i]; if (!s || !s.spreadsheetId || !s.spreadsheetId.trim() || !s.sheetName || !s.sheetName.trim()) return;
    var threadsEl = $("#sheetThreadCount"); var maxParallel = parseInt(threadsEl && threadsEl.value) || 3;
    await secureFetch("/api/start-sheet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spreadsheetId: s.spreadsheetId, sheetName: s.sheetName, label: s.label || s.sheetName, maxParallel: maxParallel }) });
  };

  window.stopSheet = async function (i) {
    var s = sheets[i]; if (!s) return;
    await secureFetch("/api/stop-sheet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spreadsheetId: s.spreadsheetId, sheetName: s.sheetName }) });
  };

  window.clearAllLogs = function () { allLogs = []; renderLiveLog(); };

  // ── Socket.IO ──
  socket.on("log", function (data) {
    allLogs.push({ msg: data.msg, type: data.type || "", sheetKey: data.sheetKey || "" });
    raf(renderLiveLog);
  });

  socket.on("sheet-status", function (data) {
    if (data.running) runningKeys.add(data.key); else runningKeys.delete(data.key);
    raf(function () { updateGlobalStatus(); updateRunTimer(); renderSheets(); renderGlobalStats(); });
  });

  socket.on("state-sync", function (data) {
    data = data || {};
    runningKeys = new Set(Object.keys(data.running || {}));
    allLogs = Array.isArray(data.logs) ? data.logs.map(function (l) {
      return { msg: l.msg, type: l.type || "", sheetKey: l.sheetKey || "" };
    }) : [];
    sheetProgress = data.sheetProgress || {};
    if (data.settings) updateConfigUI(data.settings);
    updateGlobalStatus();
    updateRunTimer();
    renderSheets();
    renderGlobalStats();
    renderLiveLog();
  });

  socket.on("init-status", function (data) {
    runningKeys = new Set(Object.keys(data.running || {}));
    updateGlobalStatus(); renderSheets(); renderGlobalStats();
  });

  socket.on("sheet-progress", function (data) {
    sheetProgress[data.key] = { current: data.current, total: data.total, stats: data.stats };
    raf(function () { renderSheets(); renderGlobalStats(); });
  });

  socket.on("lookup-log", function (data) {
    lookupLogs.push({ msg: data.msg, type: data.type || "" });
    renderLookupLog();
  });

  socket.on("lookup-done", function () {
    var btn = $("#btnLookupAll"); if (btn) { btn.disabled = false; btn.textContent = "Tra cứu"; }
  });

  socket.on("settings-updated", function (data) { updateConfigUI(data); });
  socket.on("sheets-updated", function () {
    if (editMode && hasDraftSheets()) return;
    loadSheetsFromStorage();
  });

  socket.on("code-result", function (data) {
    var key = data.key;
    if (!codeResults[key]) codeResults[key] = { thanhCong: [], hoan: [], khac: [], ton: [], loi: [] };
    if (codeResults[key][data.status]) codeResults[key][data.status].push({ code: data.code, carrier: data.carrier });
  });

  // ── Init ──
  document.addEventListener("DOMContentLoaded", function () {
    var savedTheme = localStorage.getItem("tracking_theme");
    if (savedTheme === "light") document.documentElement.classList.add("light");
    else document.documentElement.classList.remove("light");

    loadSession().then(function (ok) {
      if (ok === false) return;
      loadCredentials();
      loadAppConfig();
      loadSheetsFromStorage();
    });

    // Wire up static DOM event listeners
    var btnStartAll = document.querySelector(".sidebar .side-actions button:nth-child(1)");
    if (btnStartAll) btnStartAll.addEventListener("click", window.startAll);
    
    var btnStopAll = document.querySelector(".sidebar .side-actions button:nth-child(2)");
    if (btnStopAll) btnStopAll.addEventListener("click", window.stopAll);

    var sidebarButtons = document.querySelectorAll(".sidebar-footer button");
    if (sidebarButtons.length >= 4) {
      sidebarButtons[0].addEventListener("click", window.openCredModal);
      sidebarButtons[1].addEventListener("click", window.openSettingsModal);
      sidebarButtons[2].addEventListener("click", window.toggleTheme);
      sidebarButtons[3].addEventListener("click", window.logout);
    }

    var btnLogoutTopbar = document.querySelector(".topbar-right button.logout-btn");
    if (btnLogoutTopbar) btnLogoutTopbar.addEventListener("click", window.logout);

    var btnLookupAll = document.getElementById("btnLookupAll");
    if (btnLookupAll) btnLookupAll.addEventListener("click", window.lookupAll);

    var btnClearLookupLog = document.querySelector(".lookup-toolbar button.soft-btn");
    if (btnClearLookupLog) btnClearLookupLog.addEventListener("click", window.clearLookupLog);

    var btnEditMode = document.getElementById("btnEditMode");
    if (btnEditMode) btnEditMode.addEventListener("click", window.toggleEditMode);

    var btnAddSheet = document.querySelector(".panel.sheets-panel .panel-actions button.primary-small");
    if (btnAddSheet) btnAddSheet.addEventListener("click", window.addSheet);

    var logFilter = document.getElementById("logFilter");
    if (logFilter) logFilter.addEventListener("change", renderLiveLog);

    var btnClearAllLogs = document.querySelector(".panel.live-panel .panel-actions button.soft-btn");
    if (btnClearAllLogs) btnClearAllLogs.addEventListener("click", window.clearAllLogs);

    var credModal = document.getElementById("credModal");
    if (credModal) {
      credModal.addEventListener("click", function (e) {
        if (e.target === credModal) window.closeCredModal();
      });
      var btnCloseCred = credModal.querySelector(".modal-head button");
      if (btnCloseCred) btnCloseCred.addEventListener("click", window.closeCredModal);
    }

    var btnTogglePaste = document.querySelector(".cred-row button.soft-btn");
    if (btnTogglePaste) btnTogglePaste.addEventListener("click", window.togglePaste);

    var btnSavePastedCred = document.querySelector("#pasteArea button.primary-small");
    if (btnSavePastedCred) btnSavePastedCred.addEventListener("click", window.savePastedCred);

    var settingsModal = document.getElementById("settingsModal");
    if (settingsModal) {
      settingsModal.addEventListener("click", function (e) {
        if (e.target === settingsModal) window.closeSettingsModal();
      });
      var btnCloseSettings = settingsModal.querySelector(".modal-head button");
      if (btnCloseSettings) btnCloseSettings.addEventListener("click", window.closeSettingsModal);
    }

    var cronEnable = document.getElementById("cronEnable");
    if (cronEnable) cronEnable.addEventListener("change", window.saveAppConfig);

    var cronInterval = document.getElementById("cronInterval");
    if (cronInterval) cronInterval.addEventListener("change", window.saveAppConfig);

    var executionMode = document.getElementById("executionMode");
    if (executionMode) executionMode.addEventListener("change", window.saveAppConfig);

    var sheetThreadCount = document.getElementById("sheetThreadCount");
    if (sheetThreadCount) sheetThreadCount.addEventListener("change", window.saveAppConfig);

    // Event delegation for dynamic sheet cards
    var sheetsList = document.getElementById("sheetsList");
    if (sheetsList) {
      sheetsList.addEventListener("click", function (e) {
        var btn = e.target.closest("button");
        if (!btn) return;
        var card = btn.closest(".sheet-card");
        if (!card) return;
        var index = parseInt(card.dataset.index);
        if (isNaN(index)) return;

        if (btn.classList.contains("stop")) {
          window.stopSheet(index);
        } else if (btn.classList.contains("delete")) {
          window.removeSheet(index);
        } else {
          window.startSheet(index);
        }
      });

      sheetsList.addEventListener("change", function (e) {
        var input = e.target.closest("input");
        if (!input) return;
        var card = input.closest(".sheet-card");
        if (!card) return;
        var index = parseInt(card.dataset.index);
        if (isNaN(index)) return;
        var field = input.dataset.field;
        if (!field) return;

        window.updateSheet(index, field, input.value);
      });
    }

    var fileInput = $("#credFile");
    if (fileInput) fileInput.addEventListener("change", window.uploadCredFile);

    setInterval(function () { if (runningKeys.size === 0 && nextCronTime) tickCronTimer(); }, 1000);
  });
})();
