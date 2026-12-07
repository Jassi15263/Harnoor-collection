(() => {
  const { request, escapeHtml, formatMoney, formatDate, toast, placeholderImg } =
    window.AppApi;

  const state = {
    user: null,
    settings: { currency_symbol: '₹', store_name: 'Harnoor Collection' },
    categories: [],
    products: [],
    orders: [],
    orderStatusFilter: 'All',
    orderSearch: '',
    productSearch: '',
    galleryImages: [],
    cameraStream: null,
    facingMode: 'environment',
    adminOtpEmail: '',
    adminOtpTimerId: null,
    knownOrderIds: new Set(),
    pollTimerId: null,
  };

  function currency() {
    return state.settings.currency_symbol || '₹';
  }

  const loginSec = document.getElementById('admin-login-section');
  const workspaceSec = document.getElementById('admin-workspace');
  const adminNav = document.getElementById('admin-nav');
  const adminBottomNav = document.getElementById('admin-bottom-nav');
  const logoutBtn = document.getElementById('btn-admin-logout');
  const alertsBtn = document.getElementById('btn-admin-alerts');

  async function init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    bindEvents();
    await loadStoreInfo();
    await checkAdminSession();
  }

  async function loadStoreInfo() {
    try {
      const data = await request('/api/store-info');
      state.settings = { ...state.settings, ...(data.settings || {}) };
      state.categories = data.categories || [];
      document.getElementById('admin-brand-title').textContent = state.settings.store_name || 'Harnoor Collection';
      populateSettingsForm();
      populateCategorySuggestions();
    } catch (err) {
      console.error(err);
    }
  }

  function populateCategorySuggestions() {
    const dl = document.getElementById('category-suggestions');
    const chips = document.getElementById('quick-category-chips');
    const existing = state.categories || [];
    dl.innerHTML = existing.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    if (chips) {
      chips.innerHTML = existing.length
        ? existing
            .map(
              (c) =>
                `<button type="button" class="pill" data-pick-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
            )
            .join('')
        : '<span class="small muted">Type any new category above — it will be added to the website automatically.</span>';
    }
  }

  function populateSettingsForm() {
    document.getElementById('set-name').value = state.settings.store_name || '';
    document.getElementById('set-tagline').value = state.settings.store_tagline || '';
    document.getElementById('set-announcement').value = state.settings.announcement_text || '';
    document.getElementById('set-phone').value = state.settings.store_phone || '';
    document.getElementById('set-whatsapp').value = state.settings.store_whatsapp || '';
    document.getElementById('set-hours').value = state.settings.store_hours || '';
    document.getElementById('set-address').value = state.settings.store_address || '';
    document.getElementById('set-currency').value = state.settings.currency_symbol || '₹';
  }

  async function checkAdminSession() {
    try {
      const data = await request('/api/auth/me?scope=admin');
      if (data.user && data.user.role === 'admin') {
        state.user = data.user;
        showWorkspace();
      } else {
        showLogin();
      }
    } catch {
      showLogin();
    }
  }

  function showLogin() {
    stopCamera();
    if (state.pollTimerId) clearInterval(state.pollTimerId);
    loginSec.classList.remove('hidden');
    workspaceSec.classList.add('hidden');
    adminNav.classList.add('hidden');
    if (adminBottomNav) adminBottomNav.classList.add('hidden');
    logoutBtn.classList.add('hidden');
    if (alertsBtn) alertsBtn.classList.add('hidden');
  }

  function updateAdminAlertsBtn() {
    if (!alertsBtn) return;
    if ('Notification' in window && Notification.permission === 'granted') {
      alertsBtn.textContent = '🔔 Alerts On';
    } else {
      alertsBtn.textContent = '🔔 Order Alerts';
    }
  }

  async function showWorkspace() {
    loginSec.classList.add('hidden');
    workspaceSec.classList.remove('hidden');
    adminNav.classList.remove('hidden');
    if (adminBottomNav) adminBottomNav.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
    if (alertsBtn) {
      alertsBtn.classList.remove('hidden');
      updateAdminAlertsBtn();
    }
    await Promise.all([loadStats(), loadOrders(), loadProducts()]);
    for (const o of state.orders) state.knownOrderIds.add(o.id);
    if (state.pollTimerId) clearInterval(state.pollTimerId);
    state.pollTimerId = setInterval(async () => {
      if (!state.user) return;
      try {
        const res = await request('/api/admin/orders');
        const list = res.orders || [];
        let hasNew = false;
        for (const o of list) {
          if (!state.knownOrderIds.has(o.id)) {
            state.knownOrderIds.add(o.id);
            hasNew = true;
            const msg = `New ${o.order_type} (${o.order_code}) from ${o.customer_name} • ${formatMoney(o.total_amount, currency())}`;
            toast(msg, 'success');
            if ('Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification('New Booking Received!', {
                  body: msg,
                  icon: '/icons/icon-192.png',
                });
              } catch {}
            }
          }
        }
        if (hasNew) {
          loadStats();
          loadOrders();
        }
      } catch {}
    }, 15000);
  }

  function switchAdminTab(tabName) {
    document.querySelectorAll('#admin-nav [data-atab], #admin-bottom-nav [data-atab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.atab === tabName);
    });
    ['bookings', 'add-product', 'products', 'settings'].forEach((id) => {
      document.getElementById(`atab-${id}`).classList.toggle('hidden', id !== tabName);
    });
    if (tabName !== 'add-product') {
      stopCamera();
    }
    if (window.innerWidth <= 768) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function loadStats() {
    try {
      const data = await request('/api/admin/stats');
      const cur = currency();
      const pendingCount = Number(data.orders?.pending_orders ?? 0);
      document.getElementById('astat-products').textContent = String(
        data.products?.total_products ?? 0
      );
      document.getElementById('astat-pending').textContent = String(pendingCount);
      const mnavPending = document.getElementById('mnav-admin-pending');
      if (mnavPending) {
        mnavPending.textContent = String(pendingCount);
        mnavPending.classList.toggle('hidden', pendingCount <= 0);
      }
      document.getElementById('astat-orders').textContent = String(
        data.orders?.total_orders ?? 0
      );
      document.getElementById('astat-revenue').textContent = formatMoney(
        data.orders?.active_revenue ?? 0,
        cur
      );
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function loadOrders() {
    const params = new URLSearchParams();
    if (state.orderStatusFilter && state.orderStatusFilter !== 'All') {
      params.set('status', state.orderStatusFilter);
    }
    if (state.orderSearch) {
      params.set('q', state.orderSearch);
    }
    try {
      const data = await request(`/api/admin/orders?${params.toString()}`);
      state.orders = data.orders || [];
      renderOrders();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderOrders() {
    const listEl = document.getElementById('admin-orders-list');
    const cur = currency();

    if (state.orders.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3 style="margin:0 0 6px;">No bookings found</h3>
          <p style="margin:0;">Customer orders &amp; bookings will appear here.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = state.orders
      .map((order) => {
        const itemsHtml = (order.items || [])
          .map(
            (it) => `
            <div class="order-item-row">
              <div class="order-item-left">
                <img src="${escapeHtml(it.product_image || placeholderImg(it.product_name))}" alt="" class="mini-thumb" />
                <div>
                  <strong>${escapeHtml(it.product_name)}</strong>
                  <div class="small muted">${formatMoney(it.unit_price, cur)} × ${it.quantity}</div>
                </div>
              </div>
              <strong>${formatMoney(it.line_total, cur)}</strong>
            </div>`
          )
          .join('');

        const isDelivery = order.order_type === 'delivery';
        const steps = isDelivery
          ? [
              { key: 'Pending', label: '1. Pending' },
              { key: 'Confirmed', label: '2. Confirm Order' },
              { key: 'Shipping', label: '3. Shipping (Dispatched)' },
              { key: 'Completed', label: '4. Delivered' },
            ]
          : [
              { key: 'Pending', label: '1. Pending' },
              { key: 'Confirmed', label: '2. Confirm Order' },
              { key: 'Ready', label: '3. Ready at Shop' },
              { key: 'Completed', label: '4. Completed' },
            ];
        const activeStepIdx = steps.findIndex((s) => s.key === order.status);
        const typeLabel = isDelivery
          ? '🚚 Home Delivery'
          : order.order_type === 'pickup'
            ? '🏪 Shop Pickup'
            : '📅 Shop Booking';
        const scheduleLabel = isDelivery ? 'Delivery Date' : 'Shop Pickup Date';
        const dispatchMsg = [
          `Harnoor Collection Delivery (${order.order_code})`,
          `Customer: ${order.customer_name}`,
          `Phone: ${order.customer_phone}`,
          `Address: ${order.customer_address || 'N/A'}`,
          `Slot: ${order.booking_date || ''} ${order.booking_slot || ''}`.trim(),
          `Amount: ${formatMoney(order.total_amount, cur)} (${order.payment_method})`,
        ].join('\n');
        const waDispatchUrl = `https://wa.me/?text=${encodeURIComponent(dispatchMsg)}`;
        const mapsUrl = order.customer_address
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.customer_address)}`
          : '';

        const isCancelled = order.status === 'Cancelled';
        const cancelledWho =
          order.cancelled_by === 'customer'
            ? 'Customer'
            : order.cancelled_by === 'owner'
              ? 'Owner'
              : 'Store';

        return `
          <div class="order-card" data-order-card="${order.id}">
            <div class="order-top">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <strong style="font-size:1.1rem;">${escapeHtml(order.order_code)}</strong>
                  <span class="status-badge status-${escapeHtml(order.status)}">
                    ${isCancelled ? `Cancelled by ${cancelledWho}` : escapeHtml(order.status)}
                  </span>
                  <span class="tag">${typeLabel}</span>
                </div>
                <div style="margin-top:6px; font-weight:600;">
                  👤 ${escapeHtml(order.customer_name)} •
                  <a href="tel:${escapeHtml(order.customer_phone)}" style="color:var(--primary);">📞 ${escapeHtml(order.customer_phone)}</a>
                </div>
                <div class="small muted" style="margin-top:2px;">
                  Placed: ${formatDate(order.created_at)}
                  ${order.booking_date ? ` • <strong>${scheduleLabel}: ${escapeHtml(order.booking_date)}</strong>` : ''}
                  ${order.booking_slot ? ` (${escapeHtml(order.booking_slot)})` : ''}
                </div>
                ${
                  isDelivery && order.customer_address
                    ? `<div class="admin-dispatch-box">
                         <div class="small">
                           <strong>📍 Full Delivery Address:</strong>
                           <span>${escapeHtml(order.customer_address)}</span>
                         </div>
                         <div class="admin-dispatch-actions">
                           <button type="button" class="btn btn-sm btn-amber" data-copy-address="${order.id}">📋 Copy Full Address &amp; Details</button>
                           <a href="${mapsUrl}" target="_blank" rel="noopener" class="btn btn-sm">🗺️ Open Google Maps</a>
                           <a href="${waDispatchUrl}" target="_blank" rel="noopener" class="btn btn-sm btn-emerald">💬 Send to Rider (WhatsApp)</a>
                         </div>
                       </div>`
                    : ''
                }
                ${
                  order.notes
                    ? `<div class="small" style="margin-top:4px;">💬 <strong>Customer Note:</strong> ${escapeHtml(order.notes)}</div>`
                    : ''
                }
              </div>

              <div style="text-align:right;">
                <div class="small muted">${escapeHtml(order.payment_method)}</div>
                <div style="font-size:1.25rem; font-weight:800;">${formatMoney(order.total_amount, cur)}</div>
              </div>
            </div>

            <div class="order-items">${itemsHtml}</div>

            <!-- Clear 1-Click Visual Status Stepper (Locked if Cancelled) -->
            <div class="admin-status-box">
              ${
                isCancelled
                  ? `<div class="small" style="color:var(--danger); background:#fef2f2; border:1px solid #fecaca; border-radius:9px; padding:9px 12px; font-weight:700; margin-bottom:10px;">
                       🔒 Order Cancelled by <strong>${escapeHtml(cancelledWho)}</strong>${order.cancelled_at ? ` (${formatDate(order.cancelled_at)})` : ''} — Status is locked and cannot be changed.
                     </div>`
                  : `<div class="small" style="font-weight:700; color:var(--text-muted); margin-bottom:7px;">
                       Update Order Status (Click any stage below):
                     </div>
                     <input type="hidden" data-status-select="${order.id}" value="${escapeHtml(order.status)}" />
                     <div class="admin-status-stepper">
                       ${steps
                         .map((st, idx) => {
                           const isCurrent = order.status === st.key;
                           const isDone = activeStepIdx > idx;
                           return `
                             <button type="button"
                                     class="admin-step-btn ${isCurrent ? 'current' : ''} ${isDone ? 'done' : ''}"
                                     data-quick-status="${order.id}"
                                     data-next="${st.key}">
                               ${isCurrent ? `✓ ${st.label}` : st.label}
                             </button>`;
                         })
                         .join('')}
                       <button type="button"
                               class="admin-step-btn cancel"
                               data-quick-status="${order.id}"
                               data-next="Cancelled">
                         ✕ Cancel
                       </button>
                     </div>`
              }

              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:10px;">
                ${
                  !isCancelled
                    ? `<input type="text" placeholder="Optional note for customer (e.g. Ready at shop counter)..."
                              value="${escapeHtml(order.admin_note || '')}"
                              data-admin-note="${order.id}"
                              style="flex:1 1 220px; padding:7px 10px; border:1px solid var(--border); border-radius:8px; font-size:0.86rem;" />
                       <button type="button" class="btn btn-primary btn-sm" data-save-order="${order.id}">Save Note</button>`
                    : ''
                }
                <button type="button" class="btn btn-sm" data-print-order="${order.id}">🖨️ Slip</button>
                <button type="button" class="btn btn-sm btn-danger" data-delete-order="${order.id}">Delete</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function updateOrder(orderId, status, adminNote) {
    try {
      await request(`/api/admin/orders/${orderId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, admin_note: adminNote }),
      });
      toast(`Booking updated to ${status}`, 'success');
      await Promise.all([loadStats(), loadOrders(), loadProducts()]);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function printOrderSlip(order) {
    const cur = currency();
    const win = window.open('', '_blank', 'width=520,height=700');
    if (!win) {
      toast('Popup blocked. Please allow popups to print slip.', 'error');
      return;
    }
    const rows = (order.items || [])
      .map(
        (it) =>
          `<tr>
            <td style="padding:6px 0; border-bottom:1px solid #eee;">${escapeHtml(it.product_name)} × ${it.quantity}</td>
            <td style="padding:6px 0; border-bottom:1px solid #eee; text-align:right;">${formatMoney(it.line_total, cur)}</td>
          </tr>`
      )
      .join('');

    win.document.write(`
      <!DOCTYPE html>
      <html><head><title>Booking ${escapeHtml(order.order_code)}</title></head>
      <body style="font-family:system-ui, sans-serif; padding:24px; max-width:440px; margin:0 auto;">
        <h2 style="margin:0 0 4px;">${escapeHtml(state.settings.store_name || 'Harnoor Collection')}</h2>
        <div style="color:#555; font-size:13px; margin-bottom:16px;">${escapeHtml(state.settings.store_phone || '')} • ${escapeHtml(state.settings.store_address || '')}</div>
        <hr/>
        <p><strong>Booking Code:</strong> ${escapeHtml(order.order_code)}<br/>
        <strong>Status:</strong> ${escapeHtml(order.status)} (${escapeHtml(order.order_type)})<br/>
        <strong>Customer:</strong> ${escapeHtml(order.customer_name)} (${escapeHtml(order.customer_phone)})<br/>
        ${order.order_type === 'delivery' && order.customer_address ? `<strong>Delivery Address:</strong> ${escapeHtml(order.customer_address)}<br/>` : ''}
        ${order.booking_date ? `<strong>Date:</strong> ${escapeHtml(order.booking_date)} ${order.booking_slot ? `(${escapeHtml(order.booking_slot)})` : ''}<br/>` : ''}</p>
        <table style="width:100%; border-collapse:collapse;">${rows}</table>
        <h3 style="text-align:right; margin-top:12px;">Total: ${formatMoney(order.total_amount, cur)}</h3>
        <p style="font-size:12px; color:#666;">Payment: ${escapeHtml(order.payment_method)}</p>
        <script>window.print();</script>
      </body></html>
    `);
    win.document.close();
  }

  async function loadProducts() {
    const params = new URLSearchParams();
    if (state.productSearch) params.set('q', state.productSearch);
    try {
      const data = await request(`/api/products?${params.toString()}`);
      state.products = data.products || [];
      renderAdminProducts();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderAdminProducts() {
    const grid = document.getElementById('admin-product-grid');
    const cur = currency();

    if (state.products.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3 style="margin:0 0 6px;">No products yet</h3>
          <p style="margin:0;">Click "+ Add Product (Photo)" to add your first item.</p>
        </div>`;
      return;
    }

    grid.innerHTML = state.products
      .map((p) => {
        const photos = Array.isArray(p.images) && p.images.length > 0 ? p.images : (p.image_url ? [p.image_url] : []);
        const img = photos[0] || placeholderImg(p.name);
        return `
          <article class="product-card">
            <div class="product-thumb">
              <img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" />
              <div class="product-badges">
                <span>
                  ${p.is_featured ? '<span class="tag tag-featured">★ Featured</span>' : ''}
                  ${photos.length > 1 ? `<span class="tag">📷 ${photos.length}</span>` : ''}
                </span>
                <span>${p.is_available ? '<span class="tag">Visible</span>' : '<span class="tag tag-out">Hidden</span>'}</span>
              </div>
            </div>
            <div class="product-body">
              <div class="product-cat">${escapeHtml(p.category)}</div>
              <h3 class="product-title">${escapeHtml(p.name)}</h3>
              <div class="product-price-row">
                <span class="price">${formatMoney(p.price, cur)}</span>
                ${p.mrp && p.mrp > p.price ? `<span class="mrp">${formatMoney(p.mrp, cur)}</span>` : ''}
                <span class="unit-label">/ ${escapeHtml(p.unit)}</span>
              </div>
              <div class="small muted" style="margin-bottom:10px;">Stock: <strong>${p.stock}</strong> ${escapeHtml(p.unit)}</div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" data-edit-prod="${p.id}">Edit / Photo</button>
                <button type="button" class="btn btn-sm" data-toggle-prod="${p.id}">
                  ${p.is_available ? 'Hide' : 'Show'}
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-del-prod="${p.id}">Delete</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // Camera & Image Compression
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Live camera not supported in this browser. Use "Device Camera" or "Upload" button instead.', 'error');
      return;
    }
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.facingMode, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      state.cameraStream = stream;
      const video = document.getElementById('camera-video');
      video.srcObject = stream;
      document.getElementById('camera-stage').classList.remove('hidden');
    } catch (err) {
      toast('Could not access camera. Please allow camera permission or use Upload.', 'error');
    }
  }

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    const stage = document.getElementById('camera-stage');
    if (stage) stage.classList.add('hidden');
  }

  function compressSourceToDataUrl(sourceEl, srcWidth, srcHeight) {
    const canvas = document.getElementById('camera-canvas');
    const maxW = 1200;
    const scale = Math.min(1, maxW / srcWidth);
    canvas.width = Math.round(srcWidth * scale);
    canvas.height = Math.round(srcHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(sourceEl, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.84);
  }

  function snapCameraPhoto() {
    const video = document.getElementById('camera-video');
    if (!video.videoWidth) return;

    const dataUrl = compressSourceToDataUrl(video, video.videoWidth, video.videoHeight);
    addGalleryPhoto(dataUrl);
    toast(`Photo #${state.galleryImages.length} added! Capture another or click Done.`, 'success');
  }

  function handleFileImages(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
    if (files.length === 0) return;

    let added = 0;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const compressed = compressSourceToDataUrl(img, img.width, img.height);
          addGalleryPhoto(compressed);
          added++;
          if (added === files.length) {
            toast(`${added} photo${added > 1 ? 's' : ''} added!`, 'success');
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function addGalleryPhoto(src) {
    const val = String(src || '').trim();
    if (!val) return;
    if (!state.galleryImages.includes(val)) {
      state.galleryImages.push(val);
    }
    renderAdminPhotoGallery();
  }

  function renderAdminPhotoGallery() {
    const listEl = document.getElementById('photo-gallery-list');
    const clearBtn = document.getElementById('btn-clear-photo');
    const countBadge = document.getElementById('photo-count-badge');

    const count = state.galleryImages.length;
    countBadge.textContent = `${count} photo${count === 1 ? '' : 's'}`;
    countBadge.classList.toggle('hidden', count === 0);
    clearBtn.classList.toggle('hidden', count === 0);
    listEl.classList.toggle('hidden', count === 0);

    if (count === 0) {
      listEl.innerHTML = '';
      return;
    }

    listEl.innerHTML = state.galleryImages
      .map(
        (src, idx) => `
          <div class="admin-gallery-item ${idx === 0 ? 'is-cover' : ''}">
            <img src="${escapeHtml(src)}" alt="Product photo ${idx + 1}" />
            <div class="admin-gallery-meta">
              ${
                idx === 0
                  ? '<span class="tag tag-featured">Cover #1</span>'
                  : `<button type="button" class="btn btn-sm" data-make-cover="${idx}" title="Set as main cover photo">★ Cover</button>`
              }
              <button type="button" class="btn btn-sm btn-danger" data-remove-photo="${idx}" title="Remove photo">✕</button>
            </div>
          </div>
        `
      )
      .join('');
  }

  function resetProductForm() {
    document.getElementById('edit-product-id').value = '';
    document.getElementById('product-form').reset();
    document.getElementById('prod-unit').value = 'piece';
    document.getElementById('prod-stock').value = '10';
    document.getElementById('prod-available').checked = true;
    document.getElementById('prod-featured').checked = false;
    document.getElementById('product-form-heading').textContent = 'Add New Product';
    document.getElementById('btn-save-product').textContent = 'Save Product to Store';
    document.getElementById('btn-cancel-edit').classList.add('hidden');
    state.galleryImages = [];
    renderAdminPhotoGallery();
    stopCamera();
  }

  function startEditProduct(prod) {
    document.getElementById('edit-product-id').value = String(prod.id);
    document.getElementById('prod-name').value = prod.name;
    document.getElementById('prod-category').value = prod.category;
    document.getElementById('prod-price').value = prod.price;
    document.getElementById('prod-mrp').value = prod.mrp || '';
    document.getElementById('prod-unit').value = prod.unit || 'piece';
    document.getElementById('prod-stock').value = prod.stock;
    document.getElementById('prod-desc').value = prod.description || '';
    document.getElementById('prod-available').checked = prod.is_available === 1;
    document.getElementById('prod-featured').checked = prod.is_featured === 1;
    document.getElementById('prod-image-url').value = '';

    const existingPhotos =
      Array.isArray(prod.images) && prod.images.length > 0
        ? [...prod.images]
        : prod.image_url
          ? [prod.image_url]
          : [];
    state.galleryImages = existingPhotos;
    renderAdminPhotoGallery();

    document.getElementById('product-form-heading').textContent = `Edit Product: ${prod.name}`;
    document.getElementById('btn-save-product').textContent = 'Update Product';
    document.getElementById('btn-cancel-edit').classList.remove('hidden');
    switchAdminTab('add-product');
  }

  async function saveProduct(e) {
    e.preventDefault();
    const editId = document.getElementById('edit-product-id').value;
    const btn = document.getElementById('btn-save-product');
    btn.disabled = true;

    try {
      const urlVal = document.getElementById('prod-image-url').value.trim();
      if (urlVal && !state.galleryImages.includes(urlVal)) {
        state.galleryImages.push(urlVal);
      }

      const payload = {
        name: document.getElementById('prod-name').value.trim(),
        category: document.getElementById('prod-category').value.trim(),
        price: Number(document.getElementById('prod-price').value),
        mrp: document.getElementById('prod-mrp').value,
        unit: document.getElementById('prod-unit').value.trim() || 'piece',
        stock: Number(document.getElementById('prod-stock').value),
        description: document.getElementById('prod-desc').value.trim(),
        is_available: document.getElementById('prod-available').checked,
        is_featured: document.getElementById('prod-featured').checked,
        images: state.galleryImages,
      };

      if (editId) {
        await request(`/api/products/${editId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast('Product updated!', 'success');
      } else {
        await request('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast('Product added to store!', 'success');
      }

      resetProductForm();
      await Promise.all([loadStats(), loadProducts(), loadStoreInfo()]);
      switchAdminTab('products');
    } catch (err) {
      toast(err.message, 'error');
      if (String(err.message || '').toLowerCase().includes('admin access required')) {
        state.user = null;
        showLogin();
      }
    } finally {
      btn.disabled = false;
    }
  }

  function resetAdminOtpForm() {
    if (state.adminOtpTimerId) clearInterval(state.adminOtpTimerId);
    document.getElementById('admin-otp-step1').classList.remove('hidden');
    document.getElementById('admin-otp-step2').classList.add('hidden');
    document.getElementById('admin-otp-code').value = '';
  }

  function startAdminOtpTimer() {
    if (state.adminOtpTimerId) clearInterval(state.adminOtpTimerId);
    const resendBtn = document.getElementById('btn-admin-resend-otp');
    const timerEl = document.getElementById('admin-otp-timer');
    let resendLeft = 15;
    let expiryLeft = 300;
    resendBtn.disabled = true;

    const tick = () => {
      if (resendLeft > 0) {
        resendBtn.textContent = `Resend in ${resendLeft}s`;
        resendBtn.disabled = true;
        resendLeft--;
      } else {
        resendBtn.textContent = 'Resend OTP';
        resendBtn.disabled = false;
      }
      if (expiryLeft > 0) {
        const m = Math.floor(expiryLeft / 60);
        const s = String(expiryLeft % 60).padStart(2, '0');
        timerEl.textContent = `OTP valid for ${m}:${s}`;
        expiryLeft--;
      } else {
        timerEl.textContent = 'OTP expired. Please resend.';
        clearInterval(state.adminOtpTimerId);
      }
    };
    tick();
    state.adminOtpTimerId = setInterval(tick, 1000);
  }

  async function requestAdminOtp(emailRaw) {
    const data = await request('/api/admin/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email: emailRaw }),
    });
    state.adminOtpEmail = data.email;
    document.getElementById('admin-otp-target').textContent = data.email;
    document.getElementById('admin-otp-step1').classList.add('hidden');
    document.getElementById('admin-otp-step2').classList.remove('hidden');

    startAdminOtpTimer();
    document.getElementById('admin-otp-code').focus();
    toast('Admin OTP sent to your email!', 'success');
  }

  function bindEvents() {
    document.getElementById('admin-otp-step1').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-admin-send-otp');
      btn.disabled = true;
      btn.textContent = 'Sending OTP...';
      try {
        await requestAdminOtp(document.getElementById('admin-email').value.trim());
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Admin OTP to Email';
      }
    });

    document.getElementById('btn-admin-change-email').onclick = () => {
      resetAdminOtpForm();
      document.getElementById('admin-email').focus();
    };

    document.getElementById('btn-admin-resend-otp').onclick = async () => {
      try {
        await requestAdminOtp(state.adminOtpEmail);
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    document.getElementById('admin-otp-step2').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-admin-verify-otp');
      btn.disabled = true;
      try {
        const data = await request('/api/admin/auth/verify-otp', {
          method: 'POST',
          body: JSON.stringify({
            email: state.adminOtpEmail,
            otp: document.getElementById('admin-otp-code').value.trim(),
          }),
        });
        if (state.adminOtpTimerId) clearInterval(state.adminOtpTimerId);
        state.user = data.user;
        resetAdminOtpForm();
        toast('Admin login successful', 'success');
        showWorkspace();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    if (alertsBtn) {
      alertsBtn.onclick = async () => {
        if (!('Notification' in window)) {
          toast('Notifications not supported on this browser.', 'error');
          return;
        }
        const perm = await Notification.requestPermission();
        updateAdminAlertsBtn();
        if (perm === 'granted') {
          toast('Order alerts enabled!', 'success');
          try {
            new Notification('Harnoor Collection Admin', {
              body: 'You will now receive instant alerts for new bookings!',
              icon: '/icons/icon-192.png',
            });
          } catch {}
        } else {
          toast('Notification permission not granted.');
        }
      };
    }

    logoutBtn.onclick = async () => {
      await request('/api/auth/logout?scope=admin', { method: 'POST' });
      state.user = null;
      resetAdminOtpForm();
      showLogin();
      toast('Logged out');
    };

    adminNav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-atab]');
      if (btn) switchAdminTab(btn.dataset.atab);
    });

    if (adminBottomNav) {
      adminBottomNav.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-atab]');
        if (btn) switchAdminTab(btn.dataset.atab);
      });
    }

    // Order filters & search
    document.getElementById('admin-order-filters').addEventListener('click', (e) => {
      const pill = e.target.closest('[data-ostatus]');
      if (!pill) return;
      state.orderStatusFilter = pill.dataset.ostatus;
      document
        .querySelectorAll('#admin-order-filters .pill')
        .forEach((p) => p.classList.toggle('active', p === pill));
      loadOrders();
    });

    let orderSearchTimer;
    document.getElementById('admin-order-search').addEventListener('input', (e) => {
      clearTimeout(orderSearchTimer);
      orderSearchTimer = setTimeout(() => {
        state.orderSearch = e.target.value.trim();
        loadOrders();
      }, 220);
    });

    document.getElementById('btn-refresh-orders').onclick = () => {
      loadStats();
      loadOrders();
    };

    document.getElementById('admin-orders-list').addEventListener('click', async (e) => {
      const saveBtn = e.target.closest('[data-save-order]');
      if (saveBtn) {
        const id = saveBtn.dataset.saveOrder;
        const status = document.querySelector(`[data-status-select="${id}"]`).value;
        const note = document.querySelector(`[data-admin-note="${id}"]`).value.trim();
        updateOrder(id, status, note);
        return;
      }

      const quickBtn = e.target.closest('[data-quick-status]');
      if (quickBtn) {
        const id = quickBtn.dataset.quickStatus;
        const next = quickBtn.dataset.next;
        const note = document.querySelector(`[data-admin-note="${id}"]`).value.trim();
        updateOrder(id, next, note);
        return;
      }

      const printBtn = e.target.closest('[data-print-order]');
      if (printBtn) {
        const order = state.orders.find((o) => String(o.id) === printBtn.dataset.printOrder);
        if (order) printOrderSlip(order);
        return;
      }

      const copyBtn = e.target.closest('[data-copy-address]');
      if (copyBtn) {
        const order = state.orders.find((o) => String(o.id) === copyBtn.dataset.copyAddress);
        if (!order) return;
        const text = [
          `Order: ${order.order_code}`,
          `Name: ${order.customer_name}`,
          `Phone: ${order.customer_phone}`,
          `Address: ${order.customer_address || ''}`,
          order.booking_date ? `Schedule: ${order.booking_date} ${order.booking_slot || ''}`.trim() : '',
          `Amount: ${formatMoney(order.total_amount, currency())} (${order.payment_method})`,
        ]
          .filter(Boolean)
          .join('\n');
        try {
          await navigator.clipboard.writeText(text);
          toast('Full address & delivery details copied!', 'success');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          toast('Full address & delivery details copied!', 'success');
        }
        return;
      }

      const delBtn = e.target.closest('[data-delete-order]');
      if (delBtn) {
        if (!confirm('Delete this booking permanently?')) return;
        try {
          await request(`/api/admin/orders/${delBtn.dataset.deleteOrder}`, {
            method: 'DELETE',
          });
          toast('Booking deleted');
          await Promise.all([loadStats(), loadOrders()]);
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Camera & Photo inputs
    document.getElementById('btn-open-camera').onclick = startCamera;
    document.getElementById('btn-close-camera').onclick = stopCamera;
    document.getElementById('btn-snap-photo').onclick = snapCameraPhoto;
    document.getElementById('btn-flip-camera').onclick = () => {
      state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    };
    document.getElementById('input-camera-file').addEventListener('change', (e) => {
      handleFileImages(e.target.files);
      e.target.value = '';
    });
    document.getElementById('input-gallery-file').addEventListener('change', (e) => {
      handleFileImages(e.target.files);
      e.target.value = '';
    });
    document.getElementById('btn-add-image-url').onclick = () => {
      const urlInput = document.getElementById('prod-image-url');
      const val = urlInput.value.trim();
      if (!val) {
        toast('Please paste an image URL first.', 'error');
        return;
      }
      addGalleryPhoto(val);
      urlInput.value = '';
      toast('Image URL added!', 'success');
    };
    document.getElementById('btn-clear-photo').onclick = () => {
      document.getElementById('prod-image-url').value = '';
      state.galleryImages = [];
      renderAdminPhotoGallery();
    };
    document.getElementById('photo-gallery-list').addEventListener('click', (e) => {
      const coverBtn = e.target.closest('[data-make-cover]');
      if (coverBtn) {
        const idx = Number(coverBtn.dataset.makeCover);
        if (idx > 0 && idx < state.galleryImages.length) {
          const [picked] = state.galleryImages.splice(idx, 1);
          state.galleryImages.unshift(picked);
          renderAdminPhotoGallery();
          toast('Updated Cover #1 photo!', 'success');
        }
        return;
      }
      const remBtn = e.target.closest('[data-remove-photo]');
      if (remBtn) {
        const idx = Number(remBtn.dataset.removePhoto);
        if (idx >= 0 && idx < state.galleryImages.length) {
          state.galleryImages.splice(idx, 1);
          renderAdminPhotoGallery();
        }
      }
    });

    document.getElementById('product-form').addEventListener('submit', saveProduct);
    document.getElementById('btn-cancel-edit').onclick = () => {
      resetProductForm();
      switchAdminTab('products');
    };
    document.getElementById('btn-go-add-product').onclick = () => {
      resetProductForm();
      switchAdminTab('add-product');
    };

    // Product search & actions
    let prodTimer;
    document.getElementById('admin-prod-search').addEventListener('input', (e) => {
      clearTimeout(prodTimer);
      prodTimer = setTimeout(() => {
        state.productSearch = e.target.value.trim();
        loadProducts();
      }, 220);
    });

    document.getElementById('admin-product-grid').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-prod]');
      if (editBtn) {
        const prod = state.products.find((p) => String(p.id) === editBtn.dataset.editProd);
        if (prod) startEditProduct(prod);
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-prod]');
      if (toggleBtn) {
        const prod = state.products.find((p) => String(p.id) === toggleBtn.dataset.toggleProd);
        if (!prod) return;
        try {
          await request(`/api/products/${prod.id}`, {
            method: 'PUT',
            body: JSON.stringify({ is_available: prod.is_available === 1 ? 0 : 1 }),
          });
          toast(prod.is_available === 1 ? 'Product hidden' : 'Product visible', 'success');
          loadProducts();
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }

      const delBtn = e.target.closest('[data-del-prod]');
      if (delBtn) {
        if (!confirm('Delete this product?')) return;
        try {
          await request(`/api/products/${delBtn.dataset.delProd}`, {
            method: 'DELETE',
          });
          toast('Product deleted');
          await Promise.all([loadStats(), loadProducts()]);
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });

    // Quick category chips
    const quickChips = document.getElementById('quick-category-chips');
    if (quickChips) {
      quickChips.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-pick-cat]');
        if (pill) {
          document.getElementById('prod-category').value = pill.dataset.pickCat;
        }
      });
    }

    // Store settings
    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await request('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            store_name: document.getElementById('set-name').value.trim(),
            store_tagline: document.getElementById('set-tagline').value.trim(),
            announcement_text: document.getElementById('set-announcement').value.trim(),
            store_phone: document.getElementById('set-phone').value.trim(),
            store_whatsapp: document.getElementById('set-whatsapp').value.trim(),
            store_hours: document.getElementById('set-hours').value.trim(),
            store_address: document.getElementById('set-address').value.trim(),
            currency_symbol: document.getElementById('set-currency').value.trim() || '₹',
          }),
        });
        state.settings = data.settings;
        document.getElementById('admin-brand-title').textContent = state.settings.store_name || 'Harnoor Collection';
        toast('Store settings saved!', 'success');
        loadStats();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  init();
})();
