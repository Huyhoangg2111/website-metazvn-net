import './style.css';

let adminToken = '';
let currentUser = null;
let cachedLicenses = [];
let cachedProducts = [];
let cachedManagers = [];
let cachedStats = [];

function getCsrfTokenFromCookie() {
  const match = document.cookie.match(/(?:^|; )metaz_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : '';
}

// API Helper wrapper
async function apiCall(endpoint, method = 'GET', body = null) {
  const headers = {};
  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  // Double-submit CSRF protection
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (!safeMethods.includes(method.toUpperCase())) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
  }

  const options = {
    method,
    headers,
  };
  if (body) {
    options.body = JSON.stringify(body);
  }

  const response = await fetch(endpoint, options);
  
  if (response.status === 401) {
    logout();
    throw new Error('Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Lỗi hệ thống (HTTP ${response.status})`);
  }
  return data;
}

// Google OAuth Login Initializer
async function initGoogleOAuth() {
  try {
    const res = await fetch('/api/auth/google/client-id');
    const { clientId } = await res.json();

    if (!clientId) {
      console.warn('[META Z Auth] Google Client ID is not configured. Google Sign-In won\'t initialize.');
      showAuthError('Cảnh báo: GOOGLE_CLIENT_ID chưa được cấu hình ở file .env của Server.');
      return;
    }

    window.onload = function () {
      google.accounts.id.initialize({
        client_id: clientId,
        callback: handleCredentialResponse
      });
      google.accounts.id.renderButton(
        document.getElementById("google-signin-button"),
        { theme: "filled_blue", size: "large", text: "signin_with" }
      );
    };
  } catch (error) {
    console.error('Failed to load Google Client ID:', error);
    showAuthError('Không thể tải cấu hình Google Sign-In từ server.');
  }
}

// Google login callback
async function handleCredentialResponse(response) {
  const errorMsg = document.getElementById('auth-error-msg');
  if (errorMsg) errorMsg.textContent = '';

  try {
    const resData = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    });
    
    const data = await resData.json();
    if (data.success) {
      initDashboard();
    } else {
      showAuthError(data.error || 'Tài khoản không được phép truy cập');
    }
  } catch (err) {
    showAuthError('Lỗi kết nối máy chủ xác thực: ' + err.message);
  }
}

function showAuthError(msg) {
  const errorMsg = document.getElementById('auth-error-msg');
  if (errorMsg) {
    errorMsg.textContent = msg;
  }
}

// Logout session
function logout() {
  adminToken = '';
  currentUser = null;
  fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  document.getElementById('auth-panel').style.display = 'flex';
  document.getElementById('admin-workspace').style.display = 'none';
  document.getElementById('user-profile-header').style.display = 'none';
}

// Dashboard Tabs Switcher
function initTabNavigation() {
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabName = btn.dataset.tab;
      
      tabButtons.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));

      btn.classList.add('active');
      document.getElementById(`tab-${tabName}`).classList.add('active');

      // Refresh data of the active tab
      refreshTabData(tabName);
    });
  });
}

function refreshTabData(tabName) {
  if (tabName === 'licenses') {
    loadStats();
    loadLicenses();
  } else if (tabName === 'autoinbox-stats') {
    loadAutoInboxStats();
  } else if (tabName === 'download-links') {
    loadDownloadLinks();
  }
}

// Initial dashboard loader on success login
async function initDashboard() {
  try {
    const res = await apiCall('/api/admin/me');
    if (res.success) {
      currentUser = res.user;
      
      // Update User display
      document.getElementById('user-email-display').textContent = currentUser.email;
      document.getElementById('user-role-display').textContent = 
        currentUser.role === 'super_admin' ? 'Super Admin' : 'Manager';
      
      // Show Phân quyền shortcut button for Super Admin
      const btnPerms = document.getElementById('btn-goto-permissions');
      if (btnPerms && currentUser.role === 'super_admin') {
        btnPerms.style.display = 'inline-flex';
      }

      // Show Cấu hình Tải Tool tab button for Super Admin
      const tabDownloadLinks = document.getElementById('tab-btn-download-links');
      if (tabDownloadLinks && currentUser.role === 'super_admin') {
        tabDownloadLinks.style.display = 'inline-flex';
      }

      document.getElementById('auth-panel').style.display = 'none';
      document.getElementById('admin-workspace').style.display = 'block';
      document.getElementById('user-profile-header').style.display = 'flex';

      await loadProductsListOptions();
      loadStats();
      loadLicenses();
    }
  } catch (error) {
    console.error('Initialize dashboard failed:', error);
    logout();
  }
}

