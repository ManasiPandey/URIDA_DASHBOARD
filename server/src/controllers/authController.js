import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { blacklistToken, storeActiveToken, clearActiveTokensForUser, updateActiveTokenStatus } from '../middleware/authMiddleware.js';
dotenv.config();

const cookieName = process.env.AUTH_COOKIE_NAME || 'auth_token';
const cookieMaxAgeMs = Number(process.env.JWT_COOKIE_MAX_AGE_MS || 30 * 60 * 1000);
const jwtExpiresIn = process.env.JWT_EXPIRES_IN || '30m';
const absoluteTimeoutMs = 30 * 60 * 1000;
const lockoutWindowMs = 15 * 60 * 1000;

const usersTableCache = {
  schema: null,
  table: null,
  columns: null,
};

const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;

const resolveColumn = (columnMap, candidates) => {
  for (const candidate of candidates) {
    const match = columnMap.get(candidate.toLowerCase());
    if (match) return match;
  }
  return null;
};

const loadUsersTableInfo = async () => {
  if (usersTableCache.schema && usersTableCache.table && usersTableCache.columns) {
    return usersTableCache;
  }
  const { rows: tableRows } = await pool.query(
    `SELECT table_schema, table_name
     FROM information_schema.tables
     WHERE table_name = 'users' AND table_type = 'BASE TABLE'
     ORDER BY (table_schema = 'public') DESC, table_schema
     LIMIT 1`
  );
  const target = tableRows[0];
  const findBestUserTable = async () => {
    const { rows } = await pool.query(
      `SELECT table_schema, table_name, column_name
       FROM information_schema.columns
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`
    );
    const tableMap = new Map();
    rows.forEach((row) => {
      const key = `${row.table_schema}.${row.table_name}`;
      if (!tableMap.has(key)) {
        tableMap.set(key, {
          schema: row.table_schema,
          table: row.table_name,
          columns: new Map(),
        });
      }
      tableMap.get(key).columns.set(row.column_name.toLowerCase(), row.column_name);
    });
    let best = null;
    let bestScore = -1;
    for (const entry of tableMap.values()) {
      const map = entry.columns;
      const usernameCol = resolveColumn(map, ['username', 'user_name', 'login', 'email']);
      const passwordCol = resolveColumn(map, ['password_hash', 'password', 'pass_hash', 'passwd', 'pwd']);
      if (!usernameCol || !passwordCol) continue;
      const roleCol = resolveColumn(map, ['role', 'user_role', 'userrole', 'user_type', 'usertype']);
      const cityCol = resolveColumn(map, ['city', 'city_name', 'city_code', 'citycode', 'ulb', 'ulb_code']);
      const score = 2 + 2 + (roleCol ? 1 : 0) + (cityCol ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { ...entry, usernameCol, passwordCol, roleCol, cityCol };
      }
    }
    return best;
  };
  const resolveTarget = async () => {
    if (target) {
      return { schema: target.table_schema, table: target.table_name };
    }
    return null;
  };
  const selectedTarget = await resolveTarget();
  let map;
  let usernameCol;
  let passwordCol;
  let roleCol;
  let cityCol;
  let idCol;
  let failedAttemptsCol;
  let lockUntilCol;
  if (selectedTarget) {
    const { rows: colRows } = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
      [selectedTarget.schema, selectedTarget.table]
    );
    map = new Map(colRows.map((r) => [r.column_name.toLowerCase(), r.column_name]));
    usernameCol = resolveColumn(map, ['username', 'user_name', 'login', 'email']);
    passwordCol = resolveColumn(map, ['password_hash', 'password', 'pass_hash', 'passwd', 'pwd']);
    roleCol = resolveColumn(map, ['role', 'user_role', 'userrole', 'user_type', 'usertype']);
    cityCol = resolveColumn(map, ['city', 'city_name', 'city_code', 'citycode', 'ulb', 'ulb_code']);
    idCol = resolveColumn(map, ['user_id', 'id']);
    failedAttemptsCol = resolveColumn(map, ['failed_attempts', 'failed_attempt', 'login_attempts']);
    lockUntilCol = resolveColumn(map, ['lock_until', 'locked_until']);
  } else {
    const best = await findBestUserTable();
    if (!best) {
      throw new Error('users table not found');
    }
    map = best.columns;
    usernameCol = best.usernameCol;
    passwordCol = best.passwordCol;
    roleCol = best.roleCol;
    cityCol = best.cityCol;
    idCol = resolveColumn(map, ['user_id', 'id']);
    failedAttemptsCol = resolveColumn(map, ['failed_attempts', 'failed_attempt', 'login_attempts']);
    lockUntilCol = resolveColumn(map, ['lock_until', 'locked_until']);
    usersTableCache.schema = best.schema;
    usersTableCache.table = best.table;
  }
  if (!usernameCol || !passwordCol) {
    const missing = [];
    if (!usernameCol) missing.push('username');
    if (!passwordCol) missing.push('password');
    throw new Error(`users table missing required columns: ${missing.join(', ')}`);
  }
  if (!usersTableCache.schema || !usersTableCache.table) {
    usersTableCache.schema = selectedTarget.schema;
    usersTableCache.table = selectedTarget.table;
  }
  usersTableCache.columns = {
    idCol,
    usernameCol,
    passwordCol,
    roleCol,
    cityCol,
    failedAttemptsCol,
    lockUntilCol,
  };
  return usersTableCache;
};

