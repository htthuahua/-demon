const API_BASE = window.location.origin;

let products = [];
let selectedProduct = null;
let currentOrder = null;
let pollTimer = null;

const productListEl = document.getElementById('productList');
const selectedNameEl = document.getElementById('selectedName');
const selectedPriceEl = document.getElementById('selectedPrice');
const payBtn = document.getElementById('payBtn');
const payModal = document.getElementById('payModal');
const orderInfoEl = document.getElementById('orderInfo');
const qrcodeBoxEl = document.getElementById('qrcodeBox');
const payTipEl = document.getElementById('payTip');
const confirmPayBtn = document.getElementById('confirmPay');
const personalGuideEl = document.getElementById('personalGuide');
const fixedGuideEl = document.getElementById('fixedGuide');
const nativeAmountEl = document.getElementById('nativeAmount');
const toastEl = document.getElementById('toast');

const icons = ['🥤', '🍜', '🧃', '🍞', '🍎', '🥛', '🍪', '🧴'];

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 2500);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function hideAllGuides() {
  personalGuideEl.style.display = 'none';
  fixedGuideEl.style.display = 'none';
  nativeAmountEl.style.display = 'none';
}

async function fetchProducts() {
  try {
    const res = await fetch(`${API_BASE}/api/products`);
    const json = await res.json();
    if (json.success) {
      products = json.data;
      renderProducts();
    }
  } catch (err) {
    productListEl.innerHTML = '<div class="empty">加载失败，请刷新重试</div>';
  }
}

function renderProducts() {
  if (products.length === 0) {
    productListEl.innerHTML = '<div class="empty">暂无商品</div>';
    return;
  }

  productListEl.innerHTML = products
    .map(
      (p, i) => `
    <div class="product-card ${selectedProduct?.id === p.id ? 'selected' : ''}" data-id="${p.id}">
      <div class="product-icon">${icons[i % icons.length]}</div>
      <div class="product-info">
        <div class="product-name">${escapeHtml(p.name)}</div>
        <div class="product-desc">${escapeHtml(p.description || '')}</div>
      </div>
      <div class="product-price">${p.price.toFixed(2)}</div>
    </div>
  `
    )
    .join('');

  productListEl.querySelectorAll('.product-card').forEach((card) => {
    card.addEventListener('click', () => selectProduct(Number(card.dataset.id)));
  });
}

function selectProduct(id) {
  selectedProduct = products.find((p) => p.id === id);
  if (!selectedProduct) return;

  selectedNameEl.textContent = selectedProduct.name;
  selectedPriceEl.textContent = selectedProduct.price.toFixed(2);
  payBtn.disabled = false;

  productListEl.querySelectorAll('.product-card').forEach((card) => {
    card.classList.toggle('selected', Number(card.dataset.id) === id);
  });
}

function showQrcode(content, isDataUrl) {
  if (isDataUrl && content.startsWith('data:')) {
    qrcodeBoxEl.innerHTML = `<img src="${content}" alt="支付二维码">`;
  } else if (content) {
    qrcodeBoxEl.innerHTML = `<img src="${API_BASE}${content}" alt="收款码">`;
  } else {
    qrcodeBoxEl.innerHTML =
      '<div class="qrcode-placeholder">暂未设置收款码<br>请联系管理员上传</div>';
  }
}

function showPersonalMode(amount) {
  hideAllGuides();
  personalGuideEl.style.display = 'block';
  document.getElementById('modalAmount').textContent = amount.toFixed(2);
  payTipEl.textContent = '支付完成后请点击下方「我已完成支付」';
  confirmPayBtn.style.display = 'block';
}

function showFixedMode(amount) {
  hideAllGuides();
  fixedGuideEl.style.display = 'block';
  document.getElementById('fixedAmount').textContent = amount.toFixed(2);
  payTipEl.textContent = '金额已固定，扫码输入密码后请点击「我已完成支付」';
  confirmPayBtn.style.display = 'block';
}

function showNativeMode(amount) {
  hideAllGuides();
  nativeAmountEl.style.display = 'block';
  document.getElementById('modalAmountNative').textContent = amount.toFixed(2);
  payTipEl.textContent = '请用微信扫码，金额已自动填写，输入密码即可完成支付';
  confirmPayBtn.style.display = 'none';
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    if (!currentOrder) return;
    try {
      const res = await fetch(`${API_BASE}/api/orders/${currentOrder.order_no}/status`);
      const json = await res.json();
      if (json.success && json.paid) {
        stopPolling();
        payModal.classList.remove('active');
        showSuccessPage(json.data);
      }
    } catch (err) {
      // 轮询失败时静默重试
    }
  }, 2000);
}

async function startPay() {
  if (!selectedProduct) return;

  payBtn.disabled = true;
  payBtn.textContent = '创建订单中...';

  try {
    const orderRes = await fetch(`${API_BASE}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product_id: selectedProduct.id }),
    });
    const orderJson = await orderRes.json();
    if (!orderJson.success) {
      showToast(orderJson.message || '创建订单失败');
      return;
    }

    currentOrder = orderJson.data;
    orderInfoEl.textContent = `${currentOrder.product_name} · 订单号 ${currentOrder.order_no}`;

    if (currentOrder.payMode === 'native') {
      showNativeMode(currentOrder.amount);
      showQrcode(currentOrder.qrcodeImage, true);
      startPolling();
    } else if (currentOrder.payMode === 'fixed') {
      showFixedMode(currentOrder.amount);
      showQrcode(currentOrder.qrcode, false);
    } else {
      showPersonalMode(currentOrder.amount);
      const qrRes = await fetch(`${API_BASE}/api/payment-qrcode`);
      const qrJson = await qrRes.json();
      showQrcode(qrJson.data?.qrcode, false);
    }

    payModal.classList.add('active');
  } catch (err) {
    showToast('网络错误，请重试');
  } finally {
    payBtn.disabled = false;
    payBtn.textContent = '立即支付';
  }
}

async function confirmPayment() {
  if (!currentOrder) return;

  confirmPayBtn.disabled = true;
  confirmPayBtn.textContent = '确认中...';

  try {
    const res = await fetch(`${API_BASE}/api/orders/${currentOrder.order_no}/confirm`, {
      method: 'POST',
    });
    const json = await res.json();
    if (json.success) {
      stopPolling();
      payModal.classList.remove('active');
      showSuccessPage(json.data);
    } else {
      showToast(json.message || '确认失败');
    }
  } catch (err) {
    showToast('网络错误，请重试');
  } finally {
    confirmPayBtn.disabled = false;
    confirmPayBtn.textContent = '我已完成支付';
  }
}

function showSuccessPage(order) {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="success-page">
      <div class="success-icon">✅</div>
      <h2>支付成功</h2>
      <p>订单号：${order.order_no}</p>
      <p>商品：${escapeHtml(order.product_name)}</p>
      <p>金额：¥${order.amount.toFixed(2)}</p>
      <button onclick="location.reload()">继续购买</button>
    </div>
  `;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

document.getElementById('copyAmountBtn').addEventListener('click', async () => {
  if (!currentOrder) return;
  const text = currentOrder.amount.toFixed(2);
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制金额 ¥${text}`);
  } catch (err) {
    showToast(`请手动输入金额 ¥${text}`);
  }
});

payBtn.addEventListener('click', startPay);
document.getElementById('cancelPay').addEventListener('click', () => {
  stopPolling();
  payModal.classList.remove('active');
  currentOrder = null;
});
confirmPayBtn.addEventListener('click', confirmPayment);

fetchProducts();
