import './style.css';

let adminToken = '';
let currentUser = null;
let cachedProducts = [];
let cachedManagers = [];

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

  const options = { method, headers };
  if (body) options.body = JSON.stringify(body);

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

// Google OAuth Initializer
async function initGoogleOAuth() {
  try {
    const res = await fetch('/api/auth/google/client-id');
    const { clientId } = await res.json();

    if (!clientId) {
      console.warn('[META Z Auth] Google Client ID is not configured.');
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
  if (errorMsg) errorMsg.textContent = msg;
}

// Logout
function logout() {
  adminToken = '';
  currentUser = null;
  fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  document.getElementById('auth-panel').style.display = 'flex';
  document.getElementById('admin-workspace').style.display = 'none';
  document.getElementById('user-profile-header').style.display = 'none';
}

// Tab Switching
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

      if (tabName === 'managers') loadManagers();
      else if (tabName === 'products') loadProducts();
    });
  });
}

// Initialize dashboard after login
async function initDashboard() {
  try {
    const res = await apiCall('/api/admin/me');
    if (res.success) {
      currentUser = res.user;

      // Must be super_admin to access this page
      if (currentUser.role !== 'super_admin') {
        showAuthError('❌ Trang này chỉ dành cho Super Admin. Bạn không có quyền truy cập.');
        document.getElementById('auth-panel').style.display = 'flex';
        return;
      }

      document.getElementById('user-email-display').textContent = currentUser.email;
      document.getElementById('user-role-display').textContent = 'Super Admin';

      document.getElementById('auth-panel').style.display = 'none';
      document.getElementById('admin-workspace').style.display = 'block';
      document.getElementById('user-profile-header').style.display = 'flex';

      // Load data for both tabs
      await loadAllProducts();
      loadManagers();

      // Auto-switch tab if URL param is set
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get('tab');
      if (tabParam && ['managers', 'products'].includes(tabParam)) {
        const tabBtn = document.querySelector(`.tab-btn[data-tab="${tabParam}"]`);
        if (tabBtn) {
          setTimeout(() => tabBtn.click(), 150);
        }
      }
    }
  } catch (error) {
    console.error('Initialize permissions dashboard failed:', error);
    logout();
  }
}

