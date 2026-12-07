(() => {
  const { request, escapeHtml, formatMoney, formatDate, toast, placeholderImg } =
    window.AppApi;

  const CATEGORY_ICONS = {
    All: '✨',
    'Suits & Kurtis': '👗',
    'Sarees & Lehengas': '🧣',
    Jewellery: '💍',
    'Handbags & Clutches': '👜',
    Footwear: '👡',
    'Cosmetics & Bangles': '💫',
    'Festive & Gifts': '🎁',
    'Home Decor': '🕯️',
  };

  function getCategoryIcon(cat) {
    if (CATEGORY_ICONS[cat]) return CATEGORY_ICONS[cat];
    const lower = String(cat || '').toLowerCase();
    if (lower.includes('suit') || lower.includes('kurti') || lower.includes('dress') || lower.includes('cloth')) return '👗';
    if (lower.includes('saree') || lower.includes('lehenga') || lower.includes('dupatta')) return '🧣';
    if (lower.includes('jewel') || lower.includes('ring') || lower.includes('ear') || lower.includes('neck')) return '💍';
    if (lower.includes('bag') || lower.includes('clutch') || lower.includes('purse')) return '👜';
    if (lower.includes('foot') || lower.includes('shoe') || lower.includes('jutti') || lower.includes('sandal')) return '👡';
    if (lower.includes('gift') || lower.includes('hamper')) return '🎁';
    if (lower.includes('cosmetic') || lower.includes('bangle') || lower.includes('makeup')) return '💄';
    if (lower.includes('home') || lower.includes('decor')) return '🕯️';
    return '🛍️';
  }

  const state = {
    settings: {
      store_name: 'Harnoor Collection',
      store_tagline: 'Exclusive collection — browse live products, reserve items & book online.',
      store_phone: '+91 8851796839',
      store_whatsapp: '918851796839',
      store_address: 'B-88 F-Block, Gali No 18, Kuwar Singh Nagar, Nangloi, New Delhi',
      store_hours: '',
      announcement_text: 'Welcome to Harnoor Collection • Contact: 8851796839',
      currency_symbol: '₹',
    },
    categories: [],
    categoryCounts: {},
    categoryThumbMap: {},
    products: [],
    activeCategory: 'All',
    searchQuery: '',
    sortBy: 'featured',
    priceRange: 'all',
    dealsOnly: false,
    inStockOnly: false,
    wishlistOnly: false,
    wishlist: loadJsonStorage('hc_wishlist', []),
    user: null,
    cart: loadJsonStorage('hc_cart', []),
    customerOrders: [],
    lastOrderStatuses: {},
    customerOrderFilter: 'All',
    lastTrackedPhone: localStorage.getItem('hc_last_phone') || '',
    savedLocation: loadObjectStorage('hc_location', { label: '', address: '' }),
    savedCheckout: loadObjectStorage('hc_checkout_prefill', { name: '', phone: '', address: '' }),
    activeView: 'shop',
    activeProductId: null,
    slideIdx: 0,
    cardPhotoIdx: {},
    lightbox: { photos: [], idx: 0, title: '' },
    otpEmail: '',
    otpIsNewUser: false,
    otpTimerId: null,
    deferredInstallPrompt: null,
  };

  function loadJsonStorage(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function loadObjectStorage(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveCart() {
    localStorage.setItem('hc_cart', JSON.stringify(state.cart));
    renderCartBadge();
  }

  function saveWishlist() {
    localStorage.setItem('hc_wishlist', JSON.stringify(state.wishlist));
    renderWishlistBadge();
  }

  function saveLocation(label, address) {
    state.savedLocation = { label: label || '', address: address || '' };
    localStorage.setItem('hc_location', JSON.stringify(state.savedLocation));
    if (address || label) {
      state.savedCheckout.address = address || label;
      localStorage.setItem('hc_checkout_prefill', JSON.stringify(state.savedCheckout));
    }
    renderLocationBadge();
    prefillAddressFromLocation(true);
  }

  function currency() {
    return state.settings.currency_symbol || '₹';
  }

  // Elements
  const viewShop = document.getElementById('view-shop');
  const viewProduct = document.getElementById('view-product');
  const viewDashboard = document.getElementById('view-dashboard');
  const viewProfile = document.getElementById('view-profile');
  const productGrid = document.getElementById('product-grid');
  const categorySection = document.getElementById('category-section');
  const categoryShowcase = document.getElementById('category-showcase');
  const drawerCategories = document.getElementById('drawer-categories');
  const filterDrawer = document.getElementById('filter-drawer');
  const searchInput = document.getElementById('search-input');
  const cartDrawer = document.getElementById('cart-drawer');
  const authModal = document.getElementById('auth-modal');
  const productModal = document.getElementById('product-modal');
  const confirmModal = document.getElementById('confirm-modal');
  const locationModal = document.getElementById('location-modal');
  const installModal = document.getElementById('install-modal');

  async function init() {
    setDefaultBookingDate();
    document.getElementById('footer-year').textContent = String(new Date().getFullYear());
    registerServiceWorker();
    updateNotificationButton();
    renderLocationBadge();
    tryAutoDetectLocationIfGranted();

    await Promise.all([loadStoreInfo(), loadCurrentUser()]);
    await loadProducts();
    renderCartBadge();
    renderWishlistBadge();
    updateActiveFilterCount();
    bindEvents();
    startCarouselAuto();
    startOrderStatusPolling();

    if (state.lastTrackedPhone && !state.user) {
      document.getElementById('track-phone').value = state.lastTrackedPhone;
    }

    if (window.location.hash === '#dashboard') {
      switchView('dashboard');
    } else if (window.location.hash === '#profile') {
      if (state.user) switchView('profile');
      else openAuthModal();
    } else if (/^#product-\d+$/.test(window.location.hash)) {
      const pid = Number(window.location.hash.replace('#product-', ''));
      if (pid) switchView('product', pid);
    }

    window.addEventListener('hashchange', () => {
      if (window.location.hash === '#dashboard') {
        if (state.activeView !== 'dashboard') switchView('dashboard');
      } else if (window.location.hash === '#profile') {
        if (state.user) {
          if (state.activeView !== 'profile') switchView('profile');
        } else {
          openAuthModal();
        }
      } else if (/^#product-\d+$/.test(window.location.hash)) {
        const pid = Number(window.location.hash.replace('#product-', ''));
        if (pid && (state.activeView !== 'product' || state.activeProductId !== pid)) {
          switchView('product', pid);
        }
      } else if (state.activeView !== 'shop') {
        switchView('shop');
      }
    });
  }

  // PWA Service Worker & Install Prompt
  function isStandaloneMode() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function updateMobileInstallBanner() {
    const banner = document.getElementById('mobile-install-banner');
    if (!banner) return;
    const dismissed = localStorage.getItem('hc_install_banner_dismissed') === '1';
    if (isStandaloneMode() || dismissed) {
      banner.classList.add('hidden');
    } else {
      banner.classList.remove('hidden');
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    updateMobileInstallBanner();
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      updateMobileInstallBanner();
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      const banner = document.getElementById('mobile-install-banner');
      if (banner) banner.classList.add('hidden');
    });
  }

  async function triggerInstallApp() {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      const choice = await state.deferredInstallPrompt.userChoice.catch(() => null);
      state.deferredInstallPrompt = null;
      if (choice && choice.outcome === 'accepted') {
        toast('Harnoor Collection installed as App!', 'success');
        const banner = document.getElementById('mobile-install-banner');
        if (banner) banner.classList.add('hidden');
      }
      return;
    }
    installModal.classList.add('open');
  }

  // Notifications API
  function updateNotificationButton() {
    const lbl = document.getElementById('notify-lbl');
    if (!lbl) return;
    if (!('Notification' in window)) {
      lbl.textContent = '🔔 Order Alerts';
      return;
    }
    if (Notification.permission === 'granted') {
      lbl.textContent = '🔔 Order Alerts Enabled';
    } else if (Notification.permission === 'denied') {
      lbl.textContent = '🔕 Alerts Blocked';
    } else {
      lbl.textContent = '🔔 Enable Order Alerts';
    }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) {
      toast('Browser notifications are not supported on this device.', 'error');
      return;
    }
    if (Notification.permission === 'granted') {
      sendBrowserNotification(
        state.settings.store_name || 'Harnoor Collection',
        'Live booking & order alerts are active!'
      );
      toast('Notifications are already enabled!', 'success');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Notifications were blocked in browser settings. Please allow them from the address bar lock icon.', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    updateNotificationButton();
    if (perm === 'granted') {
      sendBrowserNotification(
        state.settings.store_name || 'Harnoor Collection',
        'Alerts enabled! You will be notified about booking confirmations & status updates.'
      );
      toast('Notifications enabled!', 'success');
    } else {
      toast('Notifications permission not granted.');
    }
  }

  function sendBrowserNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, {
        body,
        icon: '/icons/icon-192.png',
      });
    } catch {
      // Ignore on restricted environments
    }
  }

  function startOrderStatusPolling() {
    setInterval(async () => {
      if (!state.user) return;
      try {
        const data = await request('/api/orders/my');
        const orders = data.orders || [];
        for (const o of orders) {
          const prev = state.lastOrderStatuses[o.id];
          if (prev && prev !== o.status) {
            const statusText =
              o.status === 'Shipping' ? 'Shipping (Out for Delivery)' : o.status;
            const msg = `Booking ${o.order_code} is now ${statusText}${o.admin_note ? `: ${o.admin_note}` : ''}`;
            toast(msg, 'success');
            sendBrowserNotification('Booking Status Updated', msg);
          }
          state.lastOrderStatuses[o.id] = o.status;
        }
        state.customerOrders = orders;
        if (state.activeView === 'dashboard') {
          renderCustomerOrders(orders);
        }
      } catch {
        // Silent background poll
      }
    }, 20000);
  }

  // Auto Location Detection
  function renderLocationBadge() {
    const el = document.getElementById('header-user-location');
    if (el) {
      el.textContent = state.savedLocation.label
        ? state.savedLocation.label
        : 'Allow Location';
    }
    const promptEl = document.getElementById('cart-location-prompt');
    if (promptEl) {
      const isDelivery = (document.getElementById('order-type')?.value || 'pickup') === 'delivery';
      const hasAddr = Boolean(
        state.savedLocation.label ||
          (document.getElementById('cust-address')?.value || '').trim()
      );
      promptEl.classList.toggle('hidden', !isDelivery || hasAddr);
    }
    const pdLocSpan = document.querySelector('#pd-set-loc span');
    if (pdLocSpan) {
      pdLocSpan.textContent = state.savedLocation.label || 'Set delivery area';
    }
  }

  function prefillAddressFromLocation(overwriteAuto = false) {
    const addrEl = document.getElementById('cust-address');
    const otpAddrEl = document.getElementById('otp-address');
    const profAddrEl = document.getElementById('prof-address');
    const bestAddress =
      state.savedLocation.address ||
      state.savedLocation.label ||
      state.user?.address ||
      state.savedCheckout.address ||
      '';
    if (bestAddress && addrEl && (!addrEl.value.trim() || overwriteAuto)) {
      addrEl.value = bestAddress;
    }
    if (bestAddress && otpAddrEl && !otpAddrEl.value.trim()) {
      otpAddrEl.value = bestAddress;
    }
    if (bestAddress && profAddrEl && !profAddrEl.value.trim()) {
      profAddrEl.value = bestAddress;
    }
  }

  async function tryAutoDetectLocationIfGranted(promptIfUnset = false) {
    if (state.savedLocation.label) return;
    if (!navigator.geolocation) return;
    try {
      if (navigator.permissions) {
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        if (perm.state === 'granted' || (promptIfUnset && perm.state === 'prompt')) {
          detectGpsLocation(true);
        }
      } else if (promptIfUnset) {
        detectGpsLocation(true);
      }
    } catch {
      if (promptIfUnset) detectGpsLocation(true);
    }
  }

  function detectGpsLocation(silent = false) {
    if (!navigator.geolocation) {
      if (!silent) toast('Location detection not supported on this browser.', 'error');
      return;
    }

    const msgEl = document.getElementById('gps-status-msg');
    if (!silent && msgEl) {
      msgEl.textContent = 'Detecting your GPS location...';
      msgEl.classList.remove('hidden');
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let label = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
        let fullAddress = label;

        try {
          const resp = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`
          );
          if (resp.ok) {
            const geo = await resp.json();
            const a = geo.address || {};
            const area = a.suburb || a.neighbourhood || a.village || a.town || a.city_district || '';
            const city = a.city || a.state_district || a.state || '';
            const pin = a.postcode || '';
            const shortParts = [area, city, pin].filter(Boolean);
            if (shortParts.length > 0) label = shortParts.join(', ');
            if (geo.display_name) fullAddress = geo.display_name;
          }
        } catch {
          // Keep coordinate fallback if offline
        }

        saveLocation(label, fullAddress);
        const locLabelInput = document.getElementById('loc-label');
        const locAddrInput = document.getElementById('loc-full-address');
        if (locLabelInput) locLabelInput.value = label;
        if (locAddrInput) locAddrInput.value = fullAddress;

        if (!silent) {
          if (msgEl) msgEl.textContent = `Detected: ${label}`;
          toast(`Location set to ${label}`, 'success');
        }
      },
      (err) => {
        if (!silent) {
          if (!locationModal.classList.contains('open')) {
            openLocationModal();
          }
          if (msgEl) {
            msgEl.textContent =
              'Location permission is off. Please allow Location in your browser or enter your address below.';
            msgEl.classList.remove('hidden');
          }
          toast(err.message || 'Location permission not granted.', 'error');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  function openLocationModal() {
    document.getElementById('loc-label').value = state.savedLocation.label || '';
    document.getElementById('loc-full-address').value = state.savedLocation.address || '';
    document.getElementById('gps-status-msg').classList.add('hidden');
    locationModal.classList.add('open');
  }

  function setDefaultBookingDate() {
    const input = document.getElementById('booking-date');
    const today = new Date().toISOString().slice(0, 10);
    if (input) {
      input.min = today;
      if (!input.value) input.value = today;
    }
  }

  function updateCheckoutOrderTypeLabels() {
    const orderType = document.getElementById('order-type')?.value || 'pickup';
    const isDelivery = orderType === 'delivery';
    const dateLbl = document.getElementById('booking-date-lbl');
    const slotLbl = document.getElementById('booking-slot-lbl');
    const addrField = document.getElementById('cust-address-field');
    const addrLbl = document.getElementById('cust-address-lbl');
    const addrInput = document.getElementById('cust-address');
    const pickupHint = document.getElementById('checkout-pickup-hint');
    const shopAddrSpan = document.getElementById('checkout-shop-address');

    if (dateLbl) {
      dateLbl.textContent = isDelivery
        ? 'Preferred Delivery Date *'
        : 'Shop Visit / Pickup Date *';
    }
    if (slotLbl) {
      slotLbl.textContent = isDelivery
        ? 'Delivery Time Slot *'
        : 'Pickup Time Slot *';
    }
    if (addrField) {
      addrField.classList.toggle('hidden', !isDelivery);
    }
    if (addrLbl) {
      addrLbl.textContent = 'Delivery Address * (Home Delivery)';
    }
    if (addrInput) {
      addrInput.required = isDelivery;
    }
    renderLocationBadge();
    if (pickupHint) {
      pickupHint.classList.toggle('hidden', isDelivery);
    }
    if (shopAddrSpan) {
      shopAddrSpan.textContent =
        state.settings.store_address ||
        'B-88 F-Block, Gali No 18, Kuwar Singh Nagar, Nangloi, New Delhi';
    }
  }

  function getWhatsAppBase() {
    const raw = String(
      state.settings.store_whatsapp || state.settings.store_phone || '918851796839'
    ).replace(/[^\d]/g, '');
    if (raw.length === 10) return `91${raw}`;
    return raw || '918851796839';
  }

  async function loadStoreInfo() {
    try {
      const data = await request('/api/store-info');
      state.settings = { ...state.settings, ...(data.settings || {}) };
      state.categories = data.categories || [];
      state.categoryCounts = data.categoryCounts || {};
      applyStoreBranding();
    } catch (err) {
      console.error(err);
    }
  }

  function applyStoreBranding() {
    const name = state.settings.store_name || 'Harnoor Collection';
    const tagline = state.settings.store_tagline || '';
    const phone = state.settings.store_phone || '+91 8851796839';
    const plainDigits = phone.replace(/[^\d]/g, '').slice(-10) || '8851796839';
    const addr = state.settings.store_address || 'B-88 F-Block, Gali No 18, Kuwar Singh Nagar, Nangloi, New Delhi';
    const rawHours = (state.settings.store_hours || '').trim();
    const hours = rawHours && rawHours !== 'Mon – Sun: 10:00 AM – 9:00 PM' ? rawHours : '';
    const waBase = getWhatsAppBase();
    const waUrl = `https://wa.me/${waBase}?text=${encodeURIComponent(
      `Hello ${name}, I would like to enquire about your products.`
    )}`;

    document.title = `${name} — Shop & Book Online`;
    document.getElementById('store-name-header').textContent = name;
    document.getElementById('brand-mark').textContent = name.slice(0, 1).toUpperCase();
    document.getElementById('announcement-bar').textContent =
      state.settings.announcement_text || `Welcome to ${name} • Contact: ${plainDigits}`;
    document.getElementById('hero-title').textContent = `${name} — Shop & Book Online`;
    document.getElementById('hero-tagline').textContent = tagline;
    document.getElementById('hero-phone').textContent = `📞 ${phone}`;
    document.getElementById('hero-address').textContent = `📍 ${addr}`;
    const heroHoursEl = document.getElementById('hero-hours');
    if (heroHoursEl) {
      heroHoursEl.textContent = hours ? `🕒 ${hours}` : '';
      heroHoursEl.style.display = hours ? '' : 'none';
    }
    document.getElementById('feature-phone').textContent = plainDigits;

    const subPhone = document.getElementById('subnav-phone');
    subPhone.textContent = `Order Desk: ${plainDigits}`;
    subPhone.href = `tel:${phone.replace(/\s+/g, '')}`;

    document.getElementById('footer-store-name').textContent = name;
    document.getElementById('footer-copy-name').textContent = name;
    document.getElementById('footer-tagline').textContent = tagline;
    const footerHoursEl = document.getElementById('footer-hours');
    if (footerHoursEl) {
      footerHoursEl.textContent = hours ? `🕒 ${hours}` : '';
      footerHoursEl.style.display = hours ? '' : 'none';
    }
    document.getElementById('footer-phone').textContent = phone;
    document.getElementById('footer-phone-link').href = `tel:${phone.replace(/\s+/g, '')}`;
    document.getElementById('footer-address').textContent = `📍 ${addr}`;
    updateCheckoutOrderTypeLabels();
    document.getElementById('footer-support-num').textContent = plainDigits;
    const polPhone = document.getElementById('footer-policy-phone');
    if (polPhone) polPhone.textContent = phone;
    document.getElementById('footer-whatsapp-link').href = waUrl;
    document.getElementById('whatsapp-fab').href = waUrl;
    document.getElementById('whatsapp-fab').textContent = `💬 WhatsApp: ${plainDigits}`;

    const searchCatSelect = document.getElementById('header-search-cat');
    const prevSel = searchCatSelect.value;
    searchCatSelect.innerHTML = ['All', ...state.categories]
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join('');
    if (state.categories.includes(prevSel)) searchCatSelect.value = prevSel;

    const subDyn = document.getElementById('subnav-dynamic-cats');
    subDyn.innerHTML = state.categories
      .slice(0, 7)
      .map(
        (cat) =>
          `<button type="button" class="subnav-item ${!state.wishlistOnly && state.activeCategory === cat ? 'active' : ''}" data-subcat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
      )
      .join('');

    const footerCats = document.getElementById('footer-categories');
    if (state.categories.length > 0) {
      footerCats.innerHTML = state.categories
        .slice(0, 8)
        .map(
          (cat) =>
            `<li><button type="button" data-footer-cat="${escapeHtml(cat)}" style="background:none; border:none; padding:0;">${escapeHtml(cat)}</button></li>`
        )
        .join('');
    } else {
      footerCats.innerHTML =
        '<li class="small" style="color:#cbb8bf;">Categories update automatically</li>';
    }
  }

  async function loadCurrentUser() {
    try {
      const data = await request('/api/auth/me');
      state.user = data.user && data.user.role === 'customer' ? data.user : null;
      renderAuthButton();
      prefillCheckoutFromUser();
    } catch {
      state.user = null;
      renderAuthButton();
    }
  }

  function prefillCheckoutFromUser() {
    const nameEl = document.getElementById('cust-name');
    const phoneEl = document.getElementById('cust-phone');
    const addrEl = document.getElementById('cust-address');

    const bestName = state.user?.name || state.savedCheckout.name || '';
    const bestPhone = state.user?.phone || state.savedCheckout.phone || state.lastTrackedPhone || '';
    const bestAddr =
      state.user?.address ||
      state.savedLocation.address ||
      state.savedLocation.label ||
      state.savedCheckout.address ||
      '';

    if (nameEl && !nameEl.value.trim() && bestName) nameEl.value = bestName;
    if (phoneEl && !phoneEl.value.trim() && bestPhone) phoneEl.value = bestPhone;
    if (addrEl && !addrEl.value.trim() && bestAddr) addrEl.value = bestAddr;
    prefillAddressFromLocation();
  }

  function renderAdminEntryPoints() {
    const headerSlot = document.getElementById('header-admin-slot');
    const mobileSlot = document.getElementById('mobile-admin-slot');
    const profileSlot = document.getElementById('profile-admin-slot');
    const canOpen = Boolean(state.user && state.user.can_open_admin && state.user.admin_path);

    if (!canOpen) {
      [headerSlot, mobileSlot, profileSlot].forEach((el) => {
        if (el) {
          el.innerHTML = '';
          el.classList.add('hidden');
        }
      });
      return;
    }

    const adminPath = state.user.admin_path;
    const openAdminPortal = () => {
      window.location.assign(adminPath);
    };

    if (headerSlot) {
      headerSlot.classList.remove('hidden');
      headerSlot.innerHTML = `
        <button type="button" class="mkt-nav-btn mkt-admin-btn" id="btn-header-admin" title="Open Admin Panel (Email OTP required)">
          <span class="nav-ico" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          </span>
          <span class="nav-copy">
            <span class="small-lbl">Store</span>
            <span class="main-lbl">Admin Panel</span>
          </span>
        </button>
      `;
      document.getElementById('btn-header-admin').onclick = openAdminPortal;
    }

    if (mobileSlot) {
      mobileSlot.classList.remove('hidden');
      mobileSlot.innerHTML = `
        <button type="button" class="mobile-icon-btn mobile-admin-pill" id="btn-mobile-admin" title="Open Admin Panel" aria-label="Open Admin Panel">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          <span>Admin</span>
        </button>
      `;
      document.getElementById('btn-mobile-admin').onclick = openAdminPortal;
    }

    if (profileSlot) {
      profileSlot.classList.remove('hidden');
      profileSlot.innerHTML = `
        <div class="admin-portal-banner">
          <div>
            <strong>Admin Panel Access</strong>
            <div class="small muted">Authorized for ${escapeHtml(state.user.email || '')} • Email OTP verification required</div>
          </div>
          <button type="button" class="btn btn-amber" id="btn-profile-admin" style="font-weight:700;">
            🛡️ Open Admin Panel →
          </button>
        </div>
      `;
      document.getElementById('btn-profile-admin').onclick = openAdminPortal;
    }
  }

  function renderAuthButton() {
    const smallLbl = document.getElementById('auth-small-lbl');
    const mainLbl = document.getElementById('auth-main-lbl');
    const mnavAuthLbl = document.getElementById('mnav-auth-lbl');
    if (state.user) {
      const firstName = state.user.name.split(' ')[0];
      smallLbl.textContent = `Namaste, ${firstName}`;
      mainLbl.textContent = 'My Profile';
      if (mnavAuthLbl) mnavAuthLbl.textContent = firstName || 'Profile';
    } else {
      smallLbl.textContent = 'Welcome';
      mainLbl.textContent = 'Sign In';
      if (mnavAuthLbl) mnavAuthLbl.textContent = 'Sign In';
    }
    renderAdminEntryPoints();
  }

  async function loadProducts() {
    const params = new URLSearchParams();
    if (state.searchQuery) params.set('q', state.searchQuery);
    if (state.activeCategory && state.activeCategory !== 'All') {
      params.set('category', state.activeCategory);
    }
    if (state.inStockOnly) params.set('inStock', '1');
    if (state.dealsOnly) params.set('dealsOnly', '1');
    if (state.sortBy) params.set('sort', state.sortBy);

    if (state.priceRange !== 'all') {
      const [minP, maxP] = state.priceRange.split('-');
      if (minP) params.set('minPrice', minP);
      if (maxP) params.set('maxPrice', maxP);
    }

    try {
      const data = await request(`/api/products?${params.toString()}`);
      state.products = data.products || [];
      if (
        !state.searchQuery &&
        state.activeCategory === 'All' &&
        !state.dealsOnly &&
        !state.inStockOnly &&
        state.priceRange === 'all'
      ) {
        state.allProducts = [...state.products];
      }
      for (const p of state.products) {
        if (p.category && !state.categoryThumbMap[p.category]) {
          const firstImg = Array.isArray(p.images) && p.images.length ? p.images[0] : p.image_url;
          if (firstImg) state.categoryThumbMap[p.category] = firstImg;
        }
      }
      renderCategoryShowcase();
      renderDrawerCategories();
      renderProducts();
      updateCatalogHeading();
      updateActiveFilterCount();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function updateActiveFilterCount() {
    let count = 0;
    if (state.activeCategory !== 'All') count++;
    if (state.priceRange !== 'all') count++;
    if (state.dealsOnly) count++;
    if (state.inStockOnly) count++;
    const badge = document.getElementById('active-filter-count');
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  function updateCatalogHeading() {
    const heading = document.getElementById('catalog-heading');
    if (state.wishlistOnly) {
      heading.textContent = 'Your Saved Wishlist';
    } else if (state.dealsOnly) {
      heading.textContent = "Today's Deals & Offers";
    } else if (state.activeCategory !== 'All') {
      heading.textContent = state.activeCategory;
    } else {
      heading.textContent = 'All Products';
    }
  }

  function renderCategoryShowcase() {
    if (state.categories.length === 0) {
      categorySection.classList.add('hidden');
      categoryShowcase.innerHTML = '';
      return;
    }

    categorySection.classList.remove('hidden');
    const totalCount = Object.values(state.categoryCounts).reduce((a, b) => a + b, 0);
    const allCats = ['All', ...state.categories];

    categoryShowcase.innerHTML = allCats
      .map((cat) => {
        const count = cat === 'All' ? totalCount : state.categoryCounts[cat] || 0;
        const active = !state.wishlistOnly && state.activeCategory === cat;
        const thumbUrl = cat === 'All' ? '' : state.categoryThumbMap[cat] || '';
        const thumbHtml = thumbUrl
          ? `<img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(cat)}" loading="lazy" />`
          : cat === 'All'
            ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`
            : escapeHtml(cat.slice(0, 1).toUpperCase());

        return `
          <button type="button" class="cat-card ${active ? 'active' : ''}" data-cat="${escapeHtml(cat)}">
            <span class="cat-card-thumb">${thumbHtml}</span>
            <span class="cat-card-meta">
              <span class="cat-card-name">${escapeHtml(cat === 'All' ? 'All Collection' : cat)}</span>
              <span class="cat-card-count">${count} ${count === 1 ? 'item' : 'items'}</span>
            </span>
          </button>`;
      })
      .join('');
  }

  function renderDrawerCategories() {
    const allCats = ['All', ...state.categories];
    drawerCategories.innerHTML = allCats
      .map((cat) => {
        const checked = state.activeCategory === cat ? 'checked' : '';
        return `
          <label class="filter-option">
            <input type="radio" name="drawer-cat" value="${escapeHtml(cat)}" ${checked} />
            <span>${getCategoryIcon(cat)} ${escapeHtml(cat)}</span>
          </label>`;
      })
      .join('');
  }

  function renderProducts() {
    let items = state.products;
    if (state.wishlistOnly) {
      const wishSet = new Set(state.wishlist);
      items = items.filter((p) => wishSet.has(p.id));
    }

    document.getElementById('results-count').textContent = `(${items.length} ${
      items.length === 1 ? 'item' : 'items'
    })`;

    if (items.length === 0) {
      const isCatalogEmpty =
        !state.searchQuery &&
        state.activeCategory === 'All' &&
        !state.inStockOnly &&
        !state.dealsOnly &&
        state.priceRange === 'all' &&
        !state.wishlistOnly;

      productGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div style="font-size:2.2rem; margin-bottom:8px;">🛍️</div>
          <h3 style="margin:0 0 6px;">${
            state.wishlistOnly
              ? 'Your wishlist is empty'
              : isCatalogEmpty
                ? 'Collection coming soon!'
                : 'No products match your filters'
          }</h3>
          <p style="margin:0 0 14px;">${
            state.wishlistOnly
              ? 'Click the ♡ icon on any product to save it for later.'
              : isCatalogEmpty
                ? 'Products added by Harnoor Collection will appear right here automatically.'
                : 'Try adjusting your search, price range, or category filters.'
          }</p>
          ${
            isCatalogEmpty
              ? `<a href="tel:${escapeHtml((state.settings.store_phone || '8851796839').replace(/\s+/g, ''))}" class="btn btn-amber btn-sm">Call Store: ${escapeHtml(state.settings.store_phone || '8851796839')}</a>`
              : '<button type="button" class="btn btn-primary btn-sm" id="btn-clear-empty-filters">Reset Filters</button>'
          }
        </div>`;
      const btn = document.getElementById('btn-clear-empty-filters');
      if (btn) btn.onclick = resetFilters;
      return;
    }

    const cur = currency();
    const wishSet = new Set(state.wishlist);

    function getPhotos(p) {
      if (Array.isArray(p.images) && p.images.length > 0) return p.images;
      return p.image_url ? [p.image_url] : [placeholderImg(p.name)];
    }

    productGrid.innerHTML = items
      .map((p) => {
        const available = p.is_available === 1 && p.stock > 0;
        const photos = getPhotos(p);
        const curIdx = Math.min(state.cardPhotoIdx[p.id] || 0, Math.max(0, photos.length - 1));
        const imgSrc = photos[curIdx] || placeholderImg(p.name);
        const discount =
          p.mrp && p.mrp > p.price
            ? Math.round(((p.mrp - p.price) / p.mrp) * 100)
            : 0;
        const isSaved = wishSet.has(p.id);
        const lowStock = available && p.stock <= 5;
        const reviewCount = Number(p.review_count || 0);
        const avgRating = Number(p.avg_rating || 0);
        const saveAmount = p.mrp && p.mrp > p.price ? p.mrp - p.price : 0;

        return `
          <article class="product-card" data-product-card="${p.id}">
            <div class="product-thumb" data-open-product="${p.id}">
              <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(p.name)}" loading="lazy" />
              <div class="product-badges">
                <div style="display:flex; gap:5px; flex-wrap:wrap;">
                  ${discount > 0 ? `<span class="tag tag-discount">${discount}% OFF</span>` : ''}
                  ${p.is_featured ? '<span class="tag tag-featured">★ Featured</span>' : ''}
                  ${!available ? '<span class="tag tag-out">Out of Stock</span>' : ''}
                </div>
                <button type="button" class="wish-btn ${isSaved ? 'saved' : ''}" data-wish="${p.id}" title="${isSaved ? 'Remove from Wishlist' : 'Save to Wishlist'}" aria-label="Save to Wishlist">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="${isSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                </button>
              </div>
              ${
                photos.length > 1
                  ? `<button type="button" class="card-slide-btn prev" data-card-slide="${p.id}" data-dir="-1" aria-label="Previous photo">‹</button>
                     <button type="button" class="card-slide-btn next" data-card-slide="${p.id}" data-dir="1" aria-label="Next photo">›</button>
                     <span class="photo-count-pill" data-card-counter="${p.id}">${curIdx + 1}/${photos.length} Photos</span>`
                  : ''
              }
              <span class="product-quick-view">${photos.length > 1 ? `View All ${photos.length} Photos →` : 'View Details →'}</span>
            </div>
            <div class="product-body">
              <div class="product-meta-row">
                <span class="product-cat">${escapeHtml(p.category)}</span>
                ${
                  reviewCount > 0
                    ? `<span class="card-rating-pill" title="${avgRating} stars from ${reviewCount} reviews">★ ${avgRating} (${reviewCount})</span>`
                    : `<span class="stock-pill ${!available ? 'out' : lowStock ? 'low' : ''}">
                        ${!available ? 'Sold Out' : lowStock ? `Only ${p.stock} left` : '● In Stock'}
                      </span>`
                }
              </div>
              <h3 class="product-title" data-open-product="${p.id}">${escapeHtml(p.name)}</h3>
              <p class="product-desc">${escapeHtml(p.description || 'Genuine quality • Ready for instant order & advance booking')}</p>
              <div class="product-price-row">
                <span class="price">${formatMoney(p.price, cur)}</span>
                ${p.mrp && p.mrp > p.price ? `<span class="mrp">${formatMoney(p.mrp, cur)}</span>` : ''}
                ${discount > 0 ? `<span class="off-pct">Save ${discount}%</span>` : ''}
                <span class="unit-label">/ ${escapeHtml(p.unit)}</span>
              </div>
              <div class="delivery-promise" style="${!available ? 'color:var(--danger);' : ''}">
                ${
                  !available
                    ? 'Currently unavailable'
                    : saveAmount > 0
                      ? `✓ Save ${formatMoney(saveAmount, cur)} • Store Pickup &amp; Delivery`
                      : '✓ Free Store Pickup &amp; Easy Booking'
                }
              </div>
              <div class="product-actions">
                <button type="button" class="btn-bag" data-add-cart="${p.id}" ${!available ? 'disabled' : ''}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                  <span>Add to Cart</span>
                </button>
                <button type="button" class="btn-book-now" data-quick-book="${p.id}" ${!available ? 'disabled' : ''}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                  <span>Book Now</span>
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function toggleWishlist(productId) {
    const idx = state.wishlist.indexOf(productId);
    if (idx === -1) {
      state.wishlist.push(productId);
      toast('Saved to Wishlist ♥', 'success');
    } else {
      state.wishlist.splice(idx, 1);
      toast('Removed from Wishlist');
    }
    saveWishlist();
    renderProducts();
  }

  function renderWishlistBadge() {
    const count = state.wishlist.length;
    document.getElementById('wish-count').textContent = String(count);
    document
      .getElementById('btn-wishlist-toggle')
      .classList.toggle('active', state.wishlistOnly);
    const mobileWishCount = document.getElementById('mobile-wish-count');
    const mobileWishBtn = document.getElementById('mobile-btn-wishlist');
    if (mobileWishCount) {
      mobileWishCount.textContent = String(count);
      mobileWishCount.classList.toggle('hidden', count <= 0);
    }
    if (mobileWishBtn) {
      mobileWishBtn.classList.toggle('active', state.wishlistOnly);
    }
  }

  function resetFilters() {
    state.activeCategory = 'All';
    state.searchQuery = '';
    state.inStockOnly = false;
    state.dealsOnly = false;
    state.priceRange = 'all';
    state.wishlistOnly = false;
    state.sortBy = 'featured';
    searchInput.value = '';
    document.getElementById('header-search-cat').value = 'All';
    document.getElementById('filter-instock').checked = false;
    document.getElementById('filter-deals').checked = false;
    document.getElementById('sort-select').value = 'featured';
    const allRadio = document.querySelector('input[name="price-range"][value="all"]');
    if (allRadio) allRadio.checked = true;
    renderWishlistBadge();
    applyStoreBranding();
    loadProducts();
  }

  function animateAddToCart(triggerBtn, sourceImgEl, fallbackImgUrl) {
    const desktopCartBtn = document.getElementById('btn-cart');
    const mobileCartBtn = document.querySelector('#mobile-bottom-nav [data-mnav="cart"]');
    const cartBtn =
      desktopCartBtn && desktopCartBtn.offsetParent !== null
        ? desktopCartBtn
        : mobileCartBtn || desktopCartBtn;
    if (triggerBtn) {
      const labelSpan = triggerBtn.querySelector('span');
      const prevHtml = triggerBtn.innerHTML;
      triggerBtn.classList.add('is-added');
      triggerBtn.innerHTML = '✓ Added to Bag';
      setTimeout(() => {
        if (document.body.contains(triggerBtn)) {
          triggerBtn.classList.remove('is-added');
          triggerBtn.innerHTML = prevHtml;
          if (!labelSpan && !triggerBtn.innerHTML) triggerBtn.textContent = 'Add to Cart';
        }
      }, 1450);
    }

    if (!cartBtn) return;
    const cartRect = cartBtn.getBoundingClientRect();
    const srcEl = sourceImgEl || triggerBtn;
    const srcRect = srcEl ? srcEl.getBoundingClientRect() : null;

    if (srcRect && fallbackImgUrl) {
      const flyer = document.createElement('img');
      flyer.src = fallbackImgUrl;
      flyer.className = 'flying-cart-thumb';
      const startW = Math.min(82, Math.max(46, srcRect.width * 0.35));
      const startH = Math.min(96, Math.max(46, srcRect.height * 0.35));
      flyer.style.left = `${srcRect.left + srcRect.width / 2 - startW / 2}px`;
      flyer.style.top = `${srcRect.top + srcRect.height / 2 - startH / 2}px`;
      flyer.style.width = `${startW}px`;
      flyer.style.height = `${startH}px`;
      flyer.style.opacity = '0.96';
      document.body.appendChild(flyer);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          flyer.style.left = `${cartRect.left + cartRect.width / 2 - 14}px`;
          flyer.style.top = `${cartRect.top + cartRect.height / 2 - 14}px`;
          flyer.style.width = '28px';
          flyer.style.height = '28px';
          flyer.style.opacity = '0.15';
          flyer.style.transform = 'scale(0.6) rotate(12deg)';
        });
      });

      setTimeout(() => flyer.remove(), 620);
    }

    setTimeout(() => {
      cartBtn.classList.remove('cart-pop');
      void cartBtn.offsetWidth;
      cartBtn.classList.add('cart-pop');
      setTimeout(() => cartBtn.classList.remove('cart-pop'), 600);
    }, 280);
  }

  function addToCart(productId, qty = 1, triggerBtn = null, sourceImgEl = null) {
    const product = state.products.find((p) => p.id === productId);
    if (!product || product.is_available !== 1 || product.stock <= 0) {
      toast('Product is currently unavailable.', 'error');
      return false;
    }

    const existing = state.cart.find((c) => c.product_id === productId);
    const nextQty = (existing ? existing.quantity : 0) + qty;
    if (nextQty > product.stock) {
      toast(`Only ${product.stock} ${product.unit} left in stock.`, 'error');
      return false;
    }

    const prodImg = product.image_url || placeholderImg(product.name);
    if (existing) {
      existing.quantity = nextQty;
    } else {
      state.cart.push({
        product_id: product.id,
        name: product.name,
        price: product.price,
        mrp: product.mrp || product.price,
        unit: product.unit,
        image_url: prodImg,
        quantity: qty,
      });
    }

    saveCart();
    animateAddToCart(triggerBtn, sourceImgEl, prodImg);
    toast(`Added "${product.name}" to Bag`, 'success');
    return true;
  }

  function renderCartBadge() {
    const count = state.cart.reduce((sum, item) => sum + item.quantity, 0);
    document.getElementById('cart-count').textContent = String(count);
    const mnavBadge = document.getElementById('mnav-cart-count');
    if (mnavBadge) {
      mnavBadge.textContent = String(count);
      mnavBadge.classList.toggle('hidden', count <= 0);
    }
  }

  function updateMobileBottomNav(overrideKey = null) {
    const nav = document.getElementById('mobile-bottom-nav');
    if (!nav) return;
    let activeKey = overrideKey;
    if (!activeKey) {
      if (cartDrawer.classList.contains('open')) activeKey = 'cart';
      else if (filterDrawer.classList.contains('open')) activeKey = 'categories';
      else if (state.activeView === 'dashboard') activeKey = 'bookings';
      else if (state.activeView === 'profile') activeKey = 'account';
      else activeKey = 'home';
    }
    nav.querySelectorAll('[data-mnav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mnav === activeKey);
    });
  }

  function openCartDrawer() {
    setDefaultBookingDate();
    renderCartContents();
    prefillCheckoutFromUser();
    updateCheckoutOrderTypeLabels();
    renderLocationBadge();
    cartDrawer.classList.add('open');
    updateMobileBottomNav('cart');
    // Prompt native browser Location permission automatically only for Home Delivery when address is unset
    const orderType = document.getElementById('order-type')?.value || 'pickup';
    const addrVal = (document.getElementById('cust-address')?.value || '').trim();
    if (orderType === 'delivery' && !addrVal && !state.savedLocation.label) {
      tryAutoDetectLocationIfGranted(true);
    }
  }

  function closeCartDrawer() {
    cartDrawer.classList.remove('open');
    updateMobileBottomNav();
  }

  function renderCartContents() {
    const container = document.getElementById('cart-items-container');
    const checkoutSec = document.getElementById('checkout-section');
    const summaryBox = document.getElementById('price-summary-box');
    const cur = currency();

    if (state.cart.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-size:2rem; margin-bottom:6px;">🛒</div>
          <p style="margin:0 0 10px;">Your cart is empty.</p>
          <button type="button" class="btn btn-amber btn-sm" id="btn-empty-browse">Browse Products</button>
        </div>`;
      checkoutSec.classList.add('hidden');
      const browseBtn = document.getElementById('btn-empty-browse');
      if (browseBtn) browseBtn.addEventListener('click', closeCartDrawer);
      return;
    }

    let totalPrice = 0;
    let totalMrp = 0;
    let totalQty = 0;

    container.innerHTML = state.cart
      .map((item) => {
        const line = item.price * item.quantity;
        const lineMrp = Math.max(item.mrp || item.price, item.price) * item.quantity;
        totalPrice += line;
        totalMrp += lineMrp;
        totalQty += item.quantity;

        return `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:11px 12px; margin-bottom:8px; background:var(--surface-alt); border:1px solid var(--border); border-radius:12px;">
            <div style="display:flex; align-items:center; gap:10px;">
              <img src="${escapeHtml(item.image_url)}" alt="" class="mini-thumb" style="width:52px; height:52px; border-radius:9px;" />
              <div>
                <div style="font-weight:700; font-size:0.93rem; text-transform:capitalize;">${escapeHtml(item.name)}</div>
                <div class="small">
                  <strong style="color:var(--primary);">${formatMoney(item.price, cur)}</strong>
                  ${item.mrp > item.price ? `<span class="mrp" style="margin-left:4px;">${formatMoney(item.mrp, cur)}</span>` : ''}
                  <span class="muted"> / ${escapeHtml(item.unit)}</span>
                </div>
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:5px; background:#fff; padding:4px; border:1px solid var(--border); border-radius:9px;">
              <button type="button" class="btn btn-sm" style="border:none; padding:4px 9px;" data-cart-dec="${item.product_id}">−</button>
              <span style="min-width:20px; text-align:center; font-weight:800;">${item.quantity}</span>
              <button type="button" class="btn btn-sm" style="border:none; padding:4px 9px;" data-cart-inc="${item.product_id}">+</button>
              <button type="button" class="btn btn-sm btn-danger" style="border:none; padding:4px 8px;" data-cart-del="${item.product_id}">✕</button>
            </div>
          </div>`;
      })
      .join('');

    const savings = Math.max(0, totalMrp - totalPrice);
    summaryBox.innerHTML = `
      <div class="small muted" style="font-weight:800; letter-spacing:0.04em;">PRICE DETAILS</div>
      <div class="price-summary-row">
        <span>Price (${totalQty} ${totalQty === 1 ? 'item' : 'items'})</span>
        <span>${formatMoney(totalMrp, cur)}</span>
      </div>
      ${
        savings > 0
          ? `<div class="price-summary-row" style="color:var(--emerald);">
               <span>Discount</span>
               <span>− ${formatMoney(savings, cur)}</span>
             </div>`
          : ''
      }
      <div class="price-summary-row">
        <span>Store Pickup / Booking</span>
        <span style="color:var(--emerald); font-weight:700;">FREE</span>
      </div>
      <div class="price-summary-row price-summary-total">
        <span>Total Payable</span>
        <span>${formatMoney(totalPrice, cur)}</span>
      </div>
      ${
        savings > 0
          ? `<div class="small" style="color:var(--emerald); font-weight:700;">You will save ${formatMoney(savings, cur)} on this order!</div>`
          : ''
      }
    `;

    checkoutSec.classList.remove('hidden');
    updateCartAuthGate();
  }

  function updateCartAuthGate() {
    const loginGate = document.getElementById('cart-login-gate');
    const form = document.getElementById('checkout-form');
    const locPrompt = document.getElementById('cart-location-prompt');
    if (loginGate) loginGate.classList.toggle('hidden', Boolean(state.user));
    if (form) form.classList.toggle('hidden', !state.user);
    if (locPrompt && !state.user) locPrompt.classList.add('hidden');
  }

  function getProductPhotos(p) {
    if (!p) return [];
    if (Array.isArray(p.images) && p.images.length > 0) return p.images;
    return p.image_url ? [p.image_url] : [placeholderImg(p.name)];
  }

  function renderLightbox() {
    const lb = document.getElementById('photo-lightbox');
    if (!lb) return;
    const { photos, idx, title } = state.lightbox;
    if (!photos.length) return;
    const safeIdx = ((idx % photos.length) + photos.length) % photos.length;
    state.lightbox.idx = safeIdx;

    document.getElementById('lb-title').textContent = title || 'Product Photos';
    document.getElementById('lb-counter').textContent = `${safeIdx + 1} / ${photos.length}`;
    document.getElementById('lb-main-img').src = photos[safeIdx];
    document.getElementById('lb-prev').style.display = photos.length > 1 ? '' : 'none';
    document.getElementById('lb-next').style.display = photos.length > 1 ? '' : 'none';

    const thumbsEl = document.getElementById('lb-thumbs');
    thumbsEl.innerHTML =
      photos.length > 1
        ? photos
            .map(
              (src, i) => `
                <button type="button" class="lightbox-thumb ${i === safeIdx ? 'active' : ''}" data-lb-idx="${i}">
                  <img src="${escapeHtml(src)}" alt="Photo ${i + 1}" />
                </button>
              `
            )
            .join('')
        : '';
  }

  function openPhotoLightbox(photos, startIdx = 0, title = 'Product Photos') {
    if (!photos || !photos.length) return;
    state.lightbox = { photos: [...photos], idx: startIdx, title };
    renderLightbox();
    document.getElementById('photo-lightbox').classList.add('open');
  }

  function closePhotoLightbox() {
    const lb = document.getElementById('photo-lightbox');
    if (lb) lb.classList.remove('open');
  }

  function renderReviewsMarkup(reviews) {
    if (!reviews || reviews.length === 0) {
      return `
        <div class="pd-review-card muted small">
          No customer reviews yet. Be the first to share your experience with this product!
        </div>`;
    }
    return reviews
      .map((r) => {
        const initials = String(r.reviewer_name || 'G')
          .trim()
          .split(/\s+/)
          .map((s) => s[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        const stars = '★'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 5))) +
          '☆'.repeat(Math.max(0, 5 - Math.min(5, Number(r.rating) || 5)));
        return `
          <div class="pd-review-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:8px;">
              <div style="display:flex; align-items:center; gap:10px;">
                <span class="pd-reviewer-avatar">${escapeHtml(initials || 'C')}</span>
                <div>
                  <div style="font-weight:700; font-size:0.9rem;">${escapeHtml(r.reviewer_name)}</div>
                  <div style="color:#f59e0b; font-size:0.86rem; letter-spacing:1px;">${stars}</div>
                </div>
              </div>
              <span class="small muted">${formatDate(r.created_at)}</span>
            </div>
            <p style="margin:0; font-size:0.88rem; color:var(--text); line-height:1.5;">${escapeHtml(r.comment)}</p>
          </div>`;
      })
      .join('');
  }

  function buildDescriptionBullets(descText, prod) {
    const raw = String(descText || '').trim();
    const parts = raw
      ? raw
          .split(/\n+|[•|]+|(?<=\.)\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    if (parts.length <= 1 && raw.includes(',')) {
      const commaParts = raw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 2);
      if (commaParts.length > 1) return commaParts;
    }
    if (parts.length > 0) return parts;
    return [
      `Authentic ${prod.category || 'Boutique'} craftsmanship curated by ${state.settings.store_name || 'Harnoor Collection'}.`,
      'Checked for finish, colour, and fabric quality before dispatch or counter pickup.',
      'Available for both advance Shop Pickup booking and scheduled Home Delivery.',
    ];
  }

  async function openProductPage(productId, initialPhotoIdx = 0) {
    state.activeProductId = productId;
    const container = document.getElementById('product-detail-container');
    const breadcrumb = document.getElementById('pd-breadcrumb');
    let p = state.products.find((item) => item.id === productId);

    if (p) {
      renderProductDetail(p, [], initialPhotoIdx, 1);
    } else if (container) {
      container.innerHTML = '<div class="empty-state">Loading product details...</div>';
    }

    try {
      const data = await request(`/api/products/${productId}`);
      p = data.product;
      const reviews = data.reviews || [];
      const existingIdx = state.products.findIndex((item) => item.id === p.id);
      if (existingIdx >= 0) {
        state.products[existingIdx] = p;
      } else {
        state.products.unshift(p);
      }
      if (breadcrumb) {
        breadcrumb.textContent = `Collection / ${p.category} / ${p.name}`;
      }
      const preservedQty = Math.max(1, Number(document.getElementById('pd-qty')?.value) || 1);
      renderProductDetail(p, reviews, initialPhotoIdx, preservedQty);
    } catch (err) {
      if (!p && container) {
        container.innerHTML = `<div class="empty-state"><h3>Product not found</h3><p>${escapeHtml(err.message)}</p></div>`;
      }
    }
  }

  function renderProductDetail(p, reviews = [], initialPhotoIdx = 0, initialQty = 1) {
    const container = document.getElementById('product-detail-container');
    const breadcrumb = document.getElementById('pd-breadcrumb');
    if (!container || !p) return;

    if (breadcrumb) {
      breadcrumb.textContent = `Collection / ${p.category} / ${p.name}`;
    }

    const cur = currency();
    const available = p.is_available === 1 && p.stock > 0;
    const isSaved = state.wishlist.includes(p.id);
    const discount =
      p.mrp && p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    const saveAmount = p.mrp && p.mrp > p.price ? p.mrp - p.price : 0;
    const photos = getProductPhotos(p);
    let activeIdx = Math.min(Math.max(0, initialPhotoIdx), photos.length - 1);
    const reviewCount = Number(p.review_count || reviews.length || 0);
    const avgRating = Number(p.avg_rating || 0);
    const maxQty = Math.max(1, Number(p.stock) || 1);
    const startQty = Math.min(maxQty, Math.max(1, Number(initialQty) || 1));
    const supports360 = photos.length >= 3;
    let selectedStars = 5;
    let is360Mode = false;
    let autoSpinTimer = null;
    const aboutBullets = buildDescriptionBullets(p.description, p);
    const deliverLabel = state.savedLocation.label || 'Set delivery area';

    container.innerHTML = `
      <div class="pd-shell-3col">
        <!-- COL 1: GALLERY -->
        <div class="pd-gallery-col">
          <div class="pd-gallery-wrap ${photos.length <= 1 ? 'single-photo' : ''}">
            ${
              photos.length > 1
                ? `<div class="pd-thumb-rail" id="pd-thumb-rail">
                    ${photos
                      .map(
                        (src, idx) => `
                          <button type="button" class="pd-rail-thumb ${idx === activeIdx ? 'active' : ''}" data-pd-idx="${idx}">
                            <img src="${escapeHtml(src)}" alt="${escapeHtml(p.name)} photo ${idx + 1}" />
                          </button>
                        `
                      )
                      .join('')}
                  </div>`
                : ''
            }
            <div class="pd-main-stage ${supports360 ? 'supports-360' : ''}" id="pd-main-stage">
              <img id="pd-main-img" src="${escapeHtml(photos[activeIdx])}" alt="${escapeHtml(p.name)}" draggable="false" title="${supports360 ? 'Drag left/right to rotate or click to view full size' : 'Click to view full size'}" />
              ${
                photos.length > 1
                  ? `<button type="button" class="pm-arrow prev" id="pd-prev-photo" aria-label="Previous photo">‹</button>
                     <button type="button" class="pm-arrow next" id="pd-next-photo" aria-label="Next photo">›</button>`
                  : ''
              }
              <span class="pm-photo-counter" id="pd-photo-counter">${activeIdx + 1} / ${photos.length}</span>
              ${
                supports360
                  ? `<button type="button" class="pd-360-badge" id="pd-toggle-360" title="Drag across photo to rotate through all angles">↻ 360° Spin</button>`
                  : ''
              }
            </div>
          </div>
          ${
            supports360
              ? `<div class="pd-360-bar hidden" id="pd-360-bar">
                   <button type="button" class="btn btn-sm btn-amber" id="pd-spin-play">▶ Auto Rotate</button>
                   <input type="range" id="pd-spin-slider" min="0" max="${photos.length - 1}" value="${activeIdx}" aria-label="Rotate angle" />
                   <span class="small muted" id="pd-spin-hint">Drag image ⇄</span>
                 </div>`
              : ''
          }
          <button type="button" class="pd-fullview-link" id="pd-zoom-photo">
            🔍 Click image to view full size (${photos.length} photo${photos.length === 1 ? '' : 's'})
          </button>
        </div>

        <!-- COL 2: EDITORIAL PRODUCT INFO, HIGHLIGHTS & SPECIFICATIONS -->
        <div class="pd-center-col">
          <div class="pd-brand-kicker">
            Visit the ${escapeHtml(state.settings.store_name || 'Harnoor Collection')} Store • ${escapeHtml(p.category)}
          </div>
          <h1 class="pd-title">${escapeHtml(p.name)}</h1>

          <button type="button" class="pd-rating-bar" id="pd-scroll-reviews">
            <span id="pd-avg-badge">${reviewCount > 0 ? `★ ${avgRating} / 5` : '☆ No Ratings Yet'}</span>
            <span class="muted" id="pd-review-count-badge">(${reviewCount} ${reviewCount === 1 ? 'Review' : 'Reviews'}) • Write a Review ↓</span>
          </button>

          <div class="pd-clean-price">
            <div class="pd-price-main-row">
              ${discount > 0 ? `<span class="pd-discount-pct">-${discount}%</span>` : ''}
              <span class="price" style="font-size:1.95rem;">${formatMoney(p.price, cur)}</span>
              <span class="unit-label">/ ${escapeHtml(p.unit)}</span>
            </div>
            ${
              p.mrp && p.mrp > p.price
                ? `<div class="small muted">M.R.P.: <span class="mrp">${formatMoney(p.mrp, cur)}</span> • You save <strong style="color:var(--emerald);">${formatMoney(saveAmount, cur)}</strong></div>`
                : ''
            }
            <div class="small muted" style="margin-top:2px;">Inclusive of all taxes</div>
          </div>

          <div class="pd-service-strip">
            <div class="pd-service-item">
              <span class="pd-service-ico" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
              </span>
              <span>Shop Pickup</span>
            </div>
            <div class="pd-service-item">
              <span class="pd-service-ico" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
              </span>
              <span>Home Delivery</span>
            </div>
            <div class="pd-service-item">
              <span class="pd-service-ico" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
              </span>
              <span>Pay on Delivery</span>
            </div>
            <div class="pd-service-item">
              <span class="pd-service-ico" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              </span>
              <span>100% Genuine</span>
            </div>
          </div>

          <div class="pd-spec-block">
            <h3 class="pd-subhead">Product Details</h3>
            <div class="pd-spec-table">
              <div class="pd-spec-row"><span>Brand</span><strong>${escapeHtml(state.settings.store_name || 'Harnoor Collection')}</strong></div>
              <div class="pd-spec-row"><span>Category</span><strong style="text-transform:capitalize;">${escapeHtml(p.category)}</strong></div>
              <div class="pd-spec-row"><span>Unit</span><strong>1 ${escapeHtml(p.unit)}</strong></div>
              <div class="pd-spec-row"><span>Availability</span><strong style="color:${available ? 'var(--emerald)' : 'var(--danger)'};">${available ? `In Stock (${p.stock} available)` : 'Out of Stock'}</strong></div>
              <div class="pd-spec-row"><span>Fulfillment</span><strong>Shop Pickup &amp; Home Delivery</strong></div>
            </div>
          </div>

          <div class="pd-about-block">
            <h3 class="pd-subhead">About this item</h3>
            <ul class="pd-about-list">
              ${aboutBullets.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
            </ul>
          </div>
        </div>

        <!-- COL 3: DEDICATED BUY & BOOK BOX -->
        <aside class="pd-buy-box">
          <div class="pd-buy-price" id="pd-buy-subtotal">${formatMoney(p.price * startQty, cur)}</div>
          <div class="small muted" id="pd-buy-unit-note">
            ${startQty > 1 ? `${formatMoney(p.price, cur)} × ${startQty} ${escapeHtml(p.unit)}` : `Price per ${escapeHtml(p.unit)} • Inclusive of taxes`}
          </div>

          <div class="pd-buy-delivery">
            <div><strong style="color:var(--emerald);">FREE Shop Pickup</strong> or scheduled <strong>Home Delivery</strong> by Date &amp; Time Slot</div>
            <button type="button" class="pd-loc-link" id="pd-set-loc">
              📍 Deliver to: <span>${escapeHtml(deliverLabel)}</span>
            </button>
          </div>

          <div class="pd-buy-stock ${!available ? 'out' : p.stock <= 3 ? 'low' : ''}">
            ${available ? (p.stock === 1 ? 'Only 1 piece left in stock!' : `In Stock (${p.stock} ${escapeHtml(p.unit)} ready)`) : 'Currently Out of Stock'}
          </div>

          <div class="pd-buy-qty-row">
            <label for="pd-qty" class="small" style="font-weight:700;">Quantity:</label>
            <div class="pd-qty-stepper">
              <button type="button" id="pd-qty-dec" aria-label="Decrease quantity">−</button>
              <input type="number" id="pd-qty" value="${startQty}" min="1" max="${maxQty}" ${!available ? 'disabled' : ''} />
              <button type="button" id="pd-qty-inc" aria-label="Increase quantity">+</button>
            </div>
          </div>

          <div class="pd-buy-actions">
            <button type="button" class="btn-bag" id="pd-add" ${!available ? 'disabled' : ''}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
              <span>Add to Cart</span>
            </button>
            <button type="button" class="btn-book-now" id="pd-book" ${!available ? 'disabled' : ''}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              <span>Buy / Book Now</span>
            </button>
          </div>

          <div class="pd-buy-meta">
            <div><span>Sold by</span><strong>${escapeHtml(state.settings.store_name || 'Harnoor Collection')}</strong></div>
            <div><span>Support</span><strong>${escapeHtml(state.settings.store_phone || '+91 8851796839')}</strong></div>
            <div><span>Payment</span><strong>Cash / UPI / At Store</strong></div>
          </div>

          <button type="button" class="btn pd-buy-wish" id="pd-wish">
            ${isSaved ? '♥ Saved in Wishlist' : '♡ Add to Wishlist'}
          </button>
        </aside>
      </div>

      <!-- CUSTOMER REVIEWS & RATINGS SECTION -->
      <div class="pd-reviews-section" id="pd-reviews-section">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:18px;">
          <h2 class="serif" style="margin:0; font-size:1.45rem;">Customer Reviews &amp; Ratings</h2>
          <span class="small muted" id="pd-reviews-sub">${reviewCount} verified customer review${reviewCount === 1 ? '' : 's'}</span>
        </div>

        <div class="pd-reviews-grid">
          <div class="pd-rating-card">
            <div style="display:flex; align-items:baseline; gap:10px; margin-bottom:10px;">
              <span style="font-size:2.3rem; font-weight:800; color:#4c0519; line-height:1;" id="pd-big-score">${reviewCount > 0 ? avgRating : '—'}</span>
              <div>
                <div style="color:#f59e0b; font-size:1.05rem;">★★★★★</div>
                <div class="small muted" id="pd-big-count">${reviewCount} total review${reviewCount === 1 ? '' : 's'}</div>
              </div>
            </div>

            <form id="pd-review-form" style="display:flex; flex-direction:column; gap:10px; padding-top:12px; border-top:1px solid #e5d8c5;">
              <strong style="font-size:0.94rem;">Write Your Review</strong>
              <div>
                <div class="small muted" style="margin-bottom:4px;">Your Rating *</div>
                <div class="pd-star-picker" id="pd-star-picker">
                  ${[1, 2, 3, 4, 5]
                    .map(
                      (n) => `<button type="button" class="pd-star-btn active" data-star="${n}" aria-label="${n} stars">★</button>`
                    )
                    .join('')}
                </div>
              </div>
              <div class="field">
                <label for="rev-name">Your Name *</label>
                <input type="text" id="rev-name" required placeholder="Enter your name" value="${escapeHtml(state.user?.name || state.savedCheckout?.name || '')}" />
              </div>
              <div class="field">
                <label for="rev-comment">Your Feedback *</label>
                <textarea id="rev-comment" rows="3" required placeholder="Share quality, fabric, design or delivery experience..."></textarea>
              </div>
              <button type="submit" class="btn btn-primary" id="btn-submit-review">Submit Review</button>
            </form>
          </div>

          <div class="pd-review-list" id="pd-review-list">
            ${renderReviewsMarkup(reviews)}
          </div>
        </div>
      </div>

      ${(() => {
        const pool = state.allProducts && state.allProducts.length ? state.allProducts : state.products;
        const sameCat = pool.filter(
          (item) => item.id !== p.id && item.is_available === 1 && item.category === p.category
        );
        const otherCat = pool.filter(
          (item) => item.id !== p.id && item.is_available === 1 && item.category !== p.category
        );
        const related = [...sameCat, ...otherCat].slice(0, 4);
        if (related.length === 0) return '';
        const headingText =
          sameCat.length > 0
            ? `More in ${p.category}`
            : `More from ${state.settings.store_name || 'Harnoor Collection'}`;

        return `
          <div class="pd-related-section" id="pd-related-section">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:14px;">
              <h2 class="serif" style="margin:0; font-size:1.35rem;">${escapeHtml(headingText)}</h2>
              <button type="button" class="btn btn-sm" id="pd-view-all-cat">View All ${sameCat.length > 0 ? escapeHtml(p.category) : 'Collection'} →</button>
            </div>
            <div class="pd-related-grid">
              ${related
                .map((rel) => {
                  const rImg = (Array.isArray(rel.images) && rel.images[0]) || rel.image_url || placeholderImg(rel.name);
                  return `
                    <article class="pd-related-card" data-related-id="${rel.id}">
                      <div class="pd-related-thumb">
                        <img src="${escapeHtml(rImg)}" alt="${escapeHtml(rel.name)}" loading="lazy" />
                      </div>
                      <div class="pd-related-body">
                        <div class="pd-related-cat">${escapeHtml(rel.category)}</div>
                        <div class="pd-related-name">${escapeHtml(rel.name)}</div>
                        <div class="pd-related-price">
                          <strong>${formatMoney(rel.price, cur)}</strong>
                          ${rel.mrp && rel.mrp > rel.price ? `<span class="mrp">${formatMoney(rel.mrp, cur)}</span>` : ''}
                        </div>
                      </div>
                    </article>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      })()}
    `;

    const updateGalleryPhoto = (nextIdx) => {
      activeIdx = ((nextIdx % photos.length) + photos.length) % photos.length;
      const mainImg = document.getElementById('pd-main-img');
      if (mainImg) mainImg.src = photos[activeIdx];
      const counter = document.getElementById('pd-photo-counter');
      if (counter) {
        counter.textContent = is360Mode
          ? `↻ Angle ${activeIdx + 1} / ${photos.length}`
          : `${activeIdx + 1} / ${photos.length}`;
      }
      const slider = document.getElementById('pd-spin-slider');
      if (slider) slider.value = String(activeIdx);
      document.querySelectorAll('#pd-thumb-rail .pd-rail-thumb').forEach((btn, i) => {
        btn.classList.toggle('active', i === activeIdx);
      });
    };

    const stopAutoSpin = () => {
      if (autoSpinTimer) {
        clearInterval(autoSpinTimer);
        autoSpinTimer = null;
      }
      const playBtn = document.getElementById('pd-spin-play');
      if (playBtn) playBtn.textContent = '▶ Auto Rotate';
    };

    const prevBtn = document.getElementById('pd-prev-photo');
    const nextBtn = document.getElementById('pd-next-photo');
    if (prevBtn) prevBtn.onclick = () => { stopAutoSpin(); updateGalleryPhoto(activeIdx - 1); };
    if (nextBtn) nextBtn.onclick = () => { stopAutoSpin(); updateGalleryPhoto(activeIdx + 1); };
    const thumbRail = document.getElementById('pd-thumb-rail');
    if (thumbRail) {
      thumbRail.addEventListener('click', (e) => {
        const tb = e.target.closest('[data-pd-idx]');
        if (tb) {
          stopAutoSpin();
          updateGalleryPhoto(Number(tb.dataset.pdIdx));
        }
      });
    }

    let suppressNextClick = false;
    if (supports360) {
      const stage = document.getElementById('pd-main-stage');
      const toggleBtn = document.getElementById('pd-toggle-360');
      const bar360 = document.getElementById('pd-360-bar');
      const playBtn = document.getElementById('pd-spin-play');
      const slider = document.getElementById('pd-spin-slider');

      toggleBtn.onclick = () => {
        is360Mode = !is360Mode;
        stage.classList.toggle('spin-active', is360Mode);
        toggleBtn.classList.toggle('active', is360Mode);
        toggleBtn.textContent = is360Mode ? '✕ Exit 360°' : '↻ 360° Spin';
        if (bar360) bar360.classList.toggle('hidden', !is360Mode);
        if (!is360Mode) stopAutoSpin();
        updateGalleryPhoto(activeIdx);
      };

      if (slider) {
        slider.addEventListener('input', (e) => {
          stopAutoSpin();
          updateGalleryPhoto(Number(e.target.value));
        });
      }

      if (playBtn) {
        playBtn.onclick = () => {
          if (autoSpinTimer) {
            stopAutoSpin();
          } else {
            playBtn.textContent = '⏸ Pause';
            autoSpinTimer = setInterval(() => {
              if (!document.getElementById('pd-main-img')) {
                stopAutoSpin();
                return;
              }
              updateGalleryPhoto(activeIdx + 1);
            }, 460);
          }
        };
      }

      let dragStartX = 0;
      let dragMoved = false;
      let startFrameIdx = activeIdx;
      stage.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        dragStartX = e.clientX;
        dragMoved = false;
        startFrameIdx = activeIdx;
        stage.classList.add('grabbing');
      });
      stage.addEventListener('pointermove', (e) => {
        if (!stage.classList.contains('grabbing')) return;
        const dx = e.clientX - dragStartX;
        if (Math.abs(dx) > 10) {
          dragMoved = true;
          stopAutoSpin();
          const step = Math.round(dx / 38);
          updateGalleryPhoto(startFrameIdx + step);
        }
      });
      const endDrag = () => {
        if (dragMoved) {
          suppressNextClick = true;
          setTimeout(() => { suppressNextClick = false; }, 120);
        }
        stage.classList.remove('grabbing');
      };
      stage.addEventListener('pointerup', endDrag);
      stage.addEventListener('pointercancel', endDrag);
      stage.addEventListener('pointerleave', endDrag);
    }

    document.getElementById('pd-main-img').onclick = () => {
      if (suppressNextClick) return;
      openPhotoLightbox(photos, activeIdx, p.name);
    };
    document.getElementById('pd-zoom-photo').onclick = () =>
      openPhotoLightbox(photos, activeIdx, p.name);

    document.getElementById('pd-scroll-reviews').onclick = () => {
      document.getElementById('pd-reviews-section').scrollIntoView({ behavior: 'smooth' });
    };
    document.getElementById('pd-set-loc').onclick = () => {
      if (!state.savedLocation.label) detectGpsLocation(false);
      else openLocationModal();
    };

    const qtyInput = document.getElementById('pd-qty');
    const syncQtySubtotal = (val) => {
      const clamped = Math.min(maxQty, Math.max(1, Number(val) || 1));
      qtyInput.value = String(clamped);
      const subEl = document.getElementById('pd-buy-subtotal');
      const unitNoteEl = document.getElementById('pd-buy-unit-note');
      if (subEl) subEl.textContent = formatMoney(p.price * clamped, cur);
      if (unitNoteEl) {
        unitNoteEl.textContent =
          clamped > 1
            ? `${formatMoney(p.price, cur)} × ${clamped} ${p.unit}`
            : `Price per ${p.unit} • Inclusive of taxes`;
      }
    };

    document.getElementById('pd-qty-dec').onclick = () => {
      const current = Number(qtyInput.value) || 1;
      if (current <= 1) return;
      syncQtySubtotal(current - 1);
    };
    document.getElementById('pd-qty-inc').onclick = () => {
      if (!available) return;
      const current = Number(qtyInput.value) || 1;
      if (current >= maxQty) {
        toast(`Only ${maxQty} ${p.unit} available in stock.`, 'error');
        return;
      }
      syncQtySubtotal(current + 1);
    };
    qtyInput.addEventListener('change', () => {
      const typed = Number(qtyInput.value) || 1;
      if (typed > maxQty) {
        toast(`Only ${maxQty} ${p.unit} available in stock.`, 'error');
      }
      syncQtySubtotal(typed);
    });

    document.getElementById('pd-wish').onclick = () => {
      toggleWishlist(p.id);
      document.getElementById('pd-wish').textContent = state.wishlist.includes(p.id)
        ? '♥ Saved in Wishlist'
        : '♡ Add to Wishlist';
    };

    document.getElementById('pd-add').onclick = (e) => {
      const qty = Math.max(1, Number(qtyInput.value) || 1);
      addToCart(p.id, qty, e.currentTarget, document.getElementById('pd-main-img'));
    };

    document.getElementById('pd-book').onclick = () => {
      const qty = Math.max(1, Number(qtyInput.value) || 1);
      if (!addToCart(p.id, qty)) return;
      if (!state.user) {
        state.pendingPostLogin = 'open_cart';
        toast('Please sign in to complete your booking!', 'error');
        openAuthModal();
        return;
      }
      openCartDrawer();
    };

    const relatedSec = document.getElementById('pd-related-section');
    if (relatedSec) {
      relatedSec.addEventListener('click', (e) => {
        const card = e.target.closest('[data-related-id]');
        if (card) {
          switchView('product', Number(card.dataset.relatedId), 0);
        }
      });
      const viewAllBtn = document.getElementById('pd-view-all-cat');
      if (viewAllBtn) {
        viewAllBtn.onclick = () => {
          switchView('shop');
          selectCategory(
            (state.allProducts || state.products).some(
              (item) => item.id !== p.id && item.category === p.category
            )
              ? p.category
              : 'All'
          );
        };
      }
    }

    const starPicker = document.getElementById('pd-star-picker');
    const paintStars = (val) => {
      starPicker.querySelectorAll('.pd-star-btn').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.star) <= val);
      });
    };
    starPicker.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-star]');
      if (!btn) return;
      selectedStars = Number(btn.dataset.star);
      paintStars(selectedStars);
    });

    document.getElementById('pd-review-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const subBtn = document.getElementById('btn-submit-review');
      subBtn.disabled = true;
      subBtn.textContent = 'Posting...';
      try {
        const res = await request(`/api/products/${p.id}/reviews`, {
          method: 'POST',
          body: JSON.stringify({
            reviewer_name: document.getElementById('rev-name').value.trim(),
            rating: selectedStars,
            comment: document.getElementById('rev-comment').value.trim(),
          }),
        });
        document.getElementById('rev-comment').value = '';
        p.avg_rating = res.avg_rating;
        p.review_count = res.review_count;

        const listData = await request(`/api/products/${p.id}/reviews`);
        document.getElementById('pd-review-list').innerHTML = renderReviewsMarkup(listData.reviews || []);
        document.getElementById('pd-avg-badge').textContent = `★ ${res.avg_rating} / 5`;
        document.getElementById('pd-review-count-badge').textContent = `(${res.review_count} ${res.review_count === 1 ? 'Review' : 'Reviews'}) • Write a Review ↓`;
        document.getElementById('pd-reviews-sub').textContent = `${res.review_count} verified customer review${res.review_count === 1 ? '' : 's'}`;
        document.getElementById('pd-big-score').textContent = String(res.avg_rating);
        document.getElementById('pd-big-count').textContent = `${res.review_count} total review${res.review_count === 1 ? '' : 's'}`;
        renderProducts();
        toast('Thank you! Your review is live.', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        subBtn.disabled = false;
        subBtn.textContent = 'Submit Review';
      }
    });
  }

  function openProductModal(productId, initialPhotoIdx = 0) {
    switchView('product', productId, initialPhotoIdx);
  }

  async function placeOrder(e) {
    e.preventDefault();
    if (state.cart.length === 0) return;
    if (!state.user) {
      state.pendingPostLogin = 'open_cart';
      toast('Please sign in with Email & OTP to book your order.', 'error');
      openAuthModal();
      return;
    }

    const btn = document.getElementById('btn-place-order');
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    try {
      const orderTypeVal = document.getElementById('order-type').value;
      const payload = {
        order_type: orderTypeVal,
        booking_date: document.getElementById('booking-date').value,
        booking_slot: document.getElementById('booking-slot').value,
        customer_name: document.getElementById('cust-name').value.trim(),
        customer_phone: document.getElementById('cust-phone').value.trim(),
        customer_address:
          orderTypeVal === 'delivery'
            ? document.getElementById('cust-address').value.trim()
            : '',
        payment_method: document.getElementById('payment-method').value,
        notes: document.getElementById('order-notes').value.trim(),
        items: state.cart.map((c) => ({
          product_id: c.product_id,
          quantity: c.quantity,
        })),
      };

      const data = await request('/api/orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const order = data.order;
      state.lastTrackedPhone = order.customer_phone;
      localStorage.setItem('hc_last_phone', order.customer_phone);
      state.savedCheckout = {
        name: order.customer_name || state.savedCheckout.name || '',
        phone: order.customer_phone || state.savedCheckout.phone || '',
        address: order.customer_address || state.savedCheckout.address || '',
      };
      localStorage.setItem('hc_checkout_prefill', JSON.stringify(state.savedCheckout));
      state.lastOrderStatuses[order.id] = order.status;

      state.cart = [];
      saveCart();
      closeCartDrawer();
      document.getElementById('order-notes').value = '';
      await Promise.all([loadStoreInfo(), loadProducts()]);

      sendBrowserNotification(
        `Booking Confirmed: ${order.order_code}`,
        `Total ${formatMoney(order.total_amount, currency())} • Status: ${order.status}`
      );

      showOrderConfirmation(order);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Place Order / Confirm Booking';
    }
  }

  function showOrderConfirmation(order) {
    const cur = currency();
    document.getElementById('conf-code').textContent = order.order_code;
    document.getElementById('conf-summary').innerHTML = `
      <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
        <span class="muted">Customer</span>
        <strong>${escapeHtml(order.customer_name)} (${escapeHtml(order.customer_phone)})</strong>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
        <span class="muted">Type</span>
        <strong style="text-transform:capitalize;">${escapeHtml(order.order_type)}</strong>
      </div>
      ${
        order.booking_date
          ? `<div style="display:flex; justify-content:space-between; margin-bottom:6px;">
               <span class="muted">Date &amp; Slot</span>
               <strong>${escapeHtml(order.booking_date)} ${order.booking_slot ? `(${escapeHtml(order.booking_slot)})` : ''}</strong>
             </div>`
          : ''
      }
      <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
        <span class="muted">Status</span>
        <span class="status-badge status-${escapeHtml(order.status)}">${escapeHtml(order.status)}</span>
      </div>
      <div style="display:flex; justify-content:space-between;">
        <span class="muted">Total Amount</span>
        <strong>${formatMoney(order.total_amount, cur)}</strong>
      </div>
    `;

    const itemsSummary = (order.items || [])
      .map((i) => `${i.product_name} x${i.quantity}`)
      .join(', ');
    const waMsg = `Hello ${state.settings.store_name || 'Harnoor Collection'}, I placed a booking (${order.order_code}) for ${itemsSummary}. Total: ${formatMoney(order.total_amount, cur)}. Date: ${order.booking_date || 'N/A'} ${order.booking_slot || ''}. Name: ${order.customer_name} (${order.customer_phone}).`;
    document.getElementById('conf-whatsapp').href = `https://wa.me/${getWhatsAppBase()}?text=${encodeURIComponent(waMsg)}`;

    confirmModal.classList.add('open');
  }

  function switchView(view, productId = null, initialPhotoIdx = 0) {
    state.activeView = view;
    viewShop.classList.toggle('hidden', view !== 'shop');
    if (viewProduct) viewProduct.classList.toggle('hidden', view !== 'product');
    viewDashboard.classList.toggle('hidden', view !== 'dashboard');
    if (viewProfile) viewProfile.classList.toggle('hidden', view !== 'profile');

    if (view === 'shop') {
      if (window.location.hash && window.location.hash !== '#') {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } else if (view === 'product' && productId) {
      window.location.hash = `product-${productId}`;
      openProductPage(productId, initialPhotoIdx);
    } else if (view === 'profile') {
      if (!state.user) {
        openAuthModal();
        return;
      }
      window.location.hash = 'profile';
      loadProfileView();
    } else if (view === 'dashboard') {
      window.location.hash = 'dashboard';
      loadCustomerDashboard();
    }
    updateMobileBottomNav();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function loadProfileView() {
    if (!state.user) return;
    const avatarEl = document.getElementById('profile-avatar');
    const nameEl = document.getElementById('profile-display-name');
    const metaEl = document.getElementById('profile-display-meta');
    if (avatarEl) {
      avatarEl.textContent = (state.user.name || 'U').trim().slice(0, 1).toUpperCase();
    }
    if (nameEl) nameEl.textContent = state.user.name || 'My Profile';
    if (metaEl) {
      const parts = [state.user.email || '', state.user.phone ? `+91 ${state.user.phone}` : ''].filter(Boolean);
      metaEl.textContent = parts.join(' • ');
    }
    document.getElementById('prof-name').value = state.user.name || '';
    document.getElementById('prof-phone').value = state.user.phone || '';
    document.getElementById('prof-address').value =
      state.user.address || state.savedLocation.address || '';
  }

  async function loadCustomerDashboard() {
    const authActions = document.getElementById('dashboard-auth-actions');
    const subtitle = document.getElementById('dashboard-subtitle');
    const tabsEl = document.getElementById('customer-order-tabs');

    if (state.user) {
      subtitle.textContent = `Signed in as ${state.user.name} (+91 ${state.user.phone})`;
      const showAdminBtn = Boolean(state.user.can_open_admin && state.user.admin_path);
      authActions.innerHTML = `
        ${showAdminBtn ? '<button type="button" class="btn btn-sm btn-amber" id="dash-open-admin">🛡️ Admin Panel</button>' : ''}
        <button type="button" class="btn btn-sm" id="dash-refresh">↻ Refresh</button>
        <button type="button" class="btn btn-sm btn-danger" id="dash-logout">Sign Out</button>
      `;
      if (showAdminBtn) {
        const adminPath = state.user.admin_path;
        document.getElementById('dash-open-admin').onclick = () => {
          window.location.assign(adminPath);
        };
      }
      document.getElementById('dash-refresh').onclick = loadCustomerDashboard;
      document.getElementById('dash-logout').onclick = logout;

      try {
        const data = await request('/api/orders/my');
        state.customerOrders = data.orders || [];
        for (const o of state.customerOrders) {
          state.lastOrderStatuses[o.id] = o.status;
        }
        tabsEl.classList.toggle('hidden', state.customerOrders.length === 0);
        renderCustomerOrders(state.customerOrders);
      } catch (err) {
        toast(err.message, 'error');
      }
    } else {
      subtitle.textContent = 'Track your orders & bookings using your mobile number or sign in.';
      authActions.innerHTML = `
        <button type="button" class="btn btn-amber btn-sm" id="dash-login">Sign In / Sign Up</button>
      `;
      document.getElementById('dash-login').onclick = openAuthModal;
      tabsEl.classList.add('hidden');

      if (state.lastTrackedPhone) {
        document.getElementById('track-phone').value = state.lastTrackedPhone;
        await trackOrdersByPhone(state.lastTrackedPhone, '');
      } else {
        renderCustomerOrders([]);
      }
    }
  }

  async function trackOrdersByPhone(phone, orderCode) {
    try {
      const params = new URLSearchParams({ phone });
      if (orderCode) params.set('orderCode', orderCode);
      const data = await request(`/api/orders/track?${params.toString()}`);
      state.lastTrackedPhone = phone;
      localStorage.setItem('hc_last_phone', phone);
      state.customerOrders = data.orders || [];
      document
        .getElementById('customer-order-tabs')
        .classList.toggle('hidden', state.customerOrders.length === 0);
      renderCustomerOrders(state.customerOrders);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderCustomerOrders(allOrders) {
    const listEl = document.getElementById('customer-orders-list');
    const cur = currency();

    const filteredOrders =
      state.customerOrderFilter === 'All'
        ? allOrders
        : allOrders.filter((o) => o.status === state.customerOrderFilter);

    if (filteredOrders.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3 style="margin:0 0 6px;">No bookings found</h3>
          <p style="margin:0 0 14px;">Browse Harnoor Collection and place your first booking.</p>
          <button type="button" class="btn btn-amber btn-sm" id="empty-go-shop">Start Shopping</button>
        </div>`;
      const btn = document.getElementById('empty-go-shop');
      if (btn) btn.onclick = () => switchView('shop');
      return;
    }

    listEl.innerHTML = filteredOrders
      .map((order) => {
        const isDelivery = order.order_type === 'delivery';
        const steps = isDelivery
          ? [
              { key: 'Pending', label: 'Pending' },
              { key: 'Confirmed', label: 'Confirmed' },
              { key: 'Shipping', label: 'Shipping' },
              { key: 'Completed', label: 'Delivered' },
            ]
          : [
              { key: 'Pending', label: 'Pending' },
              { key: 'Confirmed', label: 'Confirmed' },
              { key: 'Ready', label: 'Ready' },
              { key: 'Completed', label: 'Completed' },
            ];
        const currentIdx = steps.findIndex((s) => s.key === order.status);
        const isCancelled = order.status === 'Cancelled';
        const canCancel = ['Pending', 'Confirmed'].includes(order.status);
        const cancelledByWho =
          order.cancelled_by === 'customer'
            ? 'You (Customer)'
            : order.cancelled_by === 'owner'
              ? 'Store Owner'
              : 'Store';

        const stepperHtml = isCancelled
          ? `<div class="small" style="color:var(--danger); background:#fef2f2; border:1px solid #fecaca; border-radius:8px; padding:8px 11px; font-weight:700; margin:10px 0;">
               ✕ Cancelled by ${escapeHtml(cancelledByWho)}${order.cancelled_at ? ` • ${formatDate(order.cancelled_at)}` : ''} (Locked)
             </div>`
          : `<div class="stepper">
              ${steps
                .map((st, idx) => {
                  const done = currentIdx >= idx;
                  return `
                    <div class="step ${done ? 'done' : ''}">
                      <span class="step-dot">${done ? '✓' : idx + 1}</span>
                      <span>${st.label}</span>
                    </div>
                    ${idx < steps.length - 1 ? `<span class="step-line ${currentIdx > idx ? 'done' : ''}"></span>` : ''}
                  `;
                })
                .join('')}
            </div>`;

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

        return `
          <div class="order-card">
            <div class="order-top">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <strong style="font-size:1.06rem;">${escapeHtml(order.order_code)}</strong>
                  <span class="status-badge status-${escapeHtml(order.status)}">${escapeHtml(order.status)}</span>
                  <span class="tag" style="text-transform:capitalize;">${order.order_type === 'delivery' ? 'Home Delivery' : order.order_type === 'pickup' ? 'Shop Pickup' : 'Shop Booking'}</span>
                </div>
                <div class="small muted" style="margin-top:4px;">
                  Placed: ${formatDate(order.created_at)}
                  ${order.booking_date ? ` • Scheduled: <strong>${escapeHtml(order.booking_date)}</strong>` : ''}
                  ${order.booking_slot ? ` (${escapeHtml(order.booking_slot)})` : ''}
                </div>
              </div>
              <div style="text-align:right;">
                <div class="small muted">${escapeHtml(order.payment_method)}</div>
                <div style="font-size:1.18rem; font-weight:800;">${formatMoney(order.total_amount, cur)}</div>
              </div>
            </div>

            ${stepperHtml}

            <div class="order-items">${itemsHtml}</div>

            ${
              isDelivery && order.customer_address
                ? `<div class="small muted"><strong>Delivery Address:</strong> ${escapeHtml(order.customer_address)}</div>`
                : ''
            }
            ${
              order.notes
                ? `<div class="small muted"><strong>Your Note:</strong> ${escapeHtml(order.notes)}</div>`
                : ''
            }
            ${
              order.admin_note
                ? `<div class="small" style="margin-top:6px; padding:8px 10px; background:var(--blue-soft); color:#1e40af; border-radius:8px;">
                     <strong>Store Update:</strong> ${escapeHtml(order.admin_note)}
                   </div>`
                : ''
            }

            <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:12px; flex-wrap:wrap;">
              ${
                canCancel
                  ? `<button type="button" class="btn btn-sm btn-danger" data-cancel-order="${order.id}" data-cancel-phone="${escapeHtml(order.customer_phone)}">Cancel Booking</button>`
                  : ''
              }
              <button type="button" class="btn btn-sm" data-print-invoice="${order.id}">🖨️ Invoice</button>
              <button type="button" class="btn btn-sm btn-amber" data-reorder="${order.id}">Buy Again</button>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-cancel-order]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('Cancel this booking? Once cancelled, it cannot be changed again.')) return;
        try {
          await request(`/api/orders/${btn.dataset.cancelOrder}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ phone: btn.dataset.cancelPhone }),
          });
          toast('Booking cancelled & stock restored', 'success');
          await loadProducts();
          await loadCustomerDashboard();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    listEl.querySelectorAll('[data-print-invoice]').forEach((btn) => {
      btn.onclick = () => {
        const order = allOrders.find((o) => String(o.id) === btn.dataset.printInvoice);
        if (order) printInvoice(order);
      };
    });

    listEl.querySelectorAll('[data-reorder]').forEach((btn) => {
      btn.onclick = () => {
        const order = allOrders.find((o) => String(o.id) === btn.dataset.reorder);
        if (!order) return;
        let added = 0;
        for (const it of order.items || []) {
          if (it.product_id && addToCart(it.product_id, it.quantity)) {
            added++;
          }
        }
        if (added > 0) openCartDrawer();
      };
    });
  }

  function printInvoice(order) {
    const cur = currency();
    const win = window.open('', '_blank', 'width=540,height=720');
    if (!win) {
      toast('Please allow popups to view invoice.', 'error');
      return;
    }
    const rows = (order.items || [])
      .map(
        (it) =>
          `<tr>
            <td style="padding:7px 0; border-bottom:1px solid #eee;">${escapeHtml(it.product_name)} × ${it.quantity}</td>
            <td style="padding:7px 0; border-bottom:1px solid #eee; text-align:right;">${formatMoney(it.line_total, cur)}</td>
          </tr>`
      )
      .join('');

    win.document.write(`
      <!DOCTYPE html>
      <html><head><title>Invoice ${escapeHtml(order.order_code)}</title></head>
      <body style="font-family:system-ui, sans-serif; padding:26px; max-width:460px; margin:0 auto;">
        <h2 style="margin:0 0 4px;">${escapeHtml(state.settings.store_name || 'Harnoor Collection')}</h2>
        <div style="color:#555; font-size:13px; margin-bottom:14px;">${escapeHtml(state.settings.store_phone || '')} • ${escapeHtml(state.settings.store_address || '')}</div>
        <hr/>
        <p style="font-size:14px;">
          <strong>Booking / Order ID:</strong> ${escapeHtml(order.order_code)}<br/>
          <strong>Status:</strong> ${escapeHtml(order.status)} (${escapeHtml(order.order_type)})<br/>
          <strong>Customer:</strong> ${escapeHtml(order.customer_name)} (+91 ${escapeHtml(order.customer_phone)})<br/>
          ${order.order_type === 'delivery' && order.customer_address ? `<strong>Delivery Address:</strong> ${escapeHtml(order.customer_address)}<br/>` : ''}
          ${order.booking_date ? `<strong>Scheduled Date:</strong> ${escapeHtml(order.booking_date)} ${order.booking_slot ? `(${escapeHtml(order.booking_slot)})` : ''}<br/>` : ''}
        </p>
        <table style="width:100%; border-collapse:collapse;">${rows}</table>
        <h3 style="text-align:right; margin-top:12px;">Total: ${formatMoney(order.total_amount, cur)}</h3>
        <p style="font-size:12px; color:#666;">Payment: ${escapeHtml(order.payment_method)}</p>
        <script>window.print();</script>
      </body></html>
    `);
    win.document.close();
  }

  // OTP Auth Modal Logic (Real Email OTP)
  function resetOtpModal() {
    if (state.otpTimerId) clearInterval(state.otpTimerId);
    document.getElementById('otp-step1-form').classList.remove('hidden');
    document.getElementById('otp-step2-form').classList.add('hidden');
    document.getElementById('otp-new-user-fields').classList.add('hidden');
    document.getElementById('otp-code').value = '';
    document.getElementById('otp-name').value = '';
    document.getElementById('otp-phone').value = '';
    document.getElementById('otp-address').value = state.savedLocation.address || state.savedLocation.label || '';
    document.getElementById('otp-name').required = false;
    document.getElementById('otp-phone').required = false;
  }

  function openAuthModal() {
    if (state.user) {
      switchView('profile');
      return;
    }
    resetOtpModal();
    authModal.classList.add('open');
    setTimeout(() => document.getElementById('otp-email').focus(), 50);
  }

  function startOtpCountdown() {
    if (state.otpTimerId) clearInterval(state.otpTimerId);
    const resendBtn = document.getElementById('btn-resend-otp');
    const timerText = document.getElementById('otp-timer-text');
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
        timerText.textContent = `OTP valid for ${m}:${s}`;
        expiryLeft--;
      } else {
        timerText.textContent = 'OTP expired. Please resend.';
        clearInterval(state.otpTimerId);
      }
    };
    tick();
    state.otpTimerId = setInterval(tick, 1000);
  }

  async function sendOtpRequest(emailRaw) {
    const data = await request('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email: emailRaw }),
    });
    state.otpEmail = data.email;
    state.otpIsNewUser = data.isNewUser;

    document.getElementById('otp-target-email').textContent = data.email;
    document.getElementById('otp-step1-form').classList.add('hidden');
    document.getElementById('otp-step2-form').classList.remove('hidden');

    const newFields = document.getElementById('otp-new-user-fields');
    const nameInput = document.getElementById('otp-name');
    const phoneInput = document.getElementById('otp-phone');
    if (data.isNewUser) {
      newFields.classList.remove('hidden');
      nameInput.required = true;
      phoneInput.required = true;
    } else {
      newFields.classList.add('hidden');
      nameInput.required = false;
      phoneInput.required = false;
    }

    startOtpCountdown();
    document.getElementById('otp-code').focus();
    toast('OTP sent to your email!', 'success');
  }

  async function logout() {
    await request('/api/auth/logout', { method: 'POST' });
    state.user = null;
    renderAuthButton();
    updateCartAuthGate();
    toast('Signed out');
    if (state.activeView === 'profile') {
      switchView('shop');
    } else if (state.activeView === 'dashboard') {
      loadCustomerDashboard();
    }
  }

  function selectCategory(cat) {
    state.wishlistOnly = false;
    state.dealsOnly = false;
    state.activeCategory = cat;
    document.getElementById('filter-deals').checked = false;
    document.getElementById('header-search-cat').value =
      state.categories.includes(cat) ? cat : 'All';
    renderWishlistBadge();
    applyStoreBranding();
    loadProducts();
  }

  // Hero Carousel
  function showSlide(idx) {
    const slides = document.querySelectorAll('.hero-slide');
    const dots = document.querySelectorAll('.carousel-dot');
    if (!slides.length) return;
    state.slideIdx = (idx + slides.length) % slides.length;
    slides.forEach((s, i) => s.classList.toggle('active', i === state.slideIdx));
    dots.forEach((d, i) => d.classList.toggle('active', i === state.slideIdx));
  }

  function startCarouselAuto() {
    setInterval(() => {
      if (state.activeView === 'shop') {
        showSlide(state.slideIdx + 1);
      }
    }, 5500);
  }

  function bindEvents() {
    // Location Modal & Native Permission Prompt
    document.getElementById('btn-location-open').onclick = () => {
      if (!state.savedLocation.label) {
        detectGpsLocation(false);
      } else {
        openLocationModal();
      }
    };
    const profLocBtn = document.getElementById('btn-profile-location');
    if (profLocBtn) profLocBtn.onclick = openLocationModal;
    const promptDetectBtn = document.getElementById('btn-prompt-detect-loc');
    if (promptDetectBtn) {
      promptDetectBtn.onclick = () => detectGpsLocation(false);
    }
    document.getElementById('order-type').addEventListener('change', (e) => {
      updateCheckoutOrderTypeLabels();
      if (e.target.value === 'delivery') {
        const addrVal = (document.getElementById('cust-address')?.value || '').trim();
        if (!addrVal && !state.savedLocation.label) {
          detectGpsLocation(false);
        }
      }
    });
    document.getElementById('close-location').onclick = () =>
      locationModal.classList.remove('open');
    locationModal.addEventListener('click', (e) => {
      if (e.target === locationModal) locationModal.classList.remove('open');
    });
    document.getElementById('btn-detect-gps').onclick = () => detectGpsLocation(false);
    document.getElementById('btn-cart-detect-loc').onclick = () => detectGpsLocation(false);
    document.getElementById('cust-address').addEventListener('focus', (e) => {
      if (!e.target.value.trim()) {
        prefillAddressFromLocation(false);
        if (!e.target.value.trim() && !state.savedLocation.label) {
          tryAutoDetectLocationIfGranted(true);
        }
      }
    });
    const backBtn = document.getElementById('btn-pd-back');
    if (backBtn) backBtn.onclick = () => switchView('shop');
    const profBackBtn = document.getElementById('btn-profile-back');
    if (profBackBtn) profBackBtn.onclick = () => switchView('shop');
    const profLogoutBtn = document.getElementById('btn-profile-logout');
    if (profLogoutBtn) profLogoutBtn.onclick = logout;
    const cartSigninBtn = document.getElementById('btn-cart-signin');
    if (cartSigninBtn) {
      cartSigninBtn.onclick = () => {
        state.pendingPostLogin = 'open_cart';
        openAuthModal();
      };
    }
    document.getElementById('location-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const label = document.getElementById('loc-label').value.trim();
      const addr = document.getElementById('loc-full-address').value.trim();
      saveLocation(label, addr || label);
      locationModal.classList.remove('open');
      toast('Location saved!', 'success');
    });

    // Notifications & App Install (inside Profile, Mobile Header & Footer)
    document.getElementById('btn-notify-perm').onclick = requestNotificationPermission;
    document.getElementById('btn-install-app').onclick = triggerInstallApp;
    document.getElementById('footer-install').onclick = triggerInstallApp;
    const mobileInstallBtn = document.getElementById('mobile-btn-install');
    if (mobileInstallBtn) mobileInstallBtn.onclick = triggerInstallApp;
    const mobileBannerInstall = document.getElementById('mobile-banner-install-btn');
    if (mobileBannerInstall) mobileBannerInstall.onclick = triggerInstallApp;
    const mobileBannerDismiss = document.getElementById('mobile-banner-dismiss');
    if (mobileBannerDismiss) {
      mobileBannerDismiss.onclick = () => {
        localStorage.setItem('hc_install_banner_dismissed', '1');
        updateMobileInstallBanner();
      };
    }
    document.getElementById('close-install').onclick = () =>
      installModal.classList.remove('open');
    installModal.addEventListener('click', (e) => {
      if (e.target === installModal) installModal.classList.remove('open');
    });

    // Carousel controls
    document.getElementById('carousel-prev').onclick = () => showSlide(state.slideIdx - 1);
    document.getElementById('carousel-next').onclick = () => showSlide(state.slideIdx + 1);
    document.getElementById('carousel-dots').addEventListener('click', (e) => {
      const dot = e.target.closest('[data-slide]');
      if (dot) showSlide(Number(dot.dataset.slide));
    });
    document.querySelector('[data-hero-deals]').onclick = () => {
      state.dealsOnly = true;
      document.getElementById('filter-deals').checked = true;
      loadProducts();
      document.getElementById('catalog-section').scrollIntoView({ behavior: 'smooth' });
    };
    document.getElementById('btn-hero-dashboard').onclick = () => switchView('dashboard');

    // Header navigation
    document.getElementById('brand-home').onclick = (e) => {
      e.preventDefault();
      switchView('shop');
    };
    document.getElementById('btn-nav-orders').onclick = () => switchView('dashboard');
    document.getElementById('btn-back-to-top').onclick = () =>
      window.scrollTo({ top: 0, behavior: 'smooth' });

    // Subnav bar
    document.getElementById('subnav-bar').addEventListener('click', (e) => {
      const sub = e.target.closest('[data-subnav]');
      if (sub) {
        switchView('shop');
        const mode = sub.dataset.subnav;
        if (mode === 'all') {
          resetFilters();
        } else if (mode === 'deals') {
          state.dealsOnly = true;
          state.activeCategory = 'All';
          document.getElementById('filter-deals').checked = true;
          loadProducts();
        } else if (mode === 'featured') {
          state.sortBy = 'featured';
          state.dealsOnly = false;
          state.activeCategory = 'All';
          loadProducts();
        }
        return;
      }
      const catBtn = e.target.closest('[data-subcat]');
      if (catBtn) {
        switchView('shop');
        selectCategory(catBtn.dataset.subcat);
      }
    });

    // Header Search Form
    document.getElementById('header-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      state.searchQuery = searchInput.value.trim();
      state.activeCategory = document.getElementById('header-search-cat').value || 'All';
      switchView('shop');
      loadProducts();
    });

    let searchTimer;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = searchInput.value.trim();
        if (state.activeView === 'shop') loadProducts();
      }, 240);
    });

    // Category Showcase
    categoryShowcase.addEventListener('click', (e) => {
      const card = e.target.closest('[data-cat]');
      if (card) selectCategory(card.dataset.cat);
    });
    document.getElementById('btn-reset-filters').onclick = resetFilters;

    // Separate Filter Drawer
    document.getElementById('btn-open-filters').onclick = () => {
      renderDrawerCategories();
      filterDrawer.classList.add('open');
      updateMobileBottomNav('categories');
    };
    document.getElementById('close-filter-drawer').onclick = () => {
      filterDrawer.classList.remove('open');
      updateMobileBottomNav();
    };
    filterDrawer.addEventListener('click', (e) => {
      if (e.target === filterDrawer) {
        filterDrawer.classList.remove('open');
        updateMobileBottomNav();
      }
    });
    document.getElementById('drawer-apply-filters').onclick = () => {
      const selCat = document.querySelector('input[name="drawer-cat"]:checked');
      if (selCat) state.activeCategory = selCat.value;
      const selPrice = document.querySelector('input[name="price-range"]:checked');
      if (selPrice) state.priceRange = selPrice.value;
      state.dealsOnly = document.getElementById('filter-deals').checked;
      state.inStockOnly = document.getElementById('filter-instock').checked;
      state.wishlistOnly = false;
      filterDrawer.classList.remove('open');
      updateMobileBottomNav();
      renderWishlistBadge();
      applyStoreBranding();
      loadProducts();
    };
    document.getElementById('drawer-reset-filters').onclick = () => {
      filterDrawer.classList.remove('open');
      updateMobileBottomNav();
      resetFilters();
    };

    // Sort select
    document.getElementById('sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      loadProducts();
    });

    // Wishlist toggle (Desktop & Mobile Top Header)
    const toggleWishlistView = () => {
      state.wishlistOnly = !state.wishlistOnly;
      renderWishlistBadge();
      if (state.activeView !== 'shop') switchView('shop');
      updateCatalogHeading();
      renderProducts();
    };
    document.getElementById('btn-wishlist-toggle').onclick = toggleWishlistView;
    const mobileWishBtn = document.getElementById('mobile-btn-wishlist');
    if (mobileWishBtn) mobileWishBtn.onclick = toggleWishlistView;

    // Mobile App Bottom Navigation Bar
    const mobileBottomNav = document.getElementById('mobile-bottom-nav');
    if (mobileBottomNav) {
      mobileBottomNav.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mnav]');
        if (!btn) return;
        const target = btn.dataset.mnav;
        if (target === 'home') {
          filterDrawer.classList.remove('open');
          closeCartDrawer();
          if (state.wishlistOnly) {
            state.wishlistOnly = false;
            renderWishlistBadge();
            updateCatalogHeading();
            renderProducts();
          }
          switchView('shop');
        } else if (target === 'categories') {
          closeCartDrawer();
          if (state.activeView !== 'shop') switchView('shop');
          renderDrawerCategories();
          filterDrawer.classList.add('open');
          updateMobileBottomNav('categories');
        } else if (target === 'bookings') {
          filterDrawer.classList.remove('open');
          closeCartDrawer();
          switchView('dashboard');
        } else if (target === 'cart') {
          filterDrawer.classList.remove('open');
          openCartDrawer();
        } else if (target === 'account') {
          filterDrawer.classList.remove('open');
          closeCartDrawer();
          if (state.user) switchView('profile');
          else openAuthModal();
        }
      });
    }

    // Product grid delegation
    productGrid.addEventListener('click', (e) => {
      const wishBtn = e.target.closest('[data-wish]');
      if (wishBtn) {
        e.stopPropagation();
        toggleWishlist(Number(wishBtn.dataset.wish));
        return;
      }
      const addBtn = e.target.closest('[data-add-cart]');
      if (addBtn) {
        const cardEl = addBtn.closest('[data-product-card]');
        const imgEl = cardEl?.querySelector('.product-thumb img');
        addToCart(Number(addBtn.dataset.addCart), 1, addBtn, imgEl);
        return;
      }
      const bookBtn = e.target.closest('[data-quick-book]');
      if (bookBtn) {
        if (!addToCart(Number(bookBtn.dataset.quickBook), 1)) return;
        if (!state.user) {
          state.pendingPostLogin = 'open_cart';
          toast('Please sign in to complete your booking!', 'error');
          openAuthModal();
          return;
        }
        openCartDrawer();
        return;
      }
      const slideBtn = e.target.closest('[data-card-slide]');
      if (slideBtn) {
        e.stopPropagation();
        const pid = Number(slideBtn.dataset.cardSlide);
        const dir = Number(slideBtn.dataset.dir || 1);
        const prod = state.products.find((item) => item.id === pid);
        const photos = getProductPhotos(prod);
        if (photos.length > 1) {
          const curIdx = state.cardPhotoIdx[pid] || 0;
          const nextIdx = ((curIdx + dir) % photos.length + photos.length) % photos.length;
          state.cardPhotoIdx[pid] = nextIdx;
          const cardEl = productGrid.querySelector(`[data-product-card="${pid}"]`);
          const imgEl = cardEl?.querySelector('.product-thumb img');
          const counterEl = cardEl?.querySelector(`[data-card-counter="${pid}"]`);
          if (imgEl) imgEl.src = photos[nextIdx];
          if (counterEl) counterEl.textContent = `${nextIdx + 1}/${photos.length} Photos`;
        }
        return;
      }
      const openEl = e.target.closest('[data-open-product]');
      if (openEl) {
        const pid = Number(openEl.dataset.openProduct);
        switchView('product', pid, state.cardPhotoIdx[pid] || 0);
      }
    });

    // Lightbox events
    document.getElementById('lb-close').onclick = closePhotoLightbox;
    document.getElementById('photo-lightbox').addEventListener('click', (e) => {
      if (e.target.id === 'photo-lightbox') closePhotoLightbox();
    });
    document.getElementById('lb-prev').onclick = () => {
      state.lightbox.idx -= 1;
      renderLightbox();
    };
    document.getElementById('lb-next').onclick = () => {
      state.lightbox.idx += 1;
      renderLightbox();
    };
    document.getElementById('lb-thumbs').addEventListener('click', (e) => {
      const tb = e.target.closest('[data-lb-idx]');
      if (tb) {
        state.lightbox.idx = Number(tb.dataset.lbIdx);
        renderLightbox();
      }
    });
    document.addEventListener('keydown', (e) => {
      const lb = document.getElementById('photo-lightbox');
      if (!lb || !lb.classList.contains('open')) return;
      if (e.key === 'Escape') closePhotoLightbox();
      if (e.key === 'ArrowLeft') {
        state.lightbox.idx -= 1;
        renderLightbox();
      }
      if (e.key === 'ArrowRight') {
        state.lightbox.idx += 1;
        renderLightbox();
      }
    });

    // Footer links
    document.getElementById('footer-shop').onclick = () => switchView('shop');
    document.getElementById('footer-dash').onclick = () => switchView('dashboard');
    document.getElementById('footer-cart').onclick = openCartDrawer;
    document.getElementById('footer-login').onclick = openAuthModal;
    document.getElementById('footer-categories').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-footer-cat]');
      if (!btn) return;
      switchView('shop');
      selectCategory(btn.dataset.footerCat);
    });

    // Cart drawer
    document.getElementById('btn-cart').onclick = openCartDrawer;
    document.getElementById('close-cart').onclick = closeCartDrawer;
    cartDrawer.addEventListener('click', (e) => {
      if (e.target === cartDrawer) closeCartDrawer();
    });

    document.getElementById('cart-items-container').addEventListener('click', (e) => {
      const dec = e.target.closest('[data-cart-dec]');
      const inc = e.target.closest('[data-cart-inc]');
      const del = e.target.closest('[data-cart-del]');

      if (dec) {
        const pid = Number(dec.dataset.cartDec);
        const item = state.cart.find((c) => c.product_id === pid);
        if (item) {
          item.quantity -= 1;
          if (item.quantity <= 0) {
            state.cart = state.cart.filter((c) => c.product_id !== pid);
          }
          saveCart();
          renderCartContents();
        }
      } else if (inc) {
        const pid = Number(inc.dataset.cartInc);
        const item = state.cart.find((c) => c.product_id === pid);
        const prod = state.products.find((p) => p.id === pid);
        if (item) {
          if (prod && item.quantity + 1 > prod.stock) {
            toast(`Only ${prod.stock} left in stock`, 'error');
            return;
          }
          item.quantity += 1;
          saveCart();
          renderCartContents();
        }
      } else if (del) {
        const pid = Number(del.dataset.cartDel);
        state.cart = state.cart.filter((c) => c.product_id !== pid);
        saveCart();
        renderCartContents();
      }
    });

    document.getElementById('checkout-form').addEventListener('submit', placeOrder);

    // Product modal close
    document.getElementById('close-pm').onclick = () =>
      productModal.classList.remove('open');
    productModal.addEventListener('click', (e) => {
      if (e.target === productModal) productModal.classList.remove('open');
    });

    // OTP Auth Modal events
    document.getElementById('btn-auth').onclick = openAuthModal;
    document.getElementById('close-auth').onclick = () => {
      if (state.otpTimerId) clearInterval(state.otpTimerId);
      authModal.classList.remove('open');
    };
    authModal.addEventListener('click', (e) => {
      if (e.target === authModal) {
        if (state.otpTimerId) clearInterval(state.otpTimerId);
        authModal.classList.remove('open');
      }
    });

    document.getElementById('otp-step1-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-send-otp');
      btn.disabled = true;
      btn.textContent = 'Sending OTP...';
      try {
        await sendOtpRequest(document.getElementById('otp-email').value.trim());
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Continue & Send OTP';
      }
    });

    document.getElementById('btn-change-email').onclick = () => {
      resetOtpModal();
      document.getElementById('otp-email').focus();
    };

    document.getElementById('btn-resend-otp').onclick = async () => {
      try {
        await sendOtpRequest(state.otpEmail);
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    document.getElementById('otp-step2-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-verify-otp');
      btn.disabled = true;
      try {
        const data = await request('/api/auth/verify-otp', {
          method: 'POST',
          body: JSON.stringify({
            email: state.otpEmail,
            otp: document.getElementById('otp-code').value.trim(),
            name: document.getElementById('otp-name').value.trim(),
            phone: document.getElementById('otp-phone').value.trim(),
            address: document.getElementById('otp-address').value.trim(),
          }),
        });
        if (state.otpTimerId) clearInterval(state.otpTimerId);
        state.user = data.user;
        renderAuthButton();
        prefillCheckoutFromUser();
        updateCartAuthGate();
        authModal.classList.remove('open');
        toast(`Welcome, ${data.user.name}!`, 'success');
        if (state.pendingPostLogin === 'open_cart') {
          state.pendingPostLogin = null;
          openCartDrawer();
        } else if (state.activeView === 'dashboard') {
          loadCustomerDashboard();
        } else if (state.activeView === 'profile') {
          loadProfileView();
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    // Customer profile save
    document.getElementById('profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await request('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('prof-name').value.trim(),
            phone: document.getElementById('prof-phone').value.trim(),
            address: document.getElementById('prof-address').value.trim(),
          }),
        });
        state.user = data.user;
        renderAuthButton();
        prefillCheckoutFromUser();
        toast('Profile updated!', 'success');
        loadProfileView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Customer Dashboard order tabs
    document.getElementById('customer-order-tabs').addEventListener('click', (e) => {
      const pill = e.target.closest('[data-corder-status]');
      if (!pill) return;
      state.customerOrderFilter = pill.dataset.corderStatus;
      document
        .querySelectorAll('#customer-order-tabs .pill')
        .forEach((p) => p.classList.toggle('active', p === pill));
      renderCustomerOrders(state.customerOrders, true);
    });

    // Track form
    document.getElementById('track-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const phone = document.getElementById('track-phone').value.trim();
      const code = document.getElementById('track-code').value.trim();
      trackOrdersByPhone(phone, code);
    });

    // Confirmation modal
    document.getElementById('conf-close').onclick = () =>
      confirmModal.classList.remove('open');
    document.getElementById('conf-go-dashboard').onclick = () => {
      confirmModal.classList.remove('open');
      switchView('dashboard');
    };
  }

  init();
})();
