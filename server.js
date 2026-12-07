const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { initDb } = require('./src/db');
const { handleApi } = require('./src/routes');
const { serveStaticFile } = require('./src/helpers');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function createAppServer(options = {}) {
  const rootDir = options.rootDir || __dirname;
  if (!options.skipEnvFile) {
    loadEnvFile(path.join(rootDir, '.env'));
  }

  const dataRoot = !options.skipEnvFile && process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : rootDir;
  const dbPath =
    options.dbPath ||
    (!options.skipEnvFile && process.env.DB_PATH) ||
    path.join(dataRoot, 'data', 'store.db');
  const uploadsDir =
    options.uploadsDir ||
    (!options.skipEnvFile && process.env.UPLOADS_DIR) ||
    path.join(dataRoot, 'uploads');
  const publicDir =
    options.publicDir || path.join(rootDir, 'public');

  const db = initDb(dbPath, uploadsDir, {
    adminEmail: options.adminEmail || process.env.ADMIN_EMAIL || '',
  });

  const apiOptions = {
    emailTransport: options.emailTransport || null,
    adminEmail: options.adminEmail || '',
  };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      return handleApi(req, res, urlObj, db, uploadsDir, apiOptions);
    }

    if (pathname.startsWith('/uploads/')) {
      const rel = pathname.slice('/uploads/'.length);
      return serveStaticFile(res, uploadsDir, rel);
    }

    if (pathname === '/' || pathname === '') {
      return serveStaticFile(res, publicDir, 'index.html');
    }
    if (pathname === '/admin' || pathname === '/admin/') {
      return serveStaticFile(res, publicDir, 'admin.html');
    }

    return serveStaticFile(res, publicDir, pathname.slice(1));
  });

  server.db = db;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createAppServer();
  server.listen(port, () => {
    console.log(`Harnoor Collection running at http://localhost:${port}`);
    console.log(`Customer Storefront: http://localhost:${port}/`);
    console.log(`Admin Panel:         http://localhost:${port}/admin`);
  });
}

module.exports = { createAppServer };
