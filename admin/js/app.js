const API_BASE = window.location.origin;
let adminPassword = '';
let editingProductId = null;

const loginPage = document.getElementById('loginPage');
const adminLayout = document.getElementById('adminLayout');
const toastEl = document.getElementById('toast');

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 2500);
}

function apiHeaders() {
  return {
    'Content-Type': 'application/json',
    'X-Admin-Password': adminPassword,
  };
}

async function apiFetch(url, options = {}) {
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: { ...apiHeaders(), ...options.headers },
  });
  const json = await res.json();
  if (res.status === 401) {
    logout();
    showToast('登录已过期，请重新登录');
  }
  return json;
}

// ========== 登录 ==========

document.getElementById('loginBtn').addEventListener('click', async () => {
  const password = document.getElementById('loginPassword').value;
  if (!password) {
    showToast('请输入密码');
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const json = await res.json();
    if (json.success) {
      adminPassword = password;
      sessionStorage.setItem('adminPassword', password);
      loginPage.style.display = 'none';
      adminLayout.classList.add('active');
      loadDashboard();
    } else {
      showToast(json.message || '登录失败');
    }
  } catch (err) {
    showToast('网络错误');
  }
});

document.getElementById('loginPassword').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('loginBtn').click();
});

function logout() {
  adminPassword = '';
  sessionStorage.removeItem('adminPassword');
  adminLayout.classList.remove('active');
  loginPage.style.display = 'flex';
}

document.getElementById('logoutBtn').addEventListener('click', logout);

// 自动恢复登录
const saved = sessionStorage.getItem('adminPassword');
if (saved) {
  adminPassword = saved;
  loginPage.style.display = 'none';
  adminLayout.classList.add('active');
  loadDashboard();
}

// ========== 导航 ==========

document.querySelectorAll('.nav-item[data-panel]').forEach((item) => {
  item.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    item.classList.add('active');
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    document.getElementById(`panel-${item.dataset.panel}`).classList.add('active');

    switch (item.dataset.panel) {
      case 'dashboard':
        loadDashboard();
        break;
      case 'products':
        loadProducts();
        break;
      case 'orders':
        loadOrders();
        break;
      case 'qrcode':
        loadQrcode();
        loadFixedQrcodes();
        loadWxConfig();
        break;
    }
  });
});

// ========== 收入概览 ==========

async function loadDashboard() {
  const json = await apiFetch('/api/admin/stats');
  if (!json.success) return;

  const { totalRevenue, todayRevenue, orderStats, productSales } = json.data;

  document.getElementById('totalRevenue').textContent = totalRevenue.toFixed(2);
  document.getElementById('todayRevenue').textContent = todayRevenue.toFixed(2);

  const paid = orderStats.find((s) => s.status === 'paid');
  const pending = orderStats.find((s) => s.status === 'pending');
  document.getElementById('paidCount').textContent = paid?.count || 0;
  document.getElementById('pendingCount').textContent = pending?.count || 0;

  const salesTable = document.getElementById('salesTable');
  if (productSales.length === 0) {
    salesTable.innerHTML = '<tr class="empty-row"><td colspan="3">暂无销售数据</td></tr>';
  } else {
    salesTable.innerHTML = productSales
      .map(
        (s) => `
      <tr>
        <td>${escapeHtml(s.product_name)}</td>
        <td>${s.sales_count}</td>
        <td>¥${s.revenue.toFixed(2)}</td>
      </tr>
    `
      )
      .join('');
  }
}

// ========== 商品管理 ==========

async function loadProducts() {
  const json = await apiFetch('/api/admin/products');
  if (!json.success) return;

  const tbody = document.getElementById('productTable');
  if (json.data.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="6">暂无商品</td></tr>';
    return;
  }

  tbody.innerHTML = json.data
    .map(
      (p) => `
    <tr>
      <td>${p.id}</td>
      <td>${escapeHtml(p.name)}</td>
      <td>${escapeHtml(p.description || '-')}</td>
      <td>¥${p.price.toFixed(2)}</td>
      <td><span class="badge ${p.status ? 'badge-paid' : 'badge-pending'}">${p.status ? '上架' : '下架'}</span></td>
      <td>
        <button class="btn btn-sm" style="background:#e8ecf4;margin-right:6px;" onclick="editProduct(${p.id})">编辑</button>
        <button class="btn btn-danger btn-sm" onclick="deleteProduct(${p.id})">删除</button>
      </td>
    </tr>
  `
    )
    .join('');
}