// ----------------------------------------------------
// LICENSES MANAGEMENT TAB LOGIC
// ----------------------------------------------------

async function loadProductsListOptions() {
  try {
    const res = await apiCall('/api/admin/products');
    if (res.success) {
      cachedProducts = res.data;
      
      // Populate filters and forms
      const selectCreate = document.getElementById('create-key-product');
      const selectFilter = document.getElementById('filter-key-product');
      
      if (selectCreate) {
        selectCreate.textContent = '';
        res.data.forEach(p => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `${p.name} (${p.code})`;
          selectCreate.appendChild(opt);
        });
      }

      if (selectFilter) {
        selectFilter.textContent = '';
        const optAll = document.createElement('option');
        optAll.value = 'all';
        optAll.textContent = 'Tất cả sản phẩm';
        selectFilter.appendChild(optAll);
        res.data.forEach(p => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.name;
          selectFilter.appendChild(opt);
        });
      }

      // Checkbox list in Managers tab
      const checkboxes = document.getElementById('manager-products-checkboxes');
      if (checkboxes) {
        checkboxes.textContent = '';
        res.data.forEach(p => {
          const label = document.createElement('label');
          label.className = 'checkbox-item';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.name = 'manager-product';
          input.value = p.id;
          const span = document.createElement('span');
          span.textContent = `${p.name} (${p.code})`;
          label.appendChild(input);
          label.appendChild(span);
          checkboxes.appendChild(label);
        });
      }
    }
  } catch (err) {
    console.error('Failed to load products list:', err);
  }
}

async function loadStats() {
  try {
    const res = await apiCall('/api/admin/stats');
    if (res.success) {
      const { total, active, bound, blocked } = res.stats;
      document.getElementById('stat-total').textContent = total;
      document.getElementById('stat-active').textContent = active;
      document.getElementById('stat-bound').textContent = bound;
      document.getElementById('stat-blocked').textContent = blocked;
    }
  } catch (err) {
    console.error('Failed to load stats:', err);
  }
}

