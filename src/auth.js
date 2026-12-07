const crypto = require('node:crypto');

const CUSTOMER_COOKIE = 'store_customer_session';
const ADMIN_COOKIE = 'store_admin_session';
const LEGACY_COOKIE = 'store_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 365; // 365 days (Amazon/Flipkart style persistent login)
const FALLBACK_PROCESS_SECRET = crypto.randomBytes(32).toString('hex');

function getTokenSecret() {
  const seed =
    process.env.SESSION_SECRET ||
    process.env.EMAIL_WEBHOOK_SECRET ||
    process.env.GMAIL_APP_PASSWORD ||
    process.env.ADMIN_EMAIL ||
    '';
  if (!seed) return FALLBACK_PROCESS_SECRET;
  return crypto.createHash('sha256').update(`hc-session:${seed}`).digest('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function signSessionPayload(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(body)
    .digest('base64url');
  return `hc1.${body}.${sig}`;
}

function verifySignedToken(token) {
  if (!token || typeof token !== 'string' || !token.startsWith('hc1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getTokenSecret())
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || !payload.exp || Number(payload.exp) < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hash] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getSessionToken(req, scope = 'auto') {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req);
  if (scope === 'admin') {
    return cookies[ADMIN_COOKIE] || cookies[LEGACY_COOKIE] || null;
  }
  if (scope === 'customer') {
    return cookies[CUSTOMER_COOKIE] || cookies[LEGACY_COOKIE] || null;
  }
  return cookies[ADMIN_COOKIE] || cookies[CUSTOMER_COOKIE] || cookies[LEGACY_COOKIE] || null;
}

function createSession(db, userId, scope = 'customer') {
  const safeScope = scope === 'admin' ? 'admin' : 'customer';
  const userRow = db
    .prepare('SELECT id, name, phone, email, role, address FROM users WHERE id = ?')
    .get(userId);
  const expMs = Date.now() + SESSION_TTL_MS;
  const expiresAt = new Date(expMs).toISOString();
  const token = userRow
    ? signSessionPayload({
        jti: crypto.randomBytes(8).toString('hex'),
        uid: userRow.id,
        email: userRow.email || '',
        phone: userRow.phone || '',
        name: userRow.name || 'Customer',
        address: userRow.address || '',
        role: userRow.role || 'customer',
        scope: safeScope,
        exp: expMs,
      })
    : crypto.randomBytes(32).toString('hex');

  db.prepare(
    'INSERT INTO sessions (token, user_id, scope, expires_at) VALUES (?, ?, ?, ?)'
  ).run(token, userId, safeScope, expiresAt);
  return { token, expiresAt };
}

function resolveUserFromSignedPayload(db, payload) {
  let user = null;
  if (payload.role === 'admin') {
    user = db
      .prepare("SELECT id, name, phone, email, role, address FROM users WHERE role = 'admin' LIMIT 1")
      .get();
    if (
      user &&
      payload.email &&
      user.email &&
      user.email.toLowerCase() !== String(payload.email).toLowerCase()
    ) {
      return null;
    }
    return user || null;
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const phone = String(payload.phone || '').trim();
  if (email) {
    user = db
      .prepare("SELECT id, name, phone, email, role, address FROM users WHERE LOWER(COALESCE(email, '')) = LOWER(?)")
      .get(email);
  }
  if (!user && phone) {
    user = db
      .prepare('SELECT id, name, phone, email, role, address FROM users WHERE phone = ?')
      .get(phone);
  }
  if (!user && (email || phone)) {
    const safePhone = phone || `u${crypto.randomInt(1000000000, 9999999999)}`;
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO users (name, phone, email, address, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, '', 'customer', ?)`
      )
      .run(payload.name || 'Customer', safePhone, email || null, payload.address || '', now);
    user = db
      .prepare('SELECT id, name, phone, email, role, address FROM users WHERE id = ?')
      .get(Number(info.lastInsertRowid));
  }
  return user || null;
}

function getSessionUser(db, req, scope = 'auto') {
  const token = getSessionToken(req, scope);
  if (!token) return null;

  const isRevoked = db
    .prepare('SELECT 1 FROM revoked_tokens WHERE token_hash = ? LIMIT 1')
    .get(hashToken(token));
  if (isRevoked) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.name, u.phone, u.email, u.role, u.address, s.scope AS session_scope, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (row) {
    const expiresMs = new Date(row.expires_at).getTime();
    if (expiresMs < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    const sessionScope = row.session_scope || 'customer';
    if (scope === 'admin' && sessionScope !== 'admin') return null;
    if (scope === 'customer' && sessionScope !== 'customer') return null;

    // Sliding renewal: extend session expiry on activity (Amazon/Flipkart-like stay signed in)
    if (expiresMs - Date.now() < SESSION_TTL_MS - 1000 * 60 * 60 * 24) {
      const nextExp = new Date(Date.now() + SESSION_TTL_MS).toISOString();
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(nextExp, token);
    }

    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      email: row.email,
      role: row.role,
      address: row.address || '',
    };
  }

  // Fallback for signed tokens if SQLite sessions table was reset (e.g. Render Free container restart)
  const payload = verifySignedToken(token);
  if (!payload) return null;
  const sessionScope = payload.scope || 'customer';
  if (scope === 'admin' && sessionScope !== 'admin') return null;
  if (scope === 'customer' && sessionScope !== 'customer') return null;

  const user = resolveUserFromSignedPayload(db, payload);
  if (!user) return null;

  const nextExp = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO sessions (token, user_id, scope, expires_at) VALUES (?, ?, ?, ?)'
  ).run(token, user.id, sessionScope, nextExp);

  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    role: user.role,
    address: user.address || '',
  };
}

function deleteSession(db, req, scope = 'auto') {
  const token = getSessionToken(req, scope);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    db.prepare(
      'INSERT OR IGNORE INTO revoked_tokens (token_hash, revoked_at) VALUES (?, ?)'
    ).run(hashToken(token), new Date().toISOString());
  }
}

function sessionCookieHeader(token, clear = false, scope = 'customer') {
  const cookieName = scope === 'admin' ? ADMIN_COOKIE : CUSTOMER_COOKIE;
  if (clear) {
    return [
      `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      `${LEGACY_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    ];
  }
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const expires = new Date(Date.now() + SESSION_TTL_MS).toUTCString();
  return `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}; Expires=${expires}`;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  sessionCookieHeader,
  getSessionToken,
};