document.getElementById('addProductBtn').addEventListener('click', () => {
  editingProductId = null;
  document.getElementById('productModalTitle').textContent = '添加商品';
  document.getElementById('productName').value = '';
  document.getElementById('productDesc').value = '';
  document.getElementById('productPrice').value = '';
  document.getElementById('productStatus').value = '1';
  document.getElementById('productModal').classList.add('active');
});

async function editProduct(id) {
  const json = await apiFetch('/api/admin/products');
  if (!json.success) return;
  const product = json.data.find((p) => p.id === id);
  if (!product) return;

  editingProductId = id;
  document.getElementById('productModalTitle').textContent = '编辑商品';
  document.getElementById('productName').value = product.name;
  document.getElementById('productDesc').value = product.description || '';
  document.getElementById('productPrice').value = product.price;
  document.getElementById('productStatus').value = String(product.status);
  document.getElementById('productModal').classList.add('active');
}

async function deleteProduct(id) {
  if (!confirm('确定删除该商品？')) return;
  const json = await apiFetch(`/api/admin/products/${id}`, { method: 'DELETE' });
  if (json.success) {
    showToast('删除成功');
    loadProducts();
  } else {
    showToast(json.message || '删除失败');
  }
}

document.getElementById('cancelProduct').addEventListener('click', () => {
  document.getElementById('productModal').classList.remove('active');
});

