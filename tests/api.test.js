const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer } = require('../server');

let server;
let baseUrl;
let tempDir;
const sentEmails = new Map();

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harnoor-email-otp-test-'));
  server = createAppServer({
    skipEnvFile: true,
    adminEmail: 'owner@harnoorcollection.com',
    dbPath: path.join(tempDir, 'test.db'),
    uploadsDir: path.join(tempDir, 'uploads'),
    emailTransport: async ({ to, otp, isAdmin }) => {
      sentEmails.set(`${isAdmin ? 'admin' : 'cust'}:${to}`, otp);
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (server.db) server.db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function api(urlPath, options = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

test('Harnoor Collection Email OTP: Admin Email-only OTP login, Customer Email OTP signup with mobile, Booking & Dashboard', async () => {
  // 1. Store starts clean with 0 dummy products & 0 categories, no /admin link on storefront
  const infoRes = await api('/api/store-info');
  assert.equal(infoRes.status, 200);
  assert.equal(infoRes.body.settings.store_name, 'Harnoor Collection');
  assert.equal(infoRes.body.settings.store_phone, '+91 8851796839');
  assert.equal(infoRes.body.categories.length, 0);

  const storefrontHtml = await fetch(`${baseUrl}/`).then((r) => r.text());
  assert.equal(storefrontHtml.includes('/admin'), false);

  // 2. Unauthorized email cannot log into Admin Panel
  const nonAdminOtp = await api('/api/admin/auth/send-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'random@gmail.com' }),
  });
  assert.equal(nonAdminOtp.status, 403);

  // Admin email can sign in on storefront to reveal the Admin Panel button,
  // but its storefront session CANNOT bypass Admin Email OTP on /api/admin/*
  const adminOnCustOtp = await api('/api/auth/send-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@harnoorcollection.com' }),
  });
  assert.equal(adminOnCustOtp.status, 200);
  assert.equal(adminOnCustOtp.body.isNewUser, false);
  const adminStorefrontOtp = sentEmails.get('cust:owner@harnoorcollection.com');
  assert.match(adminStorefrontOtp, /^\d{6}$/);

  const adminStorefrontVerify = await api('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@harnoorcollection.com', otp: adminStorefrontOtp }),
  });
  assert.equal(adminStorefrontVerify.status, 200);
  assert.equal(adminStorefrontVerify.body.user.can_open_admin, true);
  assert.equal(adminStorefrontVerify.body.user.admin_path, '/admin');

  const storefrontTokenBlockedOnAdmin = await api('/api/admin/orders', {
    headers: { Authorization: `Bearer ${adminStorefrontVerify.body.token}` },
  });
  assert.equal(storefrontTokenBlockedOnAdmin.status, 403);

  // 3. Admin Email OTP login (OTP NEVER exposed in API response)
  const adminSend = await api('/api/admin/auth/send-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@harnoorcollection.com' }),
  });
  assert.equal(adminSend.status, 200);
  assert.equal(adminSend.body.demoOtp, undefined);
  const adminOtp = sentEmails.get('admin:owner@harnoorcollection.com');
  assert.match(adminOtp, /^\d{6}$/);

  const badAdminVerify = await api('/api/admin/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@harnoorcollection.com', otp: '000000' }),
  });
  assert.equal(badAdminVerify.status, 400);

  const adminLogin = await api('/api/admin/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'owner@harnoorcollection.com', otp: adminOtp }),
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.body.user.role, 'admin');
  const adminToken = adminLogin.body.token;

  // 4. Admin creates product with camera photo -> category auto-added
  const prodRes = await api('/api/products', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      name: 'Bridal Silk Suit',
      category: 'Bridal Suits',
      price: 2200,
      mrp: 3000,
      unit: 'set',
      stock: 5,
      is_featured: true,
      image_data: TINY_PNG,
    }),
  });
  assert.equal(prodRes.status, 201);
  const prod = prodRes.body.product;
  assert.equal(Array.isArray(prod.images), true);
  assert.equal(prod.images.length, 1);

  // Admin attaches additional gallery photos (unlimited multi-photo support)
  const prodGalleryRes = await api(`/api/products/${prod.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      images: [
        prod.image_url,
        TINY_PNG,
        'https://example.com/suit-back.jpg',
        'https://example.com/suit-dupatta.jpg',
      ],
    }),
  });
  assert.equal(prodGalleryRes.status, 200);
  assert.equal(prodGalleryRes.body.product.images.length, 4);
  assert.equal(prodGalleryRes.body.product.image_url, prodGalleryRes.body.product.images[0]);

  const listAfterGallery = await api('/api/products?available=1');
  assert.equal(listAfterGallery.status, 200);
  assert.equal(listAfterGallery.body.products[0].images.length, 4);

  // Customer submits a product review & rating
  const revPost = await api(`/api/products/${prod.id}/reviews`, {
    method: 'POST',
    body: JSON.stringify({
      reviewer_name: 'Simran Kaur',
      rating: 5,
      comment: 'Bahut sundar silk suit hai, fabric quality bilkul genuine hai!',
    }),
  });
  assert.equal(revPost.status, 201);
  assert.equal(revPost.body.review_count, 1);
  assert.equal(revPost.body.avg_rating, 5);

  const singleProdRes = await api(`/api/products/${prod.id}`);
  assert.equal(singleProdRes.status, 200);
  assert.equal(singleProdRes.body.reviews.length, 1);
  assert.equal(singleProdRes.body.product.avg_rating, 5);
  assert.equal(singleProdRes.body.product.images.length, 4);

  // 5. Customer Email OTP Sign Up (saves mobile number too; no demoOtp leaked)
  const custSend = await api('/api/auth/send-otp', {
    method: 'POST',
    body: JSON.stringify({ email: 'priya@gmail.com' }),
  });
  assert.equal(custSend.status, 200);
  assert.equal(custSend.body.isNewUser, true);
  assert.equal(custSend.body.demoOtp, undefined);
  const custOtp = sentEmails.get('cust:priya@gmail.com');
  assert.match(custOtp, /^\d{6}$/);

  // Missing mobile number on new signup should fail without consuming OTP
  const missingPhone = await api('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({
      email: 'priya@gmail.com',
      otp: custOtp,
      name: 'Priya Verma',
    }),
  });
  assert.equal(missingPhone.status, 400);

  // Complete signup with Name + Mobile Number
  const custVerify = await api('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify({
      email: 'priya@gmail.com',
      otp: custOtp,
      name: 'Priya Verma',
      phone: '9123456789',
      address: '21 Park Street',
    }),
  });
  assert.equal(custVerify.status, 200);
  assert.equal(custVerify.body.user.email, 'priya@gmail.com');
  assert.equal(custVerify.body.user.phone, '9123456789');
  assert.equal(custVerify.body.user.can_open_admin, false);
  assert.equal(custVerify.body.user.admin_path, undefined);
  const custToken = custVerify.body.token;

  // Profile update (name, phone, address)
  const profUpdate = await api('/api/auth/profile', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${custToken}` },
    body: JSON.stringify({
      name: 'Priya S. Verma',
      phone: '9888877777',
      address: '44 Mall Road',
    }),
  });
  assert.equal(profUpdate.status, 200);
  assert.equal(profUpdate.body.user.address, '44 Mall Road');
  assert.equal(profUpdate.body.user.phone, '9888877777');

  // 6. Guest booking without login must be blocked (401)
  const guestOrderRes = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      order_type: 'pickup',
      booking_date: '2026-12-10',
      booking_slot: 'Evening (5 PM – 9 PM)',
      customer_name: 'Guest',
      customer_phone: '9888877777',
      items: [{ product_id: prod.id, quantity: 1 }],
    }),
  });
  assert.equal(guestOrderRes.status, 401);

  // Customer places booking with date & time slot (logged in)
  const orderRes = await api('/api/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${custToken}` },
    body: JSON.stringify({
      order_type: 'booking',
      booking_date: '2026-12-10',
      booking_slot: 'Evening (5 PM – 9 PM)',
      items: [{ product_id: prod.id, quantity: 2 }],
    }),
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.body.order.total_amount, 4400);
  assert.equal(orderRes.body.order.customer_address, '');
  assert.match(orderRes.body.order.order_code, /^HC-\d{6}$/);

  const trackByRandomCode = await api(
    `/api/orders/track?phone=9888877777&orderCode=${encodeURIComponent(orderRes.body.order.order_code)}`
  );
  assert.equal(trackByRandomCode.status, 200);
  assert.equal(trackByRandomCode.body.orders.length, 1);

  // Customer Dashboard retrieves booking & Admin confirms
  const myOrders = await api('/api/orders/my', {
    headers: { Authorization: `Bearer ${custToken}` },
  });
  assert.equal(myOrders.status, 200);
  assert.equal(myOrders.body.orders.length, 1);

  const patchOrder = await api(`/api/admin/orders/${orderRes.body.order.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'Confirmed', admin_note: 'Reserved at counter' }),
  });
  assert.equal(patchOrder.status, 200);
  assert.equal(patchOrder.body.order.status, 'Confirmed');

  // Customer cancels confirmed booking -> cancelled_by = 'customer' & locked from further admin changes
  const custCancel = await api(`/api/orders/${orderRes.body.order.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${custToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(custCancel.status, 200);
  assert.equal(custCancel.body.order.status, 'Cancelled');
  assert.equal(custCancel.body.order.cancelled_by, 'customer');

  const lockedPatch = await api(`/api/admin/orders/${orderRes.body.order.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'Ready' }),
  });
  assert.equal(lockedPatch.status, 400);

  // Home Delivery order supports 'Shipping' status
  const delivOrder = await api('/api/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${custToken}` },
    body: JSON.stringify({
      order_type: 'delivery',
      booking_date: '2026-12-12',
      booking_slot: 'Morning (10 AM – 1 PM)',
      customer_address: 'H-14, Rajouri Garden, New Delhi',
      items: [{ product_id: prod.id, quantity: 1 }],
    }),
  });
  assert.equal(delivOrder.status, 201);
  assert.equal(delivOrder.body.order.customer_address, 'H-14, Rajouri Garden, New Delhi');
  const shipRes = await api(`/api/admin/orders/${delivOrder.body.order.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'Shipping', admin_note: 'Rider dispatched' }),
  });
  assert.equal(shipRes.status, 200);
  assert.equal(shipRes.body.order.status, 'Shipping');

  // Cookie isolation: both cookies sent together in same browser must never collide
  const bothCookies = `store_admin_session=${encodeURIComponent(adminToken)}; store_customer_session=${encodeURIComponent(custToken)}`;
  const adminMe = await api('/api/auth/me?scope=admin', {
    headers: { Cookie: bothCookies },
  });
  assert.equal(adminMe.body.user.role, 'admin');

  const custMe = await api('/api/auth/me', {
    headers: { Cookie: bothCookies },
  });
  assert.equal(custMe.body.user.role, 'customer');

  const prodWithBothCookies = await api('/api/products', {
    method: 'POST',
    headers: { Cookie: bothCookies },
    body: JSON.stringify({
      name: 'Kurta',
      category: 'Kurtas',
      price: 599,
      stock: 10,
    }),
  });
  assert.equal(prodWithBothCookies.status, 201);

  // Persistent Amazon/Flipkart-style session: survives DB sessions wipe via HMAC signature,
  // and logout permanently revokes the token
  server.db.exec('DELETE FROM sessions');
  const persistedAdminMe = await api('/api/auth/me?scope=admin', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(persistedAdminMe.status, 200);
  assert.equal(persistedAdminMe.body.user.role, 'admin');

  const persistedCustMe = await api('/api/auth/me', {
    headers: { Authorization: `Bearer ${custToken}` },
  });
  assert.equal(persistedCustMe.status, 200);
  assert.equal(persistedCustMe.body.user.email, 'priya@gmail.com');

  const logoutRes = await api('/api/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${custToken}` },
  });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await api('/api/auth/me', {
    headers: { Authorization: `Bearer ${custToken}` },
  });
  assert.equal(afterLogoutMe.body.user, null);
});

