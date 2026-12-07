const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

function initDb(dbPath, uploadsDir, options = {}) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      email TEXT,
      address TEXT DEFAULT '',
      password_hash TEXT DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('customer', 'admin')) DEFAULT 'customer',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scope TEXT NOT NULL DEFAULT 'customer',
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      revoked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      price REAL NOT NULL,
      mrp REAL,
      unit TEXT NOT NULL DEFAULT 'piece',
      stock INTEGER NOT NULL DEFAULT 10,
      is_available INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      images_json TEXT DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT DEFAULT '',
      order_type TEXT NOT NULL CHECK (order_type IN ('delivery', 'pickup', 'booking')) DEFAULT 'booking',
      booking_date TEXT DEFAULT '',
      booking_slot TEXT DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'Pay on Delivery / Pickup',
      notes TEXT DEFAULT '',
      admin_note TEXT DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('Pending', 'Confirmed', 'Ready', 'Shipping', 'Completed', 'Cancelled')) DEFAULT 'Pending',
      cancelled_by TEXT DEFAULT '',
      cancelled_at TEXT DEFAULT '',
      total_amount REAL NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      product_image TEXT DEFAULT '',
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      phone TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_otps (
      target TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewer_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reviews_product_id ON reviews(product_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
    ON users(LOWER(email))
    WHERE email IS NOT NULL AND email != '';
  `);

  // Safe migration for booking_slot / cancelled_by / cancelled_at columns if DB existed earlier
  const orderCols = db.prepare('PRAGMA table_info(orders)').all();
  if (!orderCols.some((c) => c.name === 'booking_slot')) {
    db.exec("ALTER TABLE orders ADD COLUMN booking_slot TEXT DEFAULT ''");
  }
  if (!orderCols.some((c) => c.name === 'cancelled_by')) {
    db.exec("ALTER TABLE orders ADD COLUMN cancelled_by TEXT DEFAULT ''");
  }
  if (!orderCols.some((c) => c.name === 'cancelled_at')) {
    db.exec("ALTER TABLE orders ADD COLUMN cancelled_at TEXT DEFAULT ''");
  }

  // Safe migration to allow 'Shipping' in orders.status CHECK constraint
  const ordersSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
    .get();
  if (ordersSchemaRow && ordersSchemaRow.sql && !ordersSchemaRow.sql.includes("'Shipping'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('PRAGMA legacy_alter_table = ON;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        ALTER TABLE orders RENAME TO orders_old;
        CREATE TABLE orders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_code TEXT NOT NULL UNIQUE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          customer_address TEXT DEFAULT '',
          order_type TEXT NOT NULL CHECK (order_type IN ('delivery', 'pickup', 'booking')) DEFAULT 'booking',
          booking_date TEXT DEFAULT '',
          booking_slot TEXT DEFAULT '',
          payment_method TEXT NOT NULL DEFAULT 'Pay on Delivery / Pickup',
          notes TEXT DEFAULT '',
          admin_note TEXT DEFAULT '',
          status TEXT NOT NULL CHECK (status IN ('Pending', 'Confirmed', 'Ready', 'Shipping', 'Completed', 'Cancelled')) DEFAULT 'Pending',
          cancelled_by TEXT DEFAULT '',
          cancelled_at TEXT DEFAULT '',
          total_amount REAL NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO orders (
          id, order_code, user_id, customer_name, customer_phone, customer_address,
          order_type, booking_date, booking_slot, payment_method, notes, admin_note,
          status, cancelled_by, cancelled_at, total_amount, created_at, updated_at
        )
        SELECT
          id, order_code, user_id, customer_name, customer_phone, customer_address,
          order_type, booking_date, booking_slot, payment_method, notes, admin_note,
          status, COALESCE(cancelled_by, ''), COALESCE(cancelled_at, ''), total_amount, created_at, updated_at
        FROM orders_old;
        DROP TABLE orders_old;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA legacy_alter_table = OFF;');
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Repair order_items foreign key if an earlier table rename rewrote REFERENCES orders to orders_old
  const orderItemsSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_items'")
    .get();
  if (orderItemsSchemaRow && orderItemsSchemaRow.sql && orderItemsSchemaRow.sql.includes('orders_old')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        ALTER TABLE order_items RENAME TO order_items_old;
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
        INSERT INTO order_items (
          id, order_id, product_id, product_name, product_image, unit_price, quantity, line_total
        )
        SELECT
          id, order_id, product_id, product_name, product_image, unit_price, quantity, line_total
        FROM order_items_old;
        DROP TABLE order_items_old;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Upgrade any old sequential BK-XXXX order codes to random traceable HC-XXXXXX codes
  const legacyOrders = db.prepare("SELECT id FROM orders WHERE order_code LIKE 'BK-%'").all();
  if (legacyOrders.length > 0) {
    const existsStmt = db.prepare('SELECT 1 FROM orders WHERE order_code = ? LIMIT 1');
    const updateCodeStmt = db.prepare('UPDATE orders SET order_code = ? WHERE id = ?');
    for (const row of legacyOrders) {
      let newCode = '';
      for (let i = 0; i < 20; i++) {
        const candidate = `HC-${crypto.randomInt(100000, 1000000)}`;
        if (!existsStmt.get(candidate)) {
          newCode = candidate;
          break;
        }
      }
      if (!newCode) newCode = `HC-${crypto.randomInt(100000, 1000000)}`;
      updateCodeStmt.run(newCode, row.id);
    }
  }

  // Safe migration for multi-image gallery column on products
  const productCols = db.prepare('PRAGMA table_info(products)').all();
  if (!productCols.some((c) => c.name === 'images_json')) {
    db.exec("ALTER TABLE products ADD COLUMN images_json TEXT DEFAULT '[]'");
  }

  // Safe migration for session scope isolation ('customer' vs 'admin')
  const sessionCols = db.prepare('PRAGMA table_info(sessions)').all();
  if (!sessionCols.some((c) => c.name === 'scope')) {
    db.exec("ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'customer'");
  }

  seedCoreConfig(db, options.adminEmail || process.env.ADMIN_EMAIL || '');
  return db;
}

function seedCoreConfig(db, configuredAdminEmail = '') {
  const now = new Date().toISOString();

  const defaultSettings = {
    store_name: 'Harnoor Collection',
    store_tagline: 'Exclusive collection — browse live products, reserve items & book online.',
    store_phone: '+91 8851796839',
    store_whatsapp: '918851796839',
    store_address: 'B-88 F-Block, Gali No 18, Kuwar Singh Nagar, Nangloi, New Delhi',
    store_hours: '',
    announcement_text: 'Welcome to Harnoor Collection • Contact: 8851796839 • Easy Online Booking & Store Pickup',
    currency_symbol: '₹',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, value);
  }

  // Ensure default phone/whatsapp are updated if still pointing to old placeholder
  const curPhone = db.prepare("SELECT value FROM settings WHERE key = 'store_phone'").get();
  if (curPhone && curPhone.value === '+91 98765 43210') {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'store_phone'").run(defaultSettings.store_phone);
    db.prepare("UPDATE settings SET value = ? WHERE key = 'store_whatsapp'").run(defaultSettings.store_whatsapp);
    db.prepare("UPDATE settings SET value = ? WHERE key = 'announcement_text'").run(defaultSettings.announcement_text);
  }

  // Update old placeholder address / hours if still present
  const curAddress = db.prepare("SELECT value FROM settings WHERE key = 'store_address'").get();
  if (curAddress && (curAddress.value === 'Main Market Road, Near City Center' || curAddress.value === 'Main Market Road')) {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'store_address'").run(defaultSettings.store_address);
  }
  const curHours = db.prepare("SELECT value FROM settings WHERE key = 'store_hours'").get();
  if (curHours && curHours.value === 'Mon – Sun: 10:00 AM – 9:00 PM') {
    db.prepare("UPDATE settings SET value = '' WHERE key = 'store_hours'").run();
  }

  // Ensure Admin exists with phone 8851796839 and sync ADMIN_EMAIL if configured
  const normalizedAdminEmail = String(configuredAdminEmail || '').trim().toLowerCase();
  const existingAdmin = db.prepare("SELECT id, email, phone, address FROM users WHERE role = 'admin' LIMIT 1").get();
  if (!existingAdmin) {
    db.prepare(
      `INSERT INTO users (name, phone, email, address, password_hash, role, created_at)
       VALUES (?, ?, ?, ?, ?, 'admin', ?)`
    ).run(
      'Harnoor Admin',
      '8851796839',
      normalizedAdminEmail || null,
      defaultSettings.store_address,
      hashPassword('admin123'),
      now
    );
  } else {
    if (existingAdmin.phone === '9999999999') {
      db.prepare("UPDATE users SET phone = '8851796839', name = 'Harnoor Admin' WHERE id = ?").run(
        existingAdmin.id
      );
    }
    if (!existingAdmin.address || existingAdmin.address === 'Harnoor Collection Showroom') {
      db.prepare('UPDATE users SET address = ? WHERE id = ?').run(
        defaultSettings.store_address,
        existingAdmin.id
      );
    }
    if (normalizedAdminEmail && existingAdmin.email !== normalizedAdminEmail) {
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run(
        normalizedAdminEmail,
        existingAdmin.id
      );
    }
  }
}

module.exports = { initDb };
