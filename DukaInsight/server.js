"use strict";

require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const connectPgSimple = require("connect-pg-simple");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { Pool } = require("pg");
const { MAX_ROWS, validateSalesRows } = require("./lib/validation");
const { getAdminConfig } = require("./lib/admin-config");
const { isAllowedOrigin } = require("./lib/request-origin");
const { meetsPasswordMinimum } = require("./lib/password-policy");

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const DATABASE_URL = process.env.DATABASE_URL || "";
const adminConfig = getAdminConfig(process.env);
const ADMIN_EMAIL = adminConfig ? adminConfig.email : "";
const ADMIN_PASSWORD = adminConfig ? adminConfig.password : "";
const isProduction = process.env.NODE_ENV === "production";
const isVercel = process.env.VERCEL === "1";
const trustsProxy = isProduction || isVercel;

if (!DATABASE_URL) throw new Error("DATABASE_URL is required. Copy .env.example to .env and configure PostgreSQL.");
if (SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: true } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});
const app = express();
const PgSessionStore = connectPgSimple(session);

app.disable("x-powered-by");
if (trustsProxy) app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "2mb", strict: true }));
app.use((req, res, next) => {
  const origin = req.get("origin");
  const forwardedHost = trustsProxy ? req.get("x-forwarded-host") : "";
  if (!isAllowedOrigin(origin, req.get("host"), forwardedHost, req.protocol, isProduction)) {
    return res.status(403).json({ error: "Cross-origin requests are not allowed." });
  }
  next();
});
app.use(session({
  name: "dukainsight.sid",
  store: new PgSessionStore({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait a few minutes and try again." }
});

const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many password change attempts. Please wait a few minutes and try again." }
});

function isValidUserId(userId) {
  if (!/^[1-9]\d{0,18}$/.test(userId)) return false;
  return BigInt(userId) <= 9223372036854775807n;
}

function requireUser(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Sign in to continue." });
  pool.query("SELECT role, is_active FROM users WHERE id = $1", [req.session.userId])
    .then((result) => {
      const user = result.rows[0];
      if (!user || !user.is_active) {
        return req.session.destroy((error) => {
          if (error) return next(error);
          res.clearCookie("dukainsight.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
          res.status(401).json({ error: "This account is unavailable. Sign in again or contact the administrator." });
        });
      }
      req.session.role = user.role;
      next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  requireUser(req, res, (error) => {
    if (error) return next(error);
    if (res.headersSent) return;
    if (req.session.role !== "admin") return res.status(403).json({ error: "Administrator access is required." });
    next();
  });
}

function publicUser(user) {
  return { id: String(user.id), name: user.name, email: user.email, role: user.role };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function startUserSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = String(user.id);
      req.session.role = user.role;
      req.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

async function initializeDatabase() {
  const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  await pool.query(schema);
  if (!ADMIN_EMAIL) {
    await pool.query("UPDATE users SET role = 'user' WHERE role = 'admin'");
    return;
  }
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE users SET role = 'user' WHERE role = 'admin' AND email <> $1", [ADMIN_EMAIL]);
    await client.query(
      "INSERT INTO users (name, email, password_hash, role, is_active) " +
      "VALUES ('DukaInsight Administrator', $1, $2, 'admin', TRUE) " +
      "ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, " +
      "role = 'admin', is_active = TRUE WHERE users.role = 'admin'",
      [ADMIN_EMAIL, passwordHash]
    );
    const admin = await client.query("SELECT role FROM users WHERE email = $1", [ADMIN_EMAIL]);
    if (!admin.rows[0] || admin.rows[0].role !== "admin") {
      throw new Error("ADMIN_EMAIL already belongs to a non-admin account. Configure a different admin email.");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

let databaseReady;
function ensureDatabaseInitialized() {
  if (!databaseReady) {
    databaseReady = initializeDatabase().catch((error) => {
      databaseReady = undefined;
      throw error;
    });
  }
  return databaseReady;
}

app.use(asyncRoute(async (req, res, next) => {
  await ensureDatabaseInitialized();
  next();
}));

app.get("/api/health", asyncRoute(async (req, res) => {
  await pool.query("SELECT 1");
  res.json({ status: "ok", database: "connected" });
}));

app.post("/api/auth/register", authLimiter, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const emailInput = typeof body.email === "string" ? body.email.trim() : "";
  const email = emailInput.toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!name || name.length > 100) return res.status(400).json({ error: "Enter your name (up to 100 characters)." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
  if (!meetsPasswordMinimum(password, emailInput, 10) || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Use a password of at least 10 characters (or exactly your email address), and no more than 72 bytes." });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  let result;
  try {
    result = await pool.query(
      "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email, role",
      [name, email, passwordHash]
    );
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An account with that email already exists. Sign in instead." });
    throw error;
  }
  await startUserSession(req, result.rows[0]);
  res.status(201).json({ user: publicUser(result.rows[0]) });
}));

app.post("/api/auth/login", authLimiter, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const result = await pool.query("SELECT id, name, email, password_hash, role, is_active FROM users WHERE email = $1", [email]);
  const user = result.rows[0];
  if (!user || !user.is_active || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  await startUserSession(req, user);
  res.json({ user: publicUser(user) });
}));

app.post("/api/auth/password", passwordChangeLimiter, requireUser, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (Buffer.byteLength(currentPassword, "utf8") > 72) {
    return res.status(400).json({ error: "Your current password is incorrect." });
  }
  const result = await pool.query(
    "SELECT email, password_hash, role FROM users WHERE id = $1",
    [req.session.userId]
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    return res.status(400).json({ error: "Your current password is incorrect." });
  }
  const minimumLength = user.role === "admin" ? 12 : 10;
  if (!meetsPasswordMinimum(newPassword, user.email, minimumLength) || Buffer.byteLength(newPassword, "utf8") > 72) {
    return res.status(400).json({
      error: "Use a password of at least " + minimumLength + " characters (or exactly your email address), and no more than 72 bytes."
    });
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const update = await pool.query(
    "UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3",
    [passwordHash, req.session.userId, user.password_hash]
  );
  if (!update.rowCount) return res.status(409).json({ error: "Your password changed during this request. Sign in again and retry." });
  res.json({ updated: true });
}));

app.post("/api/auth/logout", requireUser, asyncRoute(async (req, res) => {
  await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
  res.clearCookie("dukainsight.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
  res.status(204).end();
}));

app.get("/api/me", requireUser, asyncRoute(async (req, res) => {
  const result = await pool.query("SELECT id, name, email, role FROM users WHERE id = $1", [req.session.userId]);
  if (!result.rows[0]) return res.status(401).json({ error: "Account no longer exists. Sign in again." });
  res.json({ user: publicUser(result.rows[0]) });
}));

app.get("/api/admin/overview", requireAdmin, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT COUNT(DISTINCT u.id) FILTER (WHERE u.role = 'user')::text AS total_users, " +
    "COUNT(DISTINCT u.id) FILTER (WHERE u.role = 'user' AND u.is_active)::text AS active_users, " +
    "COUNT(DISTINCT u.id) FILTER (WHERE u.role = 'user' AND NOT u.is_active)::text AS suspended_users, " +
    "COUNT(s.id) FILTER (WHERE u.role = 'user')::text AS sales_records, " +
    "COALESCE(SUM(s.quantity * s.unit_price) FILTER (WHERE u.role = 'user'), 0)::text AS revenue " +
    "FROM users u LEFT JOIN sales s ON s.user_id = u.id"
  );
  res.json({ overview: result.rows[0] });
}));

app.get("/api/admin/activity", requireAdmin, asyncRoute(async (req, res) => {
  const [monthlyResult, recentResult] = await Promise.all([
    pool.query(
      "WITH month_starts AS (" +
      "SELECT generate_series(DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months', " +
      "DATE_TRUNC('month', CURRENT_DATE), INTERVAL '1 month') AS month_start" +
      "), monthly_sales AS (" +
      "SELECT DATE_TRUNC('month', s.sale_date) AS month_start, SUM(s.quantity * s.unit_price) AS revenue " +
      "FROM sales s JOIN users u ON u.id = s.user_id WHERE u.role = 'user' " +
      "AND s.sale_date >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months' " +
      "GROUP BY DATE_TRUNC('month', s.sale_date)" +
      ") SELECT TO_CHAR(month_starts.month_start, 'YYYY-MM') AS month, " +
      "COALESCE(monthly_sales.revenue, 0)::text AS revenue FROM month_starts " +
      "LEFT JOIN monthly_sales USING (month_start) ORDER BY month_starts.month_start"
    ),
    pool.query(
      "SELECT s.sale_date::text AS date, u.name AS member_name, u.email AS member_email, " +
      "s.product, s.category, s.quantity::text AS quantity, " +
      "(s.quantity * s.unit_price)::text AS revenue, " +
      "(s.quantity * (s.unit_price - s.unit_cost))::text AS gross_profit " +
      "FROM sales s JOIN users u ON u.id = s.user_id " +
      "WHERE u.role = 'user' ORDER BY s.sale_date DESC, s.id DESC LIMIT 50"
    )
  ]);
  res.json({ monthlyRevenue: monthlyResult.rows, recentSales: recentResult.rows });
}));

app.get("/api/admin/users", requireAdmin, asyncRoute(async (req, res) => {
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const result = await pool.query(
    "SELECT u.id, u.name, u.email, u.is_active, u.created_at, COUNT(s.id)::text AS sales_records, " +
    "COALESCE(SUM(s.quantity * s.unit_price), 0)::text AS revenue " +
    "FROM users u LEFT JOIN sales s ON s.user_id = u.id " +
    "WHERE u.role = 'user' AND ($1 = '' OR u.name ILIKE $2 OR u.email ILIKE $2) " +
    "GROUP BY u.id ORDER BY u.created_at DESC, u.id DESC LIMIT 200",
    [search, "%" + search + "%"]
  );
  res.json({ users: result.rows.map((user) => ({
    id: String(user.id),
    name: user.name,
    email: user.email,
    isActive: user.is_active,
    createdAt: user.created_at,
    salesRecords: user.sales_records,
    revenue: user.revenue
  })) });
}));

app.patch("/api/admin/users/:id", requireAdmin, asyncRoute(async (req, res) => {
  const userId = req.params.id;
  if (!isValidUserId(userId)) return res.status(400).json({ error: "User ID must be a positive integer." });
  if (!req.body || typeof req.body.isActive !== "boolean") {
    return res.status(400).json({ error: "Provide isActive as true or false." });
  }
  if (String(req.session.userId) === userId) return res.status(400).json({ error: "You cannot suspend your own admin account." });
  const result = await pool.query(
    "UPDATE users SET is_active = $1 WHERE id = $2 AND role = 'user' RETURNING id",
    [req.body.isActive, userId]
  );
  if (!result.rowCount) return res.status(404).json({ error: "User not found." });
  res.json({ updated: true });
}));

app.delete("/api/admin/users/:id", requireAdmin, asyncRoute(async (req, res) => {
  const userId = req.params.id;
  if (!isValidUserId(userId)) return res.status(400).json({ error: "User ID must be a positive integer." });
  if (String(req.session.userId) === userId) return res.status(400).json({ error: "You cannot delete your own admin account." });
  const result = await pool.query("DELETE FROM users WHERE id = $1 AND role = 'user' RETURNING id", [userId]);
  if (!result.rowCount) return res.status(404).json({ error: "User not found." });
  res.json({ deleted: true });
}));

app.get("/api/sales", requireUser, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT id, TO_CHAR(sale_date, 'YYYY-MM-DD') AS sale_date, product, category, quantity, unit_price, unit_cost " +
    "FROM sales WHERE user_id = $1 ORDER BY sale_date, id LIMIT $2",
    [req.session.userId, MAX_ROWS]
  );
  res.json({
    rows: result.rows.map((row) => ({
      id: String(row.id),
      date: String(row.sale_date),
      product: row.product,
      category: row.category,
      quantity: Number(row.quantity),
      unit_price: Number(row.unit_price),
      unit_cost: Number(row.unit_cost)
    }))
  });
}));

