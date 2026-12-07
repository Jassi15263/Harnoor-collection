const crypto = require('node:crypto');
const { sendGmailSmtp, buildOtpEmail } = require('./mailer');
const {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  sessionCookieHeader,
  getSessionToken,
} = require('./auth');
const {
  readJsonBody,
  sendJson,
  sendError,
  saveBase64Image,
  normalizePhone,
} = require('./helpers');

const VALID_STATUSES = new Set([
  'Pending',
  'Confirmed',
  'Ready',
  'Shipping',
  'Completed',
  'Cancelled',
]);

const VALID_ORDER_TYPES = new Set(['delivery', 'pickup', 'booking']);

function getStoreSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

function attachOrderItems(db, orders) {
  if (!orders.length) return [];
  const getItems = db.prepare(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC'
  );
  return orders.map((order) => ({
    ...order,
    items: getItems.all(order.id),
  }));
}

function generateOrderCode(db) {
  const existsStmt = db.prepare('SELECT 1 FROM orders WHERE order_code = ? LIMIT 1');
  for (let i = 0; i < 20; i++) {
    const code = `HC-${crypto.randomInt(100000, 1000000)}`;
    if (!existsStmt.get(code)) return code;
  }
  return `HC-${Date.now().toString().slice(-6)}`;
}

