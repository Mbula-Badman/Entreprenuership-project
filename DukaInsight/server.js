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

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const DATABASE_URL = process.env.DATABASE_URL || "";
const isProduction = process.env.NODE_ENV === "production";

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
if (isProduction) app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "2mb", strict: true }));
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && origin !== req.protocol + "://" + req.get("host")) {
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

function requireUser(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Sign in to continue." });
  next();
}

function publicUser(user) {
  return { id: String(user.id), name: user.name, email: user.email };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function startUserSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = String(userId);
      req.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

async function initializeDatabase() {
  const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  await pool.query(schema);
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
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!name || name.length > 100) return res.status(400).json({ error: "Enter your name (up to 100 characters)." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || Buffer.byteLength(password, "utf8") > 72) return res.status(400).json({ error: "Use a password of at least 10 characters and no more than 72 bytes." });
  const passwordHash = await bcrypt.hash(password, 12);
  let result;
  try {
    result = await pool.query(
      "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email",
      [name, email, passwordHash]
    );
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "An account with that email already exists. Sign in instead." });
    throw error;
  }
  await startUserSession(req, result.rows[0].id);
  res.status(201).json({ user: publicUser(result.rows[0]) });
}));

app.post("/api/auth/login", authLimiter, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const result = await pool.query("SELECT id, name, email, password_hash FROM users WHERE email = $1", [email]);
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  await startUserSession(req, user.id);
  res.json({ user: publicUser(user) });
}));

app.post("/api/auth/logout", requireUser, asyncRoute(async (req, res) => {
  await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
  res.clearCookie("dukainsight.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
  res.status(204).end();
}));

app.get("/api/me", requireUser, asyncRoute(async (req, res) => {
  const result = await pool.query("SELECT id, name, email FROM users WHERE id = $1", [req.session.userId]);
  if (!result.rows[0]) return res.status(401).json({ error: "Account no longer exists. Sign in again." });
  res.json({ user: publicUser(result.rows[0]) });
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