document.getElementById('saveProduct').addEventListener('click', async () => {
  const name = document.getElementById('productName').value.trim();
  const description = document.getElementById('productDesc').value.trim();
  const price = document.getElementById('productPrice').value;
  const status = Number(document.getElementById('productStatus').value);

  if (!name || !price) {
    showToast('请填写商品名称和价格');
    return;
  }

  const body = { name, description, price: Number(price), status };
  let json;

  if (editingProductId) {
    json = await apiFetch(`/api/admin/products/${editingProductId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  } else {
    json = await apiFetch('/api/admin/products', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  if (json.success) {
    showToast(editingProductId ? '更新成功' : '添加成功');
    document.getElementById('productModal').classList.remove('active');
    loadProducts();
  } else {
    showToast(json.message || '保存失败');
  }
});

// ========== 订单记录 ==========

async function loadOrders() {
  const json = await apiFetch('/api/admin/orders');
  if (!json.success) return;

  const tbody = document.getElementById('orderTable');
  if (json.data.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="6">暂无订单</td></tr>';
    return;
  }

  tbody.innerHTML = json.data
    .map(
      (o) => `
    <tr>
      <td>${o.order_no}</td>
      <td>${escapeHtml(o.product_name)}</td>
      <td>¥${o.amount.toFixed(2)}</td>
      <td><span class="badge ${o.status === 'paid' ? 'badge-paid' : 'badge-pending'}">${o.status === 'paid' ? '已支付' : '待支付'}</span></td>
      <td>${o.created_at || '-'}</td>
      <td>${o.paid_at || '-'}</td>
    </tr>
  `
    )
    .join('');
}

// ========== 固定金额收款码 ==========

async function loadFixedQrcodes() {
  const json = await apiFetch('/api/admin/fixed-qrcodes');
  if (!json.success) return;

  const tbody = document.getElementById('fixedQrcodeTable');
  if (json.data.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="4">暂无固定金额收款码，请按上方步骤上传</td></tr>';
    return;
  }

  tbody.innerHTML = json.data
    .map(
      (item) => `
    <tr>
      <td><strong>¥${item.amount.toFixed(2)}</strong></td>
      <td><img src="${API_BASE}${item.image}" alt="¥${item.amount}" style="width:60px;height:60px;border-radius:6px;"></td>
      <td>${item.created_at || '-'}</td>
      <td><button class="btn btn-danger btn-sm" onclick="deleteFixedQrcode(${item.id})">删除</button></td>
    </tr>
  `
    )
    .join('');
}

async function deleteFixedQrcode(id) {
  if (!confirm('确定删除该固定金额收款码？')) return;
  const json = await apiFetch(`/api/admin/fixed-qrcodes/${id}`, { method: 'DELETE' });
  if (json.success) {
    showToast('删除成功');
    loadFixedQrcodes();
  } else {
    showToast(json.message || '删除失败');
  }
}

document.getElementById('selectFixedFile').addEventListener('click', () => {
  const amount = document.getElementById('fixedAmount').value;
  if (!amount || Number(amount) <= 0) {
    showToast('请先输入金额');
    return;
  }
  document.getElementById('fixedQrcodeInput').click();
});

document.getElementById('fixedQrcodeInput').addEventListener('change', async () => {
  const input = document.getElementById('fixedQrcodeInput');
  const amount = document.getElementById('fixedAmount').value;
  if (!input.files.length) return;

  const formData = new FormData();
  formData.append('amount', amount);
  formData.append('qrcode', input.files[0]);

  try {
    const res = await fetch(`${API_BASE}/api/admin/fixed-qrcodes`, {
      method: 'POST',
      headers: { 'X-Admin-Password': adminPassword },
      body: formData,
    });
    const json = await res.json();
    if (json.success) {
      showToast(json.message || '上传成功');
      document.getElementById('fixedAmount').value = '';
      input.value = '';
      loadFixedQrcodes();
    } else {
      showToast(json.message || '上传失败');
    }
  } catch (err) {
    showToast('上传失败');
  }
});

// ========== 通用收款码 ==========

async function loadWxConfig() {
  const json = await apiFetch('/api/admin/wechat-config');
  if (!json.success) return;

  document.getElementById('wxAppId').value = json.data.appId || '';
  document.getElementById('wxMchId').value = json.data.mchId || '';
  document.getElementById('wxApiKey').value = json.data.apiKey || '';
  document.getElementById('wxNotifyUrl').value = json.data.notifyUrl || '';

  const statusEl = document.getElementById('wxConfigStatus');
  if (json.data.configured) {
    statusEl.innerHTML = '<span style="color:#10b981;">已配置商户模式，将优先使用自动填金额的收款码</span>';
  } else {
    statusEl.innerHTML = '<span style="color:#6b7280;">未配置商户，使用个人收款码模式</span>';
  }
}

document.getElementById('saveWxConfig').addEventListener('click', async () => {
  const appId = document.getElementById('wxAppId').value.trim();
  const mchId = document.getElementById('wxMchId').value.trim();
  const apiKey = document.getElementById('wxApiKey').value.trim();
  const notifyUrl = document.getElementById('wxNotifyUrl').value.trim();

  if (!appId || !mchId) {
    showToast('请填写 AppID 和商户号');
    return;
  }

  const json = await apiFetch('/api/admin/wechat-config', {
    method: 'PUT',
    body: JSON.stringify({ appId, mchId, apiKey, notifyUrl }),
  });

  if (json.success) {
    showToast('微信支付配置已保存');
    loadWxConfig();
  } else {
    showToast(json.message || '保存失败');
  }
});

async function loadQrcode() {
  const res = await fetch(`${API_BASE}/api/payment-qrcode`);
  const json = await res.json();
  const container = document.getElementById('currentQrcode');

  if (json.success && json.data.qrcode) {
    container.innerHTML = `<img src="${API_BASE}${json.data.qrcode}" alt="当前收款码">`;
  } else {
    container.innerHTML = '';
  }
}

const uploadArea = document.getElementById('uploadArea');
const qrcodeInput = document.getElementById('qrcodeInput');

uploadArea.addEventListener('click', () => qrcodeInput.click());

uploadArea.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadArea.style.borderColor = 'var(--primary)';
});

uploadArea.addEventListener('dragleave', () => {
  uploadArea.style.borderColor = '';
});

uploadArea.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadArea.style.borderColor = '';
  if (e.dataTransfer.files.length > 0) {
    uploadQrcode(e.dataTransfer.files[0]);
  }
});

qrcodeInput.addEventListener('change', () => {
  if (qrcodeInput.files.length > 0) {
    uploadQrcode(qrcodeInput.files[0]);
  }
});

async function uploadQrcode(file) {
  const formData = new FormData();
  formData.append('qrcode', file);

  try {
    const res = await fetch(`${API_BASE}/api/admin/payment-qrcode`, {
      method: 'POST',
      headers: { 'X-Admin-Password': adminPassword },
      body: formData,
    });
    const json = await res.json();
    if (json.success) {
      showToast('收款码上传成功');
      loadQrcode();
    } else {
      showToast(json.message || '上传失败');
    }
  } catch (err) {
    showToast('上传失败');
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