const logEvent = (type, username, extra = {}) => {
  try {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      type,
      username,
      ...extra,
    }) + '\n';
    const logFile = path.join(process.cwd(), 'server', 'logs', 'audit.log');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, line);
  } catch {}
};

export const login = async (req, res) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({ success: false, message: 'JWT secret not configured' });
  }
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ success: false, message: 'Username and password required' });
  }
  try {
    const info = await loadUsersTableInfo();
    const { schema, table, columns } = info;
    const tableRef = `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
    const userIdExpr = columns.idCol
      ? `${quoteIdentifier(columns.idCol)} AS user_id`
      : `${quoteIdentifier(columns.usernameCol)} AS user_id`;
    const roleExpr = columns.roleCol
      ? `${quoteIdentifier(columns.roleCol)} AS role`
      : `NULL AS role`;
    const cityExpr = columns.cityCol
      ? `${quoteIdentifier(columns.cityCol)} AS city`
      : `NULL AS city`;
    const failedAttemptsExpr = columns.failedAttemptsCol
      ? `${quoteIdentifier(columns.failedAttemptsCol)} AS failed_attempts`
      : `NULL AS failed_attempts`;
    const lockUntilExpr = columns.lockUntilCol
      ? `${quoteIdentifier(columns.lockUntilCol)} AS lock_until`
      : `NULL AS lock_until`;
    const sql = `
      SELECT
        ${userIdExpr},
        ${quoteIdentifier(columns.usernameCol)} AS username,
        ${quoteIdentifier(columns.passwordCol)} AS password_hash,
        ${roleExpr},
        ${cityExpr},
        ${failedAttemptsExpr},
        ${lockUntilExpr}
      FROM ${tableRef}
      WHERE ${quoteIdentifier(columns.usernameCol)} = $1
      LIMIT 1
    `;
    const { rows } = await pool.query(sql, [username]);
    const user = rows[0];
    if (!user || !user.password_hash) {
      logEvent('login_failed', username, { ip: req.ip });
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    const supportsLockout = Boolean(columns.failedAttemptsCol && columns.lockUntilCol);
    const lockUntil = user.lock_until ? new Date(user.lock_until) : null;
    if (supportsLockout && lockUntil && lockUntil.getTime() > Date.now()) {
      logEvent('login_failed', username, { ip: req.ip });
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    const storedHash = String(user.password_hash || '');
    const looksBcrypt = storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$');
    let match = false;
    if (looksBcrypt) {
      match = await bcrypt.compare(password, storedHash);
    } else {
      match = password === storedHash;
      if (match) {
        const nextHash = await bcrypt.hash(password, 10);
        const updateSql = `
          UPDATE ${tableRef}
          SET ${quoteIdentifier(columns.passwordCol)} = $1
          WHERE ${quoteIdentifier(columns.usernameCol)} = $2
        `;
        await pool.query(updateSql, [nextHash, user.username]);
      }
    }
    if (!match) {
      if (supportsLockout) {
        const currentFailed = Number(user.failed_attempts || 0);
        const nextFailed = currentFailed + 1;
        const lockUntilNext = nextFailed >= 5 ? new Date(Date.now() + lockoutWindowMs) : null;
        const updateSql = `
          UPDATE ${tableRef}
          SET ${quoteIdentifier(columns.failedAttemptsCol)} = $1,
              ${quoteIdentifier(columns.lockUntilCol)} = $2
          WHERE ${quoteIdentifier(columns.usernameCol)} = $3
        `;
        await pool.query(updateSql, [nextFailed, lockUntilNext, user.username]);
      }
      logEvent('login_failed', username, { ip: req.ip });
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    if (supportsLockout) {
      const resetSql = `
        UPDATE ${tableRef}
        SET ${quoteIdentifier(columns.failedAttemptsCol)} = $1,
            ${quoteIdentifier(columns.lockUntilCol)} = $2
        WHERE ${quoteIdentifier(columns.usernameCol)} = $3
      `;
      await pool.query(resetSql, [0, null, user.username]);
    }
    const userIdForToken = user.user_id ?? user.username;
    const payload = {
      user_id: userIdForToken,
      username: user.username,
      role: user.role || 'user',
      city: user.city || null,
    };
    try {
      await clearActiveTokensForUser(userIdForToken);
    } catch (err) {
      console.error('active_tokens user purge failed:', err?.message || err);
    }
    const token = jwt.sign(payload, secret, { expiresIn: jwtExpiresIn });
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + absoluteTimeoutMs);
    try {
      await storeActiveToken({ token, userId: userIdForToken, issuedAt, expiresAt });
    } catch (err) {
      console.error('active_tokens store failed:', err?.message || err);
    }
    const host = String(req.hostname || req.headers.host || '').toLowerCase();
    const isLocalhost = host.includes('localhost') || host.startsWith('127.0.0.1');
    const isSecureCookie =
      !isLocalhost &&
      (req.secure ||
        String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true' ||
        process.env.NODE_ENV === 'production');
    res.cookie(cookieName, token, {
      httpOnly: true,
      secure: isSecureCookie,
      sameSite: 'lax',
      maxAge: cookieMaxAgeMs,
      path: '/',
    });
    logEvent('login', user.username, { ip: req.ip });
    return res.json({ success: true, user: payload });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Login failed';
    logEvent('login_failed', username, { ip: req.ip, error: message });
    console.error('Login failed:', message);
    const payload = { success: false, message };
    return res.status(500).json(payload);
  }
};

export const logout = (req, res) => {
  const username = req.user?.username || 'unknown';
  const exp = req.user?.exp;
  blacklistToken(req.token, exp);
  updateActiveTokenStatus(req.token, 'logged_out').catch(() => {});
  const host = String(req.hostname || req.headers.host || '').toLowerCase();
  const isLocalhost = host.includes('localhost') || host.startsWith('127.0.0.1');
  const isSecureCookie =
    !isLocalhost &&
    (req.secure ||
      String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true' ||
      process.env.NODE_ENV === 'production');
  res.clearCookie(cookieName, {
    httpOnly: true,
    secure: isSecureCookie,
    sameSite: 'lax',
    path: '/',
  });
  logEvent('logout', username, { ip: req.ip });
  res.json({ success: true });
};

export const profile = (req, res) => {
  if (!req.user) {
    return res.json({ success: false });
  }
  return res.json({ success: true, user: req.user });
};