// Load all products (for dropdowns and checkboxes)
async function loadAllProducts() {
  try {
    const res = await apiCall('/api/admin/products');
    if (res.success) {
      cachedProducts = res.data;

      // Populate checkbox list in Managers form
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

// -----------------------------------------------
// MANAGERS TAB LOGIC
// -----------------------------------------------

async function loadManagers() {
  const tbody = document.getElementById('managers-table-body');
  try {
    const res = await apiCall('/api/admin/users');
    if (res.success) {
      cachedManagers = res.data;
      renderManagers(res.data);
    }
  } catch (err) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.style.textAlign = 'center';
    td.style.color = '#f43f5e';
    td.textContent = `Lỗi tải danh sách phân quyền: ${err.message}`;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function renderManagers(managers) {
  const tbody = document.getElementById('managers-table-body');
  if (managers.length === 0) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.style.textAlign = 'center';
    td.style.color = 'var(--text-muted)';
    td.textContent = 'Chưa phân quyền cho tài khoản nào.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  tbody.textContent = '';
  managers.forEach(item => {
    const tr = document.createElement('tr');
    
    const tdEmail = document.createElement('td');
    tdEmail.style.fontWeight = '600';
    tdEmail.textContent = item.email;
    tr.appendChild(tdEmail);

    const tdRole = document.createElement('td');
    const isSuper = item.role === 'super_admin';
    const spanRole = document.createElement('span');
    spanRole.className = 'user-role-badge';
    if (isSuper) {
      spanRole.style.background = 'linear-gradient(135deg,#d946ef,#7c3aed)';
      spanRole.style.color = '#fff';
    } else {
      spanRole.style.background = 'rgba(6,182,212,0.1)';
      spanRole.style.border = '1px solid rgba(6,182,212,0.2)';
      spanRole.style.color = '#22d3ee';
    }
    spanRole.textContent = isSuper ? 'Super Admin' : 'Manager';
    tdRole.appendChild(spanRole);
    tr.appendChild(tdRole);

    const tdProducts = document.createElement('td');
    if (isSuper) {
      const spanAll = document.createElement('span');
      spanAll.style.color = 'var(--text-muted)';
      spanAll.style.fontStyle = 'italic';
      spanAll.textContent = 'Có toàn quyền (Tất cả hệ thống)';
      tdProducts.appendChild(spanAll);
    } else {
      const allowed = [];
      if (item.products && item.products.length > 0) {
        allowed.push(...item.products.map(p => p.name));
      }
      if (item.access_tracking === 1) {
        allowed.push('Tra cứu đơn hàng (TrackingBot)');
      }
      if (allowed.length > 0) {
        tdProducts.textContent = allowed.join(', ');
      } else {
        const spanNone = document.createElement('span');
        spanNone.style.color = '#f43f5e';
        spanNone.style.fontStyle = 'italic';
        spanNone.textContent = 'Không được cấp quyền nào';
        tdProducts.appendChild(spanNone);
      }
    }
    tr.appendChild(tdProducts);

    const tdDate = document.createElement('td');
    const createdDate = new Date(item.created_at * 1000);
    tdDate.textContent = createdDate.toLocaleDateString('vi-VN');
    tr.appendChild(tdDate);

    const tdActions = document.createElement('td');
    tdActions.style.textAlign = 'right';
    
    const actionGroup = document.createElement('div');
    actionGroup.className = 'action-group';
    actionGroup.style.justifyContent = 'flex-end';

    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn-action btn-action-outline';
    btnEdit.textContent = 'Sửa';
    btnEdit.onclick = () => startEditManager(item);
    actionGroup.appendChild(btnEdit);

    const btnDel = document.createElement('button');
    btnDel.className = 'btn-action btn-action-danger';
    btnDel.textContent = 'Xóa';
    btnDel.onclick = () => deleteManager(item.id, item.email);
    actionGroup.appendChild(btnDel);

    tdActions.appendChild(actionGroup);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });
}

async function handleManagerFormSubmit() {
  const userId = document.getElementById('edit-manager-id').value;
  const email = document.getElementById('manager-email').value.trim();
  const role = document.getElementById('manager-role').value;
  const submitBtn = document.getElementById('manager-submit');

  if (!email && !userId) return alert('Vui lòng điền email Google');

  const checkedProductBoxes = document.querySelectorAll('input[name="manager-product"]:checked');
  const productIds = Array.from(checkedProductBoxes).map(box => parseInt(box.value));
  const accessTracking = document.getElementById('manager-access-tracking').checked ? 1 : 0;

  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang xử lý...';

  try {
    if (userId) {
      const res = await apiCall('/api/admin/users/update-permissions', 'POST', {
        user_id: parseInt(userId),
        role,
        product_ids: productIds,
        access_tracking: accessTracking
      });
      if (res.success) {
        cancelManagerEdit();
        loadManagers();
      }
    } else {
      const res = await apiCall('/api/admin/users/create', 'POST', {
        email,
        role,
        product_ids: productIds,
        access_tracking: accessTracking
      });
      if (res.success) {
        resetManagerForm();
        loadManagers();
      }
    }
  } catch (err) {
    alert(`Thao tác phân quyền thất bại: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = userId ? 'Cập nhật phân quyền' : 'Lưu phân quyền';
  }
}

function startEditManager(manager) {
  document.getElementById('edit-manager-id').value = manager.id;
  
  const emailInput = document.getElementById('manager-email');
  emailInput.value = manager.email;
  emailInput.disabled = true;

  document.getElementById('manager-role').value = manager.role;
  document.getElementById('manager-form-title').textContent = 'Sửa Phân Quyền Thành Viên';
  document.getElementById('manager-submit').textContent = 'Cập nhật phân quyền';
  document.getElementById('manager-cancel-edit').style.display = 'block';

  toggleProductsGroup(manager.role);

  const checkBoxes = document.querySelectorAll('input[name="manager-product"]');
  checkBoxes.forEach(box => {
    const isGranted = manager.products && manager.products.some(p => p.id === parseInt(box.value));
    box.checked = isGranted;
  });

  const trackingCheckbox = document.getElementById('manager-access-tracking');
  if (trackingCheckbox) {
    trackingCheckbox.checked = manager.access_tracking === 1;
  }
}

function cancelManagerEdit() {
  resetManagerForm();
}

function resetManagerForm() {
  document.getElementById('edit-manager-id').value = '';
  
  const emailInput = document.getElementById('manager-email');
  emailInput.value = '';
  emailInput.disabled = false;

  document.getElementById('manager-role').value = 'manager';
  document.getElementById('manager-form-title').textContent = 'Phân Quyền Thành Viên Mới';
  document.getElementById('manager-submit').textContent = 'Lưu phân quyền';
  document.getElementById('manager-cancel-edit').style.display = 'none';

  toggleProductsGroup('manager');

  const checkBoxes = document.querySelectorAll('input[name="manager-product"]');
  checkBoxes.forEach(box => box.checked = false);

  const trackingCheckbox = document.getElementById('manager-access-tracking');
  if (trackingCheckbox) {
    trackingCheckbox.checked = false;
  }
}

function toggleProductsGroup(role) {
  const group = document.getElementById('manager-products-group');
  const trackingGroup = document.getElementById('manager-tracking-group');
  const trackingCheckbox = document.getElementById('manager-access-tracking');

  if (role === 'super_admin') {
    if (group) group.style.opacity = '0.5';
    const checkBoxes = document.querySelectorAll('input[name="manager-product"]');
    checkBoxes.forEach(box => {
      box.checked = false;
      box.disabled = true;
    });

    if (trackingGroup) trackingGroup.style.opacity = '0.5';
    if (trackingCheckbox) {
      trackingCheckbox.checked = false;
      trackingCheckbox.disabled = true;
    }
  } else {
    if (group) group.style.opacity = '1';
    const checkBoxes = document.querySelectorAll('input[name="manager-product"]');
    checkBoxes.forEach(box => box.disabled = false);

    if (trackingGroup) trackingGroup.style.opacity = '1';
    if (trackingCheckbox) trackingCheckbox.disabled = false;
  }
}

async function deleteManager(id, email) {
  if (!confirm(`Bạn có chắc chắn muốn hủy bỏ quyền truy cập của tài khoản "${email}" không?`)) return;

  try {
    const res = await apiCall(`/api/admin/users/${id}`, 'DELETE');
    if (res.success) loadManagers();
  } catch (err) {
    alert(`Xóa tài khoản phân quyền thất bại: ${err.message}`);
  }
}

// -----------------------------------------------
// PRODUCTS TAB LOGIC
// -----------------------------------------------

async function loadProducts() {
  const tbody = document.getElementById('products-table-body');
  try {
    const res = await apiCall('/api/admin/products');
    if (res.success) {
      cachedProducts = res.data;
      renderProducts(res.data);
    }
  } catch (err) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.style.textAlign = 'center';
    td.style.color = '#f43f5e';
    td.textContent = `Lỗi tải sản phẩm: ${err.message}`;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function renderProducts(products) {
  const tbody = document.getElementById('products-table-body');
  if (products.length === 0) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.style.textAlign = 'center';
    td.style.color = 'var(--text-muted)';
    td.textContent = 'Chưa có sản phẩm nào được tạo.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  tbody.textContent = '';
  products.forEach(item => {
    const tr = document.createElement('tr');
    
    const tdId = document.createElement('td');
    tdId.textContent = item.id;
    tr.appendChild(tdId);

    const tdName = document.createElement('td');
    tdName.style.fontWeight = '700';
    tdName.textContent = item.name;
    tr.appendChild(tdName);

    const tdCode = document.createElement('td');
    const spanCode = document.createElement('span');
    spanCode.className = 'code-box';
    spanCode.textContent = item.code;
    tdCode.appendChild(spanCode);
    tr.appendChild(tdCode);

    const tdDate = document.createElement('td');
    const createdDate = new Date(item.created_at * 1000);
    tdDate.textContent = createdDate.toLocaleDateString('vi-VN');
    tr.appendChild(tdDate);

    const tdActions = document.createElement('td');
    tdActions.style.textAlign = 'right';
    
    const btnDel = document.createElement('button');
    btnDel.className = 'btn-action btn-action-danger';
    btnDel.textContent = 'Xóa';
    btnDel.onclick = () => deleteProduct(item.id, item.name);
    
    tdActions.appendChild(btnDel);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });
}

async function deleteProduct(id, name) {
  if (!confirm(`Bạn có chắc chắn muốn xóa sản phẩm "${name}"? Thao tác này sẽ xóa VĨNH VIỄN sản phẩm này và toàn bộ các key bản quyền thuộc về nó.`)) return;

  try {
    const res = await apiCall(`/api/admin/products/${id}`, 'DELETE');
    if (res.success) {
      await loadAllProducts();
      loadProducts();
    }
  } catch (err) {
    alert(`Xóa sản phẩm thất bại: ${err.message}`);
  }
}

async function handleCreateProductSubmit() {
  const name = document.getElementById('product-name').value.trim();
  const code = document.getElementById('product-code').value.trim();
  const submitBtn = document.getElementById('product-submit');

  if (!name || !code) return alert('Vui lòng điền đủ Tên và Mã sản phẩm');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang tạo...';

  try {
    const res = await apiCall('/api/admin/products/create', 'POST', { name, code });
    if (res.success) {
      document.getElementById('product-name').value = '';
      document.getElementById('product-code').value = '';
      await loadAllProducts();
      loadProducts();
    }
  } catch (err) {
    alert(`Lỗi tạo sản phẩm: ${err.message}`);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Tạo sản phẩm';
  }
}

// -----------------------------------------------
// INITIALIZATION
// -----------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  // Fetch CSRF token to initialize the cookie
  fetch('/api/auth/csrf-token').catch(err => console.error('Failed to initialize CSRF:', err));

  initTabNavigation();
  initGoogleOAuth();

  const logOutBtn = document.getElementById('logout-btn');
  if (logOutBtn) logOutBtn.addEventListener('click', logout);

  // Auto-init dashboard if token already present
  initDashboard();

  // Managers tab events
  const roleSelect = document.getElementById('manager-role');
  if (roleSelect) roleSelect.addEventListener('change', (e) => toggleProductsGroup(e.target.value));

  const managerSubmitBtn = document.getElementById('manager-submit');
  if (managerSubmitBtn) managerSubmitBtn.addEventListener('click', handleManagerFormSubmit);

  const cancelEditBtn = document.getElementById('manager-cancel-edit');
  if (cancelEditBtn) cancelEditBtn.addEventListener('click', cancelManagerEdit);

  // Products tab events
  const createProductBtn = document.getElementById('product-submit');
  if (createProductBtn) createProductBtn.addEventListener('click', handleCreateProductSubmit);
});