async function loadLicenses() {
  const tbody = document.getElementById('licenses-table-body');
  try {
    const res = await apiCall('/api/admin/list');
    if (res.success) {
      cachedLicenses = res.data;
      renderLicenses(res.data);
    }
  } catch (err) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.textAlign = 'center';
    td.style.color = '#f43f5e';
    td.textContent = `Lỗi tải dữ liệu: ${err.message}`;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function renderLicenses(licenses) {
  const tbody = document.getElementById('licenses-table-body');
  
  if (licenses.length === 0) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.textAlign = 'center';
    td.style.color = 'var(--text-muted)';
    td.textContent = 'Không tìm thấy key nào phù hợp.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  tbody.textContent = '';
  const now = Math.floor(Date.now() / 1000);

  licenses.forEach(item => {
    const tr = document.createElement('tr');
    
    // Product Cell
    const tdProduct = document.createElement('td');
    const spanName = document.createElement('span');
    spanName.style.fontWeight = '700';
    spanName.textContent = item.product_name;
    const spanCode = document.createElement('span');
    spanCode.style.fontSize = '10px';
    spanCode.style.color = 'var(--text-muted)';
    spanCode.textContent = ` (${item.product_code})`;
    tdProduct.appendChild(spanName);
    tdProduct.appendChild(spanCode);
    tr.appendChild(tdProduct);

    // Key Cell
    const tdKey = document.createElement('td');
    const spanKey = document.createElement('span');
    spanKey.className = 'code-box';
    spanKey.textContent = item.license_key;
    tdKey.appendChild(spanKey);
    tr.appendChild(tdKey);

    // Customer/Note Cell
    const tdNote = document.createElement('td');
    tdNote.textContent = item.note || '-';
    tr.appendChild(tdNote);

    // Expiry Cell
    const tdExpiry = document.createElement('td');
    const expDate = new Date(item.expiry_date * 1000);
    tdExpiry.textContent = expDate.toLocaleDateString('vi-VN') + ' ' + expDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    tr.appendChild(tdExpiry);

    // Status Cell
    const tdStatus = document.createElement('td');
    const spanStatus = document.createElement('span');
    if (item.status === 'blocked') {
      spanStatus.className = 'status-badge status-blocked';
      spanStatus.textContent = 'Bị khóa';
    } else if (item.expiry_date < now) {
      spanStatus.className = 'status-badge status-expired';
      spanStatus.textContent = 'Hết hạn';
    } else {
      spanStatus.className = 'status-badge status-active';
      spanStatus.textContent = 'Hoạt động';
    }
    tdStatus.appendChild(spanStatus);
    tr.appendChild(tdStatus);

    // UUID Cell
    const tdUuid = document.createElement('td');
    if (item.machine_uuid) {
      const spanUuid = document.createElement('span');
      spanUuid.className = 'uuid-box';
      spanUuid.textContent = item.machine_uuid;
      tdUuid.appendChild(spanUuid);
    } else {
      const spanEmpty = document.createElement('span');
      spanEmpty.style.color = 'var(--text-muted)';
      spanEmpty.style.fontStyle = 'italic';
      spanEmpty.textContent = 'Chưa kích hoạt (Trống)';
      tdUuid.appendChild(spanEmpty);
    }
    tr.appendChild(tdUuid);

    // Action buttons cell
    const tdActions = document.createElement('td');
    tdActions.style.textAlign = 'right';
    
    const actionGroup = document.createElement('div');
    actionGroup.className = 'action-group';
    actionGroup.style.justifyContent = 'flex-end';

    // 1. Reset UUID Button
    if (item.machine_uuid) {
      const btnReset = document.createElement('button');
      btnReset.className = 'btn-action btn-action-outline';
      btnReset.textContent = 'Reset UUID';
      btnReset.title = 'Xóa thiết bị để kích hoạt máy tính khác';
      btnReset.onclick = () => handleLicenseAction('reset-uuid', item.license_key);
      actionGroup.appendChild(btnReset);
    }

    // 2. Extend Quick 30 Days Button
    const btnExtend = document.createElement('button');
    btnExtend.className = 'btn-action btn-action-success';
    btnExtend.textContent = '+30d';
    btnExtend.title = 'Gia hạn thêm 30 ngày';
    btnExtend.onclick = () => handleLicenseExtend(item.license_key, 30);
    actionGroup.appendChild(btnExtend);

    // 3. Block/Unblock Button
    const btnBlock = document.createElement('button');
    btnBlock.className = item.status === 'blocked' ? 'btn-action btn-action-success' : 'btn-action btn-action-warning';
    btnBlock.textContent = item.status === 'blocked' ? 'Mở Khóa' : 'Khóa';
    btnBlock.onclick = () => handleLicenseAction(item.status === 'blocked' ? 'unblock' : 'block', item.license_key);
    actionGroup.appendChild(btnBlock);

    // 4. Delete Button
    const btnDel = document.createElement('button');
    btnDel.className = 'btn-action btn-action-danger';
    btnDel.textContent = 'Xóa';
    btnDel.onclick = () => {
      if (confirm(`Bạn có chắc chắn muốn xóa Key ${item.license_key}?`)) {
        handleLicenseAction('delete', item.license_key);
      }
    };
    actionGroup.appendChild(btnDel);

    tdActions.appendChild(actionGroup);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });
}

// Handle common actions (block, unblock, reset-uuid, delete)
async function handleLicenseAction(endpoint, key) {
  try {
    const res = await apiCall(`/api/admin/${endpoint}`, 'POST', { key });
    if (res.success) {
      loadStats();
      loadLicenses();
    }
  } catch (err) {
    alert(`Lỗi thực thi action: ${err.message}`);
  }
}

// Extend license key API
async function handleLicenseExtend(key, days) {
  try {
    const res = await apiCall('/api/admin/extend', 'POST', { key, days });
    if (res.success) {
      loadStats();
      loadLicenses();
    }
  } catch (err) {
    alert(`Gia hạn thất bại: ${err.message}`);
  }
}

// Filter and Search license keys locally
function filterAndSearchLicenses() {
  const productFilter = document.getElementById('filter-key-product').value;
  const searchVal = document.getElementById('search-key-input').value.toLowerCase().trim();

  let filtered = cachedLicenses;

  if (productFilter !== 'all') {
    filtered = filtered.filter(item => item.product_id === parseInt(productFilter));
  }

  if (searchVal) {
    filtered = filtered.filter(item => 
      item.license_key.toLowerCase().includes(searchVal) ||
      (item.note && item.note.toLowerCase().includes(searchVal)) ||
      (item.machine_uuid && item.machine_uuid.toLowerCase().includes(searchVal))
    );
  }

  renderLicenses(filtered);
}

// Create new license key trigger
async function handleCreateLicenseSubmit() {
  const productId = document.getElementById('create-key-product').value;
  const days = document.getElementById('create-key-days').value;
  const note = document.getElementById('create-key-note').value;
  const submitBtn = document.getElementById('create-key-submit');
  const successBox = document.getElementById('create-key-success-box');
  const resultText = document.getElementById('create-key-result-text');

  if (!productId) return alert('Vui lòng chọn sản phẩm');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang tạo key...';
  successBox.style.display = 'none';

  try {
    const res = await apiCall('/api/admin/create', 'POST', { product_id: productId, days, note });
    if (res.success) {
      successBox.style.display = 'block';
      resultText.textContent = res.key;
      document.getElementById('create-key-note').value = ''; // Clear notes
      loadStats();
      loadLicenses();
    }
  } catch (err) {
    alert(`Lỗi tạo key: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Tạo Key Bản Quyền';
  }
}

// ----------------------------------------------------
// AUTO INBOX STATISTICS LOGIC
// ----------------------------------------------------

async function loadAutoInboxStats() {
  const tbody = document.getElementById('stats-table-body');
  try {
    const res = await apiCall('/api/admin/autoinbox-stats');
    if (res.success) {
      cachedStats = res.data;
      renderAutoInboxStats(res.data);
    }
  } catch (err) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.style.textAlign = 'center';
    td.style.color = '#f43f5e';
    td.textContent = `Lỗi tải dữ liệu: ${err.message}`;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function renderAutoInboxStats(stats) {
  const tbody = document.getElementById('stats-table-body');
  
  if (stats.length === 0) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.style.textAlign = 'center';
    td.style.color = 'var(--text-muted)';
    td.textContent = 'Không có dữ liệu thống kê nào.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  tbody.textContent = '';
  stats.forEach(item => {
    const tr = document.createElement('tr');

    // Run Date
    const tdDate = document.createElement('td');
    let displayDate = item.run_date;
    try {
      const parts = item.run_date.split('-');
      if (parts.length === 3) {
        displayDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
    } catch(e) {}
    tdDate.textContent = displayDate;
    tr.appendChild(tdDate);

    // Customer Note
    const tdCustomer = document.createElement('td');
    tdCustomer.textContent = item.customer_note || '-';
    tr.appendChild(tdCustomer);

    // License Key
    const tdKey = document.createElement('td');
    const spanKey = document.createElement('span');
    spanKey.className = 'code-box';
    spanKey.textContent = item.license_key;
    tdKey.appendChild(spanKey);
    tr.appendChild(tdKey);

    // Fanpage
    const tdPage = document.createElement('td');
    if (item.fanpage_link) {
      const a = document.createElement('a');
      a.href = item.fanpage_link;
      a.target = '_blank';
      a.style.color = 'var(--accent-cyan)';
      a.style.textDecoration = 'none';
      a.style.fontWeight = '600';
      a.textContent = item.fanpage_name || 'Link';
      tdPage.appendChild(a);
    } else {
      tdPage.textContent = item.fanpage_name || '-';
    }
    tr.appendChild(tdPage);

    // Total scanned customers
    const tdTotal = document.createElement('td');
    tdTotal.style.textAlign = 'center';
    tdTotal.style.fontWeight = '600';
    tdTotal.textContent = item.total_customers;
    tr.appendChild(tdTotal);

    // Sent success quantity + percentage
    const tdSuccess = document.createElement('td');
    tdSuccess.style.textAlign = 'center';
    const rate = item.total_customers > 0 ? Math.round((item.sent_success / item.total_customers) * 100) : 0;
    
    const spanSuccess = document.createElement('span');
    spanSuccess.style.fontWeight = '700';
    spanSuccess.style.color = '#10b981';
    spanSuccess.textContent = item.sent_success;
    
    const spanRate = document.createElement('span');
    spanRate.style.fontSize = '11px';
    spanRate.style.color = 'var(--text-muted)';
    spanRate.style.marginLeft = '4px';
    spanRate.textContent = `(${rate}%)`;
    
    tdSuccess.appendChild(spanSuccess);
    tdSuccess.appendChild(spanRate);
    tr.appendChild(tdSuccess);

    // Content (Text & Media)
    const tdContent = document.createElement('td');
    tdContent.style.maxWidth = '250px';
    
    const divText = document.createElement('div');
    divText.style.overflow = 'hidden';
    divText.style.textOverflow = 'ellipsis';
    divText.style.whiteSpace = 'nowrap';
    divText.textContent = item.message_content || '-';
    divText.title = item.message_content || '';
    tdContent.appendChild(divText);
    
    if (item.media_content) {
      const divMedia = document.createElement('div');
      divMedia.style.fontSize = '10px';
      divMedia.style.color = 'var(--accent-pink)';
      divMedia.style.marginTop = '2px';
      divMedia.textContent = `📂 ${item.media_content}`;
      divMedia.title = item.media_content;
      tdContent.appendChild(divMedia);
    }
    tr.appendChild(tdContent);

    // Actions
    const tdActions = document.createElement('td');
    tdActions.style.textAlign = 'right';
    
    const btnDel = document.createElement('button');
    btnDel.className = 'btn-action btn-action-danger';
    btnDel.textContent = 'Xóa';
    btnDel.onclick = () => {
      if (confirm('Bạn có chắc chắn muốn xóa dòng thống kê này?')) {
        deleteAutoInboxStat(item.id);
      }
    };
    tdActions.appendChild(btnDel);
    tr.appendChild(tdActions);

    tbody.appendChild(tr);
  });
}

async function deleteAutoInboxStat(id) {
  try {
    const res = await apiCall('/api/admin/autoinbox-stats/delete', 'POST', { id });
    if (res.success) {
      loadAutoInboxStats();
    }
  } catch (err) {
    alert(`Lỗi xóa thống kê: ${err.message}`);
  }
}

function filterAndSearchStats() {
  const dateFilter = document.getElementById('stat-filter-date').value;
  const searchVal = document.getElementById('stat-search-input').value.toLowerCase().trim();

  let filtered = cachedStats;

  if (dateFilter) {
    filtered = filtered.filter(item => item.run_date === dateFilter);
  }

  if (searchVal) {
    filtered = filtered.filter(item => 
      item.license_key.toLowerCase().includes(searchVal) ||
      (item.customer_note && item.customer_note.toLowerCase().includes(searchVal)) ||
      (item.fanpage_name && item.fanpage_name.toLowerCase().includes(searchVal)) ||
      (item.message_content && item.message_content.toLowerCase().includes(searchVal)) ||
      (item.media_content && item.media_content.toLowerCase().includes(searchVal))
    );
  }

  renderAutoInboxStats(filtered);
}

// ----------------------------------------------------
// INITIALIZATION AND EVENT LISTENERS
// ----------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  // Fetch CSRF token to initialize the cookie
  fetch('/api/auth/csrf-token').catch(err => console.error('Failed to initialize CSRF:', err));

  // Tab Switching
  initTabNavigation();

  // Load Google Authentication API client ID dynamically
  initGoogleOAuth();

  // Handle manual Logout
  const logOutBtn = document.getElementById('logout-btn');
  if (logOutBtn) logOutBtn.addEventListener('click', logout);

  // Trigger Dashboard initialization if token already exists
  initDashboard();

  // --- Licenses Tab events ---
  const filterSelect = document.getElementById('filter-key-product');
  if (filterSelect) filterSelect.addEventListener('change', filterAndSearchLicenses);
  
  const searchInput = document.getElementById('search-key-input');
  if (searchInput) searchInput.addEventListener('input', filterAndSearchLicenses);

  const createKeyBtn = document.getElementById('create-key-submit');
  if (createKeyBtn) createKeyBtn.addEventListener('click', handleCreateLicenseSubmit);

  // --- Statistics Tab events ---
  const statFilterDate = document.getElementById('stat-filter-date');
  if (statFilterDate) statFilterDate.addEventListener('change', filterAndSearchStats);
  
  const statSearchInput = document.getElementById('stat-search-input');
  if (statSearchInput) statSearchInput.addEventListener('input', filterAndSearchStats);

  const statReloadBtn = document.getElementById('stat-reload-btn');
  if (statReloadBtn) statReloadBtn.addEventListener('click', loadAutoInboxStats);

  // --- Download Links Tab events ---
  const saveLinksBtn = document.getElementById('save-download-links-btn');
  if (saveLinksBtn) saveLinksBtn.addEventListener('click', handleSaveDownloadLinks);
});

let cachedDownloadLinks = [];

async function loadDownloadLinks() {
  const container = document.getElementById('download-links-container');
  try {
    container.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 40px; grid-column: 1/-1;">Đang tải cấu hình...</div>';
    const res = await apiCall('/api/admin/download-links');
    if (res.success) {
      cachedDownloadLinks = res.links;
      renderDownloadLinks(res.links);
    } else {
      container.innerHTML = `<div style="text-align: center; color: #f43f5e; padding: 40px; grid-column: 1/-1;">Lỗi: ${res.error}</div>`;
    }
  } catch (err) {
    container.innerHTML = `<div style="text-align: center; color: #f43f5e; padding: 40px; grid-column: 1/-1;">Lỗi kết nối: ${err.message}</div>`;
  }
}

function renderDownloadLinks(links) {
  const container = document.getElementById('download-links-container');
  container.innerHTML = '';
  
  links.forEach(item => {
    const card = document.createElement('div');
    card.className = 'stats-card';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.gap = '12px';
    card.style.padding = '20px';
    card.style.background = 'rgba(255, 255, 255, 0.03)';
    card.style.border = '1px solid var(--border-card)';
    card.style.borderRadius = '16px';

    card.innerHTML = `
      <div style="font-weight: 800; color: var(--accent-neon); font-size: 15px; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 8px;">
        ${item.product_name}
      </div>
      <div style="display: flex; gap: 10px;">
        <div style="flex: 1;">
          <label style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px; display: block;">Phiên bản</label>
          <input type="text" class="form-input" data-key="${item.product_key}" data-field="version" value="${item.version || ''}" style="width: 100%; padding: 6px 10px; font-size: 13px;" />
        </div>
        <div style="flex: 1;">
          <label style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px; display: block;">Dung lượng</label>
          <input type="text" class="form-input" data-key="${item.product_key}" data-field="file_size" value="${item.file_size || ''}" style="width: 100%; padding: 6px 10px; font-size: 13px;" />
        </div>
      </div>
      <div>
        <label style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px; display: block;">Cập nhật gần nhất</label>
        <input type="text" class="form-input" data-key="${item.product_key}" data-field="updated_date" value="${item.updated_date || ''}" style="width: 100%; padding: 6px 10px; font-size: 13px;" />
      </div>
      <div>
        <label style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px; display: block;">Đường dẫn tải xuống (Download URL)</label>
        <input type="text" class="form-input" data-key="${item.product_key}" data-field="download_url" value="${item.download_url || ''}" style="width: 100%; padding: 6px 10px; font-size: 13px; font-family: monospace;" />
      </div>
    `;
    container.appendChild(card);
  });
}

function convertGoogleDriveLink(url) {
  if (!url) return '';
  url = url.trim();
  
  // Pattern 1: /file/d/FILE_ID/...
  const fileDMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileDMatch && fileDMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${fileDMatch[1]}`;
  }
  
  // Pattern 2: id=FILE_ID
  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1] && url.includes('drive.google.com')) {
    return `https://drive.google.com/uc?export=download&id=${idMatch[1]}`;
  }
  
  return url;
}

async function handleSaveDownloadLinks() {
  const container = document.getElementById('download-links-container');
  const saveBtn = document.getElementById('save-download-links-btn');
  const inputs = container.querySelectorAll('input.form-input');
  
  // Group input values by product_key
  const linksData = {};
  inputs.forEach(input => {
    const key = input.dataset.key;
    const field = input.dataset.field;
    if (!linksData[key]) {
      linksData[key] = { product_key: key };
    }
    let val = input.value.trim();
    if (field === 'download_url') {
      val = convertGoogleDriveLink(val);
    }
    linksData[key][field] = val;
  });
  
  const payload = {
    links: Object.values(linksData)
  };
  
  try {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Đang lưu...';
    
    const res = await apiCall('/api/admin/download-links', 'POST', payload);
    if (res.success) {
      alert('Đã lưu cấu hình link tải thành công!');
      loadDownloadLinks();
    } else {
      alert(`Lỗi: ${res.error}`);
    }
  } catch (err) {
    alert(`Lỗi kết nối: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Lưu cấu hình';
  }
}