app.put("/api/sales", requireUser, asyncRoute(async (req, res) => {
  const validation = validateSalesRows(req.body && req.body.rows);
  if (validation.errors.length) return res.status(400).json({ error: "Correct all invalid records before importing.", details: validation.errors });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [req.session.userId]);
    await client.query("DELETE FROM sales WHERE user_id = $1", [req.session.userId]);
    const records = validation.rows;
    await client.query(
      "INSERT INTO sales (user_id, sale_date, product, category, quantity, unit_price, unit_cost) " +
      "SELECT $1, sale_date, product, category, quantity, unit_price, unit_cost " +
      "FROM UNNEST($2::date[], $3::varchar[], $4::varchar[], $5::numeric[], $6::numeric[], $7::numeric[]) " +
      "AS rows(sale_date, product, category, quantity, unit_price, unit_cost)",
      [
        req.session.userId,
        records.map((row) => row.date),
        records.map((row) => row.product),
        records.map((row) => row.category),
        records.map((row) => row.quantity),
        records.map((row) => row.unit_price),
        records.map((row) => row.unit_cost)
      ]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  res.json({ imported: validation.rows.length });
}));

app.delete("/api/sales", requireUser, asyncRoute(async (req, res) => {
  const result = await pool.query("DELETE FROM sales WHERE user_id = $1", [req.session.userId]);
  res.json({ deleted: result.rowCount });
}));

app.use("/assets", express.static(path.join(__dirname, "assets")));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/favicon.ico", (req, res) => res.status(204).end());
app.use("/api", (req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.use((req, res) => res.status(404).send("Page not found."));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Request body must contain valid JSON." });
  if (error.type === "entity.too.large") return res.status(413).json({ error: "Request is too large. Import no more than " + MAX_ROWS + " records at a time." });
  console.error("Request failed:", error.message);
  res.status(500).json({ error: "The server could not complete this request. Please try again." });
});

async function start() {
  await ensureDatabaseInitialized();
  const server = app.listen(PORT, () => console.log("DukaInsight listening on port " + PORT));
  const shutdown = () => {
    server.close(() => pool.end().then(() => process.exit(0)).catch((error) => {
      console.error("Database shutdown failed:", error.message);
      process.exit(1);
    }));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (require.main === module) {
  start().catch((error) => {
    console.error("DukaInsight startup failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
