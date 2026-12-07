const crypto = require('node:crypto');

const CUSTOMER_COOKIE = 'store_customer_session';
const ADMIN_COOKIE = 'store_admin_session';
const LEGACY_COOKIE = 'store_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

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
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const safeScope = scope === 'admin' ? 'admin' : 'customer';
  db.prepare(
    'INSERT INTO sessions (token, user_id, scope, expires_at) VALUES (?, ?, ?, ?)'
  ).run(token, userId, safeScope, expiresAt);
  return { token, expiresAt };
}

function getSessionUser(db, req, scope = 'auto') {
  const token = getSessionToken(req, scope);
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.name, u.phone, u.email, u.role, u.address, s.scope AS session_scope, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  const sessionScope = row.session_scope || 'customer';
  if (scope === 'admin' && sessionScope !== 'admin') return null;
  if (scope === 'customer' && sessionScope !== 'customer') return null;

  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    address: row.address || '',
  };
}

function deleteSession(db, req, scope = 'auto') {
  const token = getSessionToken(req, scope);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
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
  return `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  sessionCookieHeader,
};