function hashOtp(target, otp) {
  return crypto
    .createHash('sha256')
    .update(`${target}:${otp}`)
    .digest('hex');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function resolveAllowedAdminEmail(db, apiOptions = {}) {
  const configuredAdminEmail = normalizeEmail(
    apiOptions.adminEmail || process.env.ADMIN_EMAIL
  );
  if (configuredAdminEmail) return configuredAdminEmail;
  const adminRow = db
    .prepare("SELECT email FROM users WHERE role = 'admin' LIMIT 1")
    .get();
  return normalizeEmail(adminRow?.email);
}

function decorateStorefrontUser(db, user, apiOptions = {}) {
  if (!user) return null;
  const allowedAdminEmail = resolveAllowedAdminEmail(db, apiOptions);
  const canOpenAdmin =
    Boolean(allowedAdminEmail) &&
    allowedAdminEmail !== 'admin@harnoorcollection.local' &&
    normalizeEmail(user.email) === allowedAdminEmail;
  if (!canOpenAdmin) {
    return { ...user, can_open_admin: false };
  }
  return {
    ...user,
    can_open_admin: true,
    admin_path: '/admin',
  };
}

async function issueEmailOtp(db, targetKey, recipientEmail, isAdmin, apiOptions = {}) {
  const prevOtp = db
    .prepare('SELECT last_sent_at FROM email_otps WHERE target = ?')
    .get(targetKey);
  if (prevOtp) {
    const elapsedMs = Date.now() - new Date(prevOtp.last_sent_at).getTime();
    if (elapsedMs < 15000) {
      const waitSec = Math.ceil((15000 - elapsedMs) / 1000);
      throw Object.assign(
        new Error(`Please wait ${waitSec}s before requesting another OTP.`),
        { statusCode: 429 }
      );
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const settings = getStoreSettings(db);
  const storeName = settings.store_name || 'Harnoor Collection';
  const emailContent = buildOtpEmail({ storeName, otp, isAdmin });

  if (typeof apiOptions.emailTransport === 'function') {
    await apiOptions.emailTransport({
      to: recipientEmail,
      otp,
      isAdmin,
      ...emailContent,
    });
  } else {
    await sendGmailSmtp({
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
      fromName: storeName,
      to: recipientEmail,
      ...emailContent,
    });
  }

  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO email_otps (target, code_hash, expires_at, attempts, last_sent_at)
     VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(target) DO UPDATE SET
       code_hash = excluded.code_hash,
       expires_at = excluded.expires_at,
       attempts = 0,
       last_sent_at = excluded.last_sent_at`
  ).run(targetKey, hashOtp(targetKey, otp), expiresAt, nowIso);
}

function verifyEmailOtpRecord(db, targetKey, otp) {
  if (!otp || otp.length !== 6) {
    throw Object.assign(new Error('Please enter the 6-digit OTP.'), {
      statusCode: 400,
    });
  }
  const record = db
    .prepare('SELECT * FROM email_otps WHERE target = ?')
    .get(targetKey);
  if (!record) {
    throw Object.assign(
      new Error('OTP not requested or expired. Please request a new OTP.'),
      { statusCode: 400 }
    );
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM email_otps WHERE target = ?').run(targetKey);
    throw Object.assign(
      new Error('OTP has expired. Please request a new OTP.'),
      { statusCode: 400 }
    );
  }
  if (record.attempts >= 5) {
    db.prepare('DELETE FROM email_otps WHERE target = ?').run(targetKey);
    throw Object.assign(
      new Error('Too many invalid attempts. Please request a new OTP.'),
      { statusCode: 429 }
    );
  }
  if (record.code_hash !== hashOtp(targetKey, otp)) {
    db.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE target = ?').run(
      targetKey
    );
    throw Object.assign(new Error('Incorrect OTP. Please check your email and try again.'), {
      statusCode: 400,
    });
  }
}

async function handleApi(req, res, urlObj, db, uploadsDir, apiOptions = {}) {
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();

  try {
    // Health check
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    }

    // Public store info
    if (pathname === '/api/store-info' && method === 'GET') {
      const settings = getStoreSettings(db);
      const catRows = db
        .prepare(
          `SELECT category, COUNT(*) AS count
           FROM products
           WHERE category IS NOT NULL AND category != ''
           GROUP BY category
           ORDER BY category ASC`
        )
        .all();
      const cats = catRows.map((r) => r.category);
      const categoryCounts = {};
      for (const r of catRows) categoryCounts[r.category] = r.count;
      return sendJson(res, 200, { settings, categories: cats, categoryCounts });
    }

    // Auth: register customer (phone-only signup supported, password optional)
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const phone = normalizePhone(body.phone);
      const email = String(body.email || '').trim().toLowerCase();
      const address = String(body.address || '').trim();
      const password = String(body.password || '');

      if (!name || name.length < 2) {
        return sendError(res, 400, 'Please enter your full name.');
      }
      if (!phone || phone.length < 6) {
        return sendError(res, 400, 'Please enter a valid mobile number.');
      }

      const existing = db
        .prepare('SELECT id, role FROM users WHERE phone = ?')
        .get(phone);
      if (existing) {
        return sendError(
          res,
          409,
          'An account with this mobile number already exists. Please login.'
        );
      }

      const now = new Date().toISOString();
      const pwdHash = password ? hashPassword(password) : '';
      const info = db
        .prepare(
          `INSERT INTO users (name, phone, email, address, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, 'customer', ?)`
        )
        .run(name, phone, email || null, address, pwdHash, now);

      const userId = Number(info.lastInsertRowid);
      const user = db
        .prepare(
          'SELECT id, name, phone, email, address, role FROM users WHERE id = ?'
        )
        .get(userId);
      const session = createSession(db, userId);

      return sendJson(
        res,
        201,
        { user, token: session.token },
        { 'Set-Cookie': sessionCookieHeader(session.token) }
      );
    }

    // Auth: unified customer login/signup by mobile number only
    if (pathname === '/api/auth/phone' && method === 'POST') {
      const body = await readJsonBody(req);
      const phone = normalizePhone(body.phone);
      const name = String(body.name || '').trim();
      const address = String(body.address || '').trim();

      if (!phone || phone.length < 6) {
        return sendError(res, 400, 'Please enter a valid mobile number.');
      }

      const existing = db
        .prepare('SELECT id, name, phone, email, address, role FROM users WHERE phone = ?')
        .get(phone);

      if (existing) {
        if (existing.role === 'admin') {
          return sendError(
            res,
            403,
            'This mobile number is reserved for Admin. Please use another number for customer login.'
          );
        }
        const session = createSession(db, existing.id);
        return sendJson(
          res,
          200,
          { user: existing, token: session.token },
          { 'Set-Cookie': sessionCookieHeader(session.token) }
        );
      }

      if (!name || name.length < 2) {
        return sendJson(res, 200, { needsRegistration: true, phone });
      }

      const now = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO users (name, phone, email, address, password_hash, role, created_at)
           VALUES (?, ?, NULL, ?, '', 'customer', ?)`
        )
        .run(name, phone, address, now);

      const userId = Number(info.lastInsertRowid);
      const user = db
        .prepare(
          'SELECT id, name, phone, email, address, role FROM users WHERE id = ?'
        )
        .get(userId);
      const session = createSession(db, userId);

      return sendJson(
        res,
        201,
        { user, token: session.token },
        { 'Set-Cookie': sessionCookieHeader(session.token) }
      );
    }

    // Auth: login (admin requires password; customer can login with phone or password)
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const identifierRaw = String(body.identifier || body.phone || '').trim();
      const identifierPhone = normalizePhone(identifierRaw);
      const password = String(body.password || '');

      if (!identifierRaw) {
        return sendError(res, 400, 'Mobile number is required.');
      }

      const row = db
        .prepare(
          `SELECT * FROM users
           WHERE phone = ? OR LOWER(COALESCE(email, '')) = LOWER(?)
           LIMIT 1`
        )
        .get(identifierPhone || identifierRaw, identifierRaw);

      if (!row) {
        return sendError(res, 401, 'Account not found. Please sign up first.');
      }

      if (row.role === 'admin') {
        if (!password || !verifyPassword(password, row.password_hash)) {
          return sendError(res, 401, 'Invalid admin credentials.');
        }
      } else if (password && row.password_hash) {
        if (!verifyPassword(password, row.password_hash)) {
          return sendError(res, 401, 'Invalid password.');
        }
      }

      const scope = row.role === 'admin' ? 'admin' : 'customer';
      const session = createSession(db, row.id, scope);
      const user = {
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
        address: row.address || '',
        role: row.role,
      };

      return sendJson(
        res,
        200,
        {
          user: scope === 'customer' ? decorateStorefrontUser(db, user, apiOptions) : user,
          token: session.token,
        },
        { 'Set-Cookie': sessionCookieHeader(session.token, false, scope) }
      );
    }

    // Auth: logout (scoped so customer logout never logs out admin, and vice versa)
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const scope =
        urlObj.searchParams.get('scope') === 'admin' ||
        req.headers['x-auth-scope'] === 'admin'
          ? 'admin'
          : 'customer';
      deleteSession(db, req, scope);
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': sessionCookieHeader('', true, scope) }
      );
    }

    // Auth: me
    if (pathname === '/api/auth/me' && method === 'GET') {
      const scope =
        urlObj.searchParams.get('scope') === 'admin' ||
        req.headers['x-auth-scope'] === 'admin'
          ? 'admin'
          : 'customer';
      const user = getSessionUser(db, req, scope);
      const activeToken = user ? getSessionToken(req, scope) : null;
      const headers = activeToken
        ? { 'Set-Cookie': sessionCookieHeader(activeToken, false, scope) }
        : {};
      return sendJson(
        res,
        200,
        {
          user: scope === 'customer' ? decorateStorefrontUser(db, user, apiOptions) : user,
        },
        headers
      );
    }

    // Auth: update profile (customer)
    if (pathname === '/api/auth/profile' && method === 'PUT') {
      const user = getSessionUser(db, req, 'customer');
      if (!user) return sendError(res, 401, 'Please sign in first.');
      const body = await readJsonBody(req);
      const name = String(body.name || user.name).trim();
      const address = String(
        body.address !== undefined ? body.address : user.address || ''
      ).trim();
      const phone =
        body.phone !== undefined ? normalizePhone(body.phone) : user.phone;

      if (!name || name.length < 2) {
        return sendError(res, 400, 'Please enter a valid full name.');
      }
      if (!phone || phone.length < 10) {
        return sendError(res, 400, 'Please enter a valid 10-digit mobile number.');
      }
      if (phone !== user.phone) {
        const conflict = db
          .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
          .get(phone, user.id);
        if (conflict) {
          return sendError(
            res,
            409,
            'This mobile number is already used by another account.'
          );
        }
      }

      db.prepare('UPDATE users SET name = ?, phone = ?, address = ? WHERE id = ?').run(
        name,
        phone,
        address,
        user.id
      );
      const updated = db
        .prepare('SELECT id, name, phone, email, address, role FROM users WHERE id = ?')
        .get(user.id);
      return sendJson(res, 200, {
        user: decorateStorefrontUser(db, updated, apiOptions),
      });
    }

    // Auth: Send Email OTP for customer login / signup
    if (pathname === '/api/auth/send-otp' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Please enter a valid email address.');
      }

      const existing = db
        .prepare('SELECT id, name, phone, role FROM users WHERE LOWER(COALESCE(email, \'\')) = LOWER(?)')
        .get(email);

      await issueEmailOtp(db, `cust:${email}`, email, false, apiOptions);

      return sendJson(res, 200, {
        ok: true,
        email,
        isNewUser: !existing,
        existingName: existing ? existing.name : '',
        expiresInSeconds: 300,
      });
    }

    // Auth: Verify Email OTP & complete customer login / signup (saves mobile number too)
    if (pathname === '/api/auth/verify-otp' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      const otp = String(body.otp || '').replace(/[^\d]/g, '').trim();
      const name = String(body.name || '').trim();
      const phone = normalizePhone(body.phone);
      const address = String(body.address || '').trim();

      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Valid email address is required.');
      }
      verifyEmailOtpRecord(db, `cust:${email}`, otp);

      let user = db
        .prepare("SELECT id, name, phone, email, address, role FROM users WHERE LOWER(COALESCE(email, '')) = LOWER(?)")
        .get(email);

      if (!user) {
        if (!name || name.length < 2) {
          return sendError(
            res,
            400,
            'Please enter your full name to complete Sign Up.'
          );
        }
        if (!phone || phone.length < 10) {
          return sendError(
            res,
            400,
            'Please enter a valid 10-digit mobile number for order & booking updates.'
          );
        }

        const existingByPhone = db
          .prepare('SELECT id, name, phone, email, address, role FROM users WHERE phone = ?')
          .get(phone);

        if (existingByPhone) {
          if (existingByPhone.role === 'admin') {
            return sendError(
              res,
              403,
              'This mobile number is reserved for Admin. Please enter your own mobile number.'
            );
          }
          if (existingByPhone.email && existingByPhone.email.toLowerCase() !== email) {
            return sendError(
              res,
              409,
              'This mobile number is already linked to another email account.'
            );
          }
          db.prepare(
            'UPDATE users SET email = ?, name = ?, address = COALESCE(NULLIF(?, \'\'), address) WHERE id = ?'
          ).run(email, name, address, existingByPhone.id);
          user = db
            .prepare('SELECT id, name, phone, email, address, role FROM users WHERE id = ?')
            .get(existingByPhone.id);
        } else {
          const now = new Date().toISOString();
          const info = db
            .prepare(
              `INSERT INTO users (name, phone, email, address, password_hash, role, created_at)
               VALUES (?, ?, ?, ?, '', 'customer', ?)`
            )
            .run(name, phone, email, address, now);
          user = db
            .prepare('SELECT id, name, phone, email, address, role FROM users WHERE id = ?')
            .get(Number(info.lastInsertRowid));
        }
      }

      db.prepare('DELETE FROM email_otps WHERE target = ?').run(`cust:${email}`);
      const session = createSession(db, user.id, 'customer');

      return sendJson(
        res,
        200,
        { user: decorateStorefrontUser(db, user, apiOptions), token: session.token },
        { 'Set-Cookie': sessionCookieHeader(session.token, false, 'customer') }
      );
    }

    // Admin Auth: Send Email OTP ONLY to authorized Admin email
    if (pathname === '/api/admin/auth/send-otp' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Please enter a valid Admin email address.');
      }

      const allowedAdminEmail = resolveAllowedAdminEmail(db, apiOptions);

      if (!allowedAdminEmail || allowedAdminEmail === 'admin@harnoorcollection.local') {
        return sendError(
          res,
          503,
          'Admin email is not configured yet. Please add ADMIN_EMAIL, GMAIL_USER, and GMAIL_APP_PASSWORD in .env.'
        );
      }

      if (email !== allowedAdminEmail) {
        return sendError(
          res,
          403,
          'This email is not authorized for Admin Panel login.'
        );
      }

      await issueEmailOtp(db, `admin:${email}`, email, true, apiOptions);
      return sendJson(res, 200, {
        ok: true,
        email,
        expiresInSeconds: 300,
      });
    }

    // Admin Auth: Verify Email OTP & sign in Admin
    if (pathname === '/api/admin/auth/verify-otp' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      const otp = String(body.otp || '').replace(/[^\d]/g, '').trim();

      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Valid Admin email address is required.');
      }

      const adminUser = db
        .prepare("SELECT id, name, phone, email, address, role FROM users WHERE role = 'admin' LIMIT 1")
        .get();
      const allowedAdminEmail = resolveAllowedAdminEmail(db, apiOptions);

      if (!adminUser || !allowedAdminEmail || email !== allowedAdminEmail) {
        return sendError(res, 403, 'Not authorized for Admin Panel access.');
      }

      verifyEmailOtpRecord(db, `admin:${email}`, otp);
      db.prepare('DELETE FROM email_otps WHERE target = ?').run(`admin:${email}`);

      const session = createSession(db, adminUser.id, 'admin');
      const custSession = createSession(db, adminUser.id, 'customer');
      return sendJson(
        res,
        200,
        { user: adminUser, token: session.token },
        {
          'Set-Cookie': [
            sessionCookieHeader(session.token, false, 'admin'),
            sessionCookieHeader(custSession.token, false, 'customer'),
          ],
        }
      );
    }

    // Products: list
    function getReviewStatsMap() {
      const rows = db
        .prepare(
          'SELECT product_id, COUNT(*) AS cnt, ROUND(AVG(rating), 1) AS avg_r FROM reviews GROUP BY product_id'
        )
        .all();
      const map = new Map();
      for (const r of rows) {
        map.set(Number(r.product_id), {
          review_count: Number(r.cnt || 0),
          avg_rating: Number(r.avg_r || 0),
        });
      }
      return map;
    }

    function hydrateProduct(row, statsMap = null) {
      if (!row) return row;
      let parsed = [];
      try {
        const raw = JSON.parse(row.images_json || '[]');
        if (Array.isArray(raw)) {
          parsed = raw.map((x) => String(x || '').trim()).filter(Boolean);
        }
      } catch {}
      if (row.image_url && !parsed.includes(row.image_url)) {
        parsed.unshift(row.image_url);
      }
      const images = [...new Set(parsed)];
      const stat = statsMap
        ? statsMap.get(Number(row.id))
        : db
            .prepare(
              'SELECT COUNT(*) AS cnt, ROUND(AVG(rating), 1) AS avg_r FROM reviews WHERE product_id = ?'
            )
            .get(Number(row.id));
      const { images_json: _ignored, ...rest } = row;
      return {
        ...rest,
        image_url: images[0] || row.image_url || '',
        images,
        review_count: Number(stat?.review_count ?? stat?.cnt ?? 0),
        avg_rating: Number(stat?.avg_rating ?? stat?.avg_r ?? 0),
      };
    }

    function resolveProductImages(body, fallbackImages = []) {
      const hasGalleryArray = Array.isArray(body.images);
      let rawList = [];

      if (hasGalleryArray) {
        rawList = body.images;
      } else {
        if (body.image_data) {
          rawList.push(body.image_data);
        } else if (body.image_url !== undefined) {
          if (body.image_url) rawList.push(body.image_url);
        } else {
          rawList = [...fallbackImages];
        }
      }

      const resolved = [];
      for (const entry of rawList) {
        const val = String(entry || '').trim();
        if (!val) continue;
        if (val.startsWith('data:image/')) {
          const saved = saveBase64Image(val, uploadsDir);
          if (!saved) {
            return {
              error: 'Invalid image format. Please use PNG, JPEG, WebP, or GIF.',
            };
          }
          resolved.push(saved);
        } else {
          resolved.push(val);
        }
      }

      if (hasGalleryArray && body.image_data) {
        const savedExtra = saveBase64Image(body.image_data, uploadsDir);
        if (!savedExtra) {
          return { error: 'Invalid image format. Please use PNG, JPEG, WebP, or GIF.' };
        }
        resolved.push(savedExtra);
      }

      const unique = [...new Set(resolved)];
      return {
        images: unique,
        coverUrl: unique[0] || '',
      };
    }

    if (pathname === '/api/products' && method === 'GET') {
      const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
      const category = String(urlObj.searchParams.get('category') || '').trim();
      const onlyAvailable = urlObj.searchParams.get('available') === '1';
      const inStockOnly = urlObj.searchParams.get('inStock') === '1';
      const dealsOnly = urlObj.searchParams.get('dealsOnly') === '1';
      const minPriceRaw = urlObj.searchParams.get('minPrice');
      const maxPriceRaw = urlObj.searchParams.get('maxPrice');
      const sort = String(urlObj.searchParams.get('sort') || 'featured').trim();

      let sql = 'SELECT * FROM products WHERE 1=1';
      const params = [];

      if (onlyAvailable) {
        sql += ' AND is_available = 1';
      }
      if (inStockOnly) {
        sql += ' AND is_available = 1 AND stock > 0';
      }
      if (dealsOnly) {
        sql += ' AND mrp IS NOT NULL AND mrp > price';
      }
      if (minPriceRaw !== null && minPriceRaw !== '' && Number.isFinite(Number(minPriceRaw))) {
        sql += ' AND price >= ?';
        params.push(Number(minPriceRaw));
      }
      if (maxPriceRaw !== null && maxPriceRaw !== '' && Number.isFinite(Number(maxPriceRaw))) {
        sql += ' AND price <= ?';
        params.push(Number(maxPriceRaw));
      }
      if (category && category !== 'All') {
        sql += ' AND category = ?';
        params.push(category);
      }
      if (q) {
        sql +=
          ' AND (LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }

      if (sort === 'price_asc') {
        sql += ' ORDER BY price ASC, id DESC';
      } else if (sort === 'price_desc') {
        sql += ' ORDER BY price DESC, id DESC';
      } else if (sort === 'discount') {
        sql += ' ORDER BY CASE WHEN mrp IS NOT NULL AND mrp > price THEN (mrp - price) * 1.0 / mrp ELSE 0 END DESC, id DESC';
      } else if (sort === 'newest') {
        sql += ' ORDER BY id DESC';
      } else {
        sql += ' ORDER BY is_featured DESC, id DESC';
      }

      const statsMap = getReviewStatsMap();
      const products = db
        .prepare(sql)
        .all(...params)
        .map((row) => hydrateProduct(row, statsMap));
      return sendJson(res, 200, { products });
    }

    // Product Reviews: list & create
    const productReviewsMatch = pathname.match(/^\/api\/products\/(\d+)\/reviews$/);
    if (productReviewsMatch && method === 'GET') {
      const id = Number(productReviewsMatch[1]);
      const product = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (!product) return sendError(res, 404, 'Product not found.');

      const reviews = db
        .prepare('SELECT id, product_id, reviewer_name, rating, comment, created_at FROM reviews WHERE product_id = ? ORDER BY id DESC')
        .all(id);
      const stat = db
        .prepare('SELECT COUNT(*) AS cnt, ROUND(AVG(rating), 1) AS avg_r FROM reviews WHERE product_id = ?')
        .get(id);
      return sendJson(res, 200, {
        reviews,
        review_count: Number(stat?.cnt || 0),
        avg_rating: Number(stat?.avg_r || 0),
      });
    }

    if (productReviewsMatch && method === 'POST') {
      const id = Number(productReviewsMatch[1]);
      const product = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (!product) return sendError(res, 404, 'Product not found.');

      const customerUser = getSessionUser(db, req, 'customer');
      const body = await readJsonBody(req);
      const reviewerName = String(
        body.reviewer_name || customerUser?.name || ''
      ).trim();
      const rating = Math.round(Number(body.rating));
      const comment = String(body.comment || '').trim();

      if (!reviewerName) return sendError(res, 400, 'Please enter your name.');
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        return sendError(res, 400, 'Please select a star rating between 1 and 5.');
      }
      if (!comment || comment.length < 3) {
        return sendError(res, 400, 'Please write a short review (at least 3 characters).');
      }

      const now = new Date().toISOString();
      const info = db
        .prepare(
          'INSERT INTO reviews (product_id, user_id, reviewer_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(
          id,
          customerUser?.id || null,
          reviewerName.slice(0, 80),
          rating,
          comment.slice(0, 800),
          now
        );

      const review = db
        .prepare('SELECT id, product_id, reviewer_name, rating, comment, created_at FROM reviews WHERE id = ?')
        .get(Number(info.lastInsertRowid));
      const stat = db
        .prepare('SELECT COUNT(*) AS cnt, ROUND(AVG(rating), 1) AS avg_r FROM reviews WHERE product_id = ?')
        .get(id);

      return sendJson(res, 201, {
        review,
        review_count: Number(stat?.cnt || 0),
        avg_rating: Number(stat?.avg_r || 0),
      });
    }

    // Products: single
    const productIdMatch = pathname.match(/^\/api\/products\/(\d+)$/);
    if (productIdMatch && method === 'GET') {
      const id = Number(productIdMatch[1]);
      const product = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(id);
      if (!product) return sendError(res, 404, 'Product not found.');
      const reviews = db
        .prepare('SELECT id, product_id, reviewer_name, rating, comment, created_at FROM reviews WHERE product_id = ? ORDER BY id DESC')
        .all(id);
      return sendJson(res, 200, { product: hydrateProduct(product), reviews });
    }

    // Products: create (Admin)
    if (pathname === '/api/products' && method === 'POST') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const category = String(body.category || 'General').trim() || 'General';
      const price = Number(body.price);
      const mrp =
        body.mrp !== undefined && body.mrp !== '' && body.mrp !== null
          ? Number(body.mrp)
          : null;
      const unit = String(body.unit || 'piece').trim() || 'piece';
      const stock = Number.isFinite(Number(body.stock))
        ? Math.max(0, Math.floor(Number(body.stock)))
        : 10;
      const isAvailable = body.is_available === false || body.is_available === 0 ? 0 : 1;
      const isFeatured = body.is_featured === true || body.is_featured === 1 ? 1 : 0;
      const description = String(body.description || '').trim();

      if (!name) return sendError(res, 400, 'Product name is required.');
      if (!Number.isFinite(price) || price < 0) {
        return sendError(res, 400, 'Valid product price is required.');
      }

      const imgRes = resolveProductImages(body, []);
      if (imgRes.error) return sendError(res, 400, imgRes.error);

      const now = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO products (
            name, category, price, mrp, unit, stock, is_available, is_featured,
            description, image_url, images_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          name,
          category,
          price,
          mrp,
          unit,
          stock,
          isAvailable,
          isFeatured,
          description,
          imgRes.coverUrl,
          JSON.stringify(imgRes.images),
          now,
          now
        );

      const product = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(Number(info.lastInsertRowid));
      return sendJson(res, 201, { product: hydrateProduct(product) });
    }

    // Products: update (Admin)
    if (productIdMatch && method === 'PUT') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const id = Number(productIdMatch[1]);
      const existing = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(id);
      if (!existing) return sendError(res, 404, 'Product not found.');

      const body = await readJsonBody(req);
      const name =
        body.name !== undefined ? String(body.name).trim() : existing.name;
      const category =
        body.category !== undefined
          ? String(body.category).trim() || 'General'
          : existing.category;
      const price =
        body.price !== undefined ? Number(body.price) : existing.price;
      const mrp =
        body.mrp !== undefined
          ? body.mrp === '' || body.mrp === null
            ? null
            : Number(body.mrp)
          : existing.mrp;
      const unit =
        body.unit !== undefined
          ? String(body.unit).trim() || 'piece'
          : existing.unit;
      const stock =
        body.stock !== undefined
          ? Math.max(0, Math.floor(Number(body.stock)))
          : existing.stock;
      const isAvailable =
        body.is_available !== undefined
          ? body.is_available === false || body.is_available === 0
            ? 0
            : 1
          : existing.is_available;
      const isFeatured =
        body.is_featured !== undefined
          ? body.is_featured === true || body.is_featured === 1
            ? 1
            : 0
          : existing.is_featured;
      const description =
        body.description !== undefined
          ? String(body.description).trim()
          : existing.description;

      if (!name) return sendError(res, 400, 'Product name is required.');
      if (!Number.isFinite(price) || price < 0) {
        return sendError(res, 400, 'Valid product price is required.');
      }

      const existingHydrated = hydrateProduct(existing);
      const imgRes = resolveProductImages(body, existingHydrated.images);
      if (imgRes.error) return sendError(res, 400, imgRes.error);

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE products
         SET name = ?, category = ?, price = ?, mrp = ?, unit = ?, stock = ?,
             is_available = ?, is_featured = ?, description = ?, image_url = ?, images_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        name,
        category,
        price,
        mrp,
        unit,
        stock,
        isAvailable,
        isFeatured,
        description,
        imgRes.coverUrl,
        JSON.stringify(imgRes.images),
        now,
        id
      );

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      return sendJson(res, 200, { product: hydrateProduct(product) });
    }

    // Products: delete (Admin)
    if (productIdMatch && method === 'DELETE') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }
      const id = Number(productIdMatch[1]);
      const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
      if (info.changes === 0) return sendError(res, 404, 'Product not found.');
      return sendJson(res, 200, { ok: true });
    }

    // Orders / Bookings: create (Customer Login Required)
    if (pathname === '/api/orders' && method === 'POST') {
      const user = getSessionUser(db, req, 'customer');
      if (!user) {
        return sendError(
          res,
          401,
          'Please sign in with your Email & OTP before placing an order or booking.'
        );
      }
      const body = await readJsonBody(req);

      const customerName = String(
        body.customer_name || (user ? user.name : '')
      ).trim();
      const customerPhone = normalizePhone(
        body.customer_phone || (user ? user.phone : '')
      );
      const orderType = VALID_ORDER_TYPES.has(body.order_type)
        ? body.order_type
        : 'booking';
      const customerAddress =
        orderType === 'delivery'
          ? String(
              body.customer_address !== undefined
                ? body.customer_address
                : user
                  ? user.address
                  : ''
            ).trim()
          : '';
      const bookingDate = String(body.booking_date || '').trim();
      const bookingSlot = String(body.booking_slot || '').trim();
      const paymentMethod =
        String(body.payment_method || 'Pay on Delivery / Pickup').trim() ||
        'Pay on Delivery / Pickup';
      const notes = String(body.notes || '').trim();
      const rawItems = Array.isArray(body.items) ? body.items : [];

      if (!customerName) {
        return sendError(res, 400, 'Customer name is required.');
      }
      if (!customerPhone || customerPhone.length < 6) {
        return sendError(res, 400, 'Valid phone number is required.');
      }
      if (orderType === 'delivery' && !customerAddress) {
        return sendError(
          res,
          400,
          'Delivery address is required for delivery orders.'
        );
      }
      if (rawItems.length === 0) {
        return sendError(res, 400, 'Please add at least one product.');
      }

      // Aggregate quantities by product_id
      const qtyByProduct = new Map();
      for (const entry of rawItems) {
        const pid = Number(entry.product_id);
        const qty = Math.floor(Number(entry.quantity));
        if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(qty) || qty <= 0) {
          return sendError(res, 400, 'Invalid product or quantity in order.');
        }
        qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
      }

      db.exec('BEGIN');
      try {
        let totalAmount = 0;
        const resolvedItems = [];

        for (const [pid, qty] of qtyByProduct.entries()) {
          const prod = db
            .prepare('SELECT * FROM products WHERE id = ?')
            .get(pid);
          if (!prod) {
            throw Object.assign(new Error(`Product #${pid} not found.`), {
              statusCode: 404,
            });
          }
          if (!prod.is_available) {
            throw Object.assign(
              new Error(`"${prod.name}" is currently unavailable.`),
              { statusCode: 400 }
            );
          }
          if (prod.stock < qty) {
            throw Object.assign(
              new Error(
                `Only ${prod.stock} ${prod.unit} available for "${prod.name}".`
              ),
              { statusCode: 400 }
            );
          }

          const newStock = prod.stock - qty;
          db.prepare('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?').run(
            newStock,
            new Date().toISOString(),
            prod.id
          );

          const lineTotal = Number((prod.price * qty).toFixed(2));
          totalAmount += lineTotal;
          resolvedItems.push({
            product_id: prod.id,
            product_name: prod.name,
            product_image: prod.image_url || '',
            unit_price: prod.price,
            quantity: qty,
            line_total: lineTotal,
          });
        }

        totalAmount = Number(totalAmount.toFixed(2));
        const now = new Date().toISOString();
        const orderCode = generateOrderCode(db);

        let linkedUserId = user ? user.id : null;
        if (!linkedUserId) {
          const matchedCustomer = db
            .prepare("SELECT id FROM users WHERE phone = ? AND role = 'customer'")
            .get(customerPhone);
          if (matchedCustomer) linkedUserId = matchedCustomer.id;
        }

        const orderRes = db
          .prepare(
            `INSERT INTO orders (
              order_code, user_id, customer_name, customer_phone, customer_address,
              order_type, booking_date, booking_slot, payment_method, notes, admin_note, status,
              total_amount, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'Pending', ?, ?, ?)`
          )
          .run(
            orderCode,
            linkedUserId,
            customerName,
            customerPhone,
            customerAddress,
            orderType,
            bookingDate,
            bookingSlot,
            paymentMethod,
            notes,
            totalAmount,
            now,
            now
          );

        const orderId = Number(orderRes.lastInsertRowid);
        const insertItem = db.prepare(
          `INSERT INTO order_items (
            order_id, product_id, product_name, product_image, unit_price, quantity, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const item of resolvedItems) {
          insertItem.run(
            orderId,
            item.product_id,
            item.product_name,
            item.product_image,
            item.unit_price,
            item.quantity,
            item.line_total
          );
        }

        db.exec('COMMIT');

        const created = db
          .prepare('SELECT * FROM orders WHERE id = ?')
          .get(orderId);
        return sendJson(res, 201, { order: attachOrderItems(db, [created])[0] });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }

    // Customer Dashboard: My orders
    if (pathname === '/api/orders/my' && method === 'GET') {
      const user = getSessionUser(db, req, 'customer');
      if (!user) {
        return sendError(res, 401, 'Please login to view your dashboard.');
      }

      const orders = db
        .prepare(
          `SELECT * FROM orders
           WHERE user_id = ? OR customer_phone = ?
           ORDER BY id DESC`
        )
        .all(user.id, user.phone);
      return sendJson(res, 200, { orders: attachOrderItems(db, orders) });
    }

    // Customer: Track order by phone + optional orderCode
    if (pathname === '/api/orders/track' && method === 'GET') {
      const phone = normalizePhone(urlObj.searchParams.get('phone'));
      const orderCode = String(urlObj.searchParams.get('orderCode') || '')
        .trim()
        .toUpperCase();

      if (!phone || phone.length < 6) {
        return sendError(res, 400, 'Please enter your phone number.');
      }

      let orders;
      if (orderCode) {
        orders = db
          .prepare(
            'SELECT * FROM orders WHERE customer_phone = ? AND UPPER(order_code) = ? ORDER BY id DESC'
          )
          .all(phone, orderCode);
      } else {
        orders = db
          .prepare(
            'SELECT * FROM orders WHERE customer_phone = ? ORDER BY id DESC'
          )
          .all(phone);
      }

      return sendJson(res, 200, { orders: attachOrderItems(db, orders) });
    }

    // Customer: Cancel pending order
    const cancelMatch = pathname.match(/^\/api\/orders\/(\d+)\/cancel$/);
    if (cancelMatch && method === 'POST') {
      const user = getSessionUser(db, req, 'customer');
      const orderId = Number(cancelMatch[1]);
      const body = await readJsonBody(req);
      const phoneFromBody = normalizePhone(body.phone);

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return sendError(res, 404, 'Booking not found.');

      const ownsViaSession =
        user && (order.user_id === user.id || order.customer_phone === user.phone || user.role === 'admin');
      const ownsViaPhone = phoneFromBody && phoneFromBody === order.customer_phone;

      if (!ownsViaSession && !ownsViaPhone) {
        return sendError(res, 403, 'Not authorized to cancel this booking.');
      }
      if (order.status === 'Cancelled') {
        return sendError(res, 400, 'This booking is already cancelled and locked.');
      }
      if (!['Pending', 'Confirmed'].includes(order.status)) {
        return sendError(
          res,
          400,
          `Bookings with status "${order.status}" cannot be cancelled.`
        );
      }

      db.exec('BEGIN');
      try {
        const items = db
          .prepare('SELECT * FROM order_items WHERE order_id = ?')
          .all(orderId);
        const now = new Date().toISOString();
        for (const item of items) {
          if (item.product_id) {
            db.prepare(
              'UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?'
            ).run(item.quantity, now, item.product_id);
          }
        }
        db.prepare(
          "UPDATE orders SET status = 'Cancelled', cancelled_by = 'customer', cancelled_at = ?, updated_at = ? WHERE id = ?"
        ).run(now, now, orderId);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      return sendJson(res, 200, { order: attachOrderItems(db, [updated])[0] });
    }

    // Admin: Stats
    if (pathname === '/api/admin/stats' && method === 'GET') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const productStats = db
        .prepare(
          `SELECT
             COUNT(*) AS total_products,
             SUM(CASE WHEN is_available = 1 AND stock > 0 THEN 1 ELSE 0 END) AS in_stock_products,
             SUM(CASE WHEN stock = 0 THEN 1 ELSE 0 END) AS out_of_stock_products
           FROM products`
        )
        .get();

      const orderStats = db
        .prepare(
          `SELECT
             COUNT(*) AS total_orders,
             SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending_orders,
             SUM(CASE WHEN status = 'Confirmed' THEN 1 ELSE 0 END) AS confirmed_orders,
             SUM(CASE WHEN status IN ('Ready', 'Shipping') THEN 1 ELSE 0 END) AS ready_orders,
             SUM(CASE WHEN status = 'Shipping' THEN 1 ELSE 0 END) AS shipping_orders,
             SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_orders,
             SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
             COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total_amount ELSE 0 END), 0) AS active_revenue,
             COALESCE(SUM(CASE WHEN status = 'Completed' THEN total_amount ELSE 0 END), 0) AS completed_revenue
           FROM orders`
        )
        .get();

      return sendJson(res, 200, {
        products: productStats,
        orders: orderStats,
      });
    }

    // Admin: List all orders
    if (pathname === '/api/admin/orders' && method === 'GET') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const status = String(urlObj.searchParams.get('status') || '').trim();
      const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();

      let sql = 'SELECT * FROM orders WHERE 1=1';
      const params = [];

      if (status && status !== 'All' && VALID_STATUSES.has(status)) {
        sql += ' AND status = ?';
        params.push(status);
      }
      if (q) {
        sql +=
          ' AND (LOWER(order_code) LIKE ? OR LOWER(customer_name) LIKE ? OR customer_phone LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }
      sql += ' ORDER BY id DESC';

      const orders = db.prepare(sql).all(...params);
      return sendJson(res, 200, { orders: attachOrderItems(db, orders) });
    }

    // Admin: Update order status / note
    const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (adminOrderMatch && method === 'PATCH') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const orderId = Number(adminOrderMatch[1]);
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) return sendError(res, 404, 'Booking not found.');

      if (order.status === 'Cancelled') {
        return sendError(
          res,
          400,
          'This booking is already cancelled and locked from further changes.'
        );
      }

      const body = await readJsonBody(req);
      const nextStatus =
        body.status !== undefined ? String(body.status).trim() : order.status;
      const adminNote =
        body.admin_note !== undefined
          ? String(body.admin_note).trim()
          : order.admin_note;

      if (!VALID_STATUSES.has(nextStatus)) {
        return sendError(res, 400, 'Invalid booking status.');
      }

      const now = new Date().toISOString();
      db.exec('BEGIN');
      try {
        let cancelledBy = order.cancelled_by || '';
        let cancelledAt = order.cancelled_at || '';
        if (nextStatus === 'Cancelled') {
          const items = db
            .prepare('SELECT * FROM order_items WHERE order_id = ?')
            .all(orderId);
          for (const item of items) {
            if (item.product_id) {
              db.prepare(
                'UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?'
              ).run(item.quantity, now, item.product_id);
            }
          }
          cancelledBy = 'owner';
          cancelledAt = now;
        }

        db.prepare(
          'UPDATE orders SET status = ?, admin_note = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?'
        ).run(nextStatus, adminNote, cancelledBy, cancelledAt, now, orderId);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      return sendJson(res, 200, { order: attachOrderItems(db, [updated])[0] });
    }

    // Admin: Delete order
    if (adminOrderMatch && method === 'DELETE') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }
      const orderId = Number(adminOrderMatch[1]);
      const info = db.prepare('DELETE FROM orders WHERE id = ?').run(orderId);
      if (info.changes === 0) return sendError(res, 404, 'Booking not found.');
      return sendJson(res, 200, { ok: true });
    }

    // Admin: Update store settings
    if (pathname === '/api/admin/settings' && method === 'PUT') {
      const user = getSessionUser(db, req, 'admin');
      if (!user || user.role !== 'admin') {
        return sendError(res, 403, 'Admin access required.');
      }

      const body = await readJsonBody(req);
      const allowed = [
        'store_name',
        'store_tagline',
        'store_phone',
        'store_whatsapp',
        'store_address',
        'store_hours',
        'announcement_text',
        'currency_symbol',
      ];
      const upsert = db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      for (const key of allowed) {
        if (body[key] !== undefined) {
          upsert.run(key, String(body[key]).trim());
        }
      }
      return sendJson(res, 200, { settings: getStoreSettings(db) });
    }

    return sendError(res, 404, 'API route not found.');
  } catch (err) {
    const status = err.statusCode || 500;
    return sendError(res, status, err.message || 'Internal server error.');
  }
}

module.exports = { handleApi };