test('Migrating legacy orders table preserves order_items FK to orders (never orders_old)', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { initDb } = require('../src/db');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-migrate-'));
  const dbPath = path.join(tmpDir, 'legacy.db');
  const uploadsDir = path.join(tmpDir, 'uploads');

  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, email TEXT, address TEXT DEFAULT '', password_hash TEXT DEFAULT '', role TEXT NOT NULL DEFAULT 'customer', created_at TEXT NOT NULL);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'General', price REAL NOT NULL, mrp REAL, unit TEXT NOT NULL DEFAULT 'piece', stock INTEGER NOT NULL DEFAULT 10, is_available INTEGER NOT NULL DEFAULT 1, is_featured INTEGER NOT NULL DEFAULT 0, description TEXT DEFAULT '', image_url TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT DEFAULT '',
      order_type TEXT NOT NULL DEFAULT 'booking',
      booking_date TEXT DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'Pay on Delivery / Pickup',
      notes TEXT DEFAULT '',
      admin_note TEXT DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('Pending', 'Confirmed', 'Ready', 'Completed', 'Cancelled')) DEFAULT 'Pending',
      total_amount REAL NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      product_image TEXT DEFAULT '',
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      line_total REAL NOT NULL
    );
  `);
  legacy.close();

  const migrated = initDb(dbPath, uploadsDir);
  t.after(() => {
    try {
      migrated.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const itemSchema = migrated
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_items'")
    .get();
  assert.equal(itemSchema.sql.includes('orders_old'), false);
  assert.equal(itemSchema.sql.includes('REFERENCES orders(id)'), true);

  migrated
    .prepare(
      "INSERT INTO orders (order_code, customer_name, customer_phone, status, total_amount, created_at, updated_at) VALUES ('HC-123456', 'Asha', '9876543210', 'Shipping', 999, '2026-12-06', '2026-12-06')"
    )
    .run();
  const oid = migrated.prepare("SELECT id FROM orders WHERE order_code = 'HC-123456'").get().id;
  migrated
    .prepare(
      "INSERT INTO order_items (order_id, product_name, unit_price, quantity, line_total) VALUES (?, 'Silk Suit', 999, 1, 999)"
    )
    .run(oid);
});
