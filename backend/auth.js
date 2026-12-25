const { createHmac } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const pool = require('./db-connection.js');

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required');

function authLimit(limit, options = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in 15 minutes.' },
    ...options,
  });
}

// A password change rotates the bcrypt hash. Bind sessions to that version
// without exposing the stored hash in the readable JWT or adding a column.
function passwordVersion(hash) {
  return createHmac('sha256', process.env.JWT_SECRET)
    .update('password-version:').update(hash).digest('base64url');
}

function signSession(account) {
  return jwt.sign({ id: account.id, version: passwordVersion(account.pw) },
    process.env.JWT_SECRET, { audience: 'session', expiresIn: '7d' });
}

// Only the nonce is stored in the existing UUID column. A new request
// replaces it. The signed link also has a separate purpose and time limit.
function signReset(nonce) {
  return jwt.sign({ nonce }, process.env.JWT_SECRET,
    { audience: 'password-reset', expiresIn: '30m' });
}

function signConfirmation(account) {
  return jwt.sign({ id: account.id, nonce: account.email_verification_token },
    process.env.JWT_SECRET, { audience: 'email-verification', expiresIn: '24h' });
}

const secure = process.env.NODE_ENV === 'production';
const cookieName = secure ? '__Host-aqi' : 'aqi';
const cookieOptions = { secure, httpOnly: true, sameSite: 'lax', path: '/' };

function startSession(res, account) {
  res.cookie(cookieName, signSession(account), { ...cookieOptions, maxAge: 7 * 86400000 });
  return res.json({ok: true});
}

function endSession(res) {
  res.clearCookie(cookieName, cookieOptions);
}

function verifyToken(token, audience) {
  if (typeof token !== 'string') return null;
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], audience });
  } catch {
    return null;
  }
}

async function checkJwt(req, res, next) {
  const prefix = cookieName + '=';
  const cookie = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(prefix));
  const session = verifyToken(cookie?.slice(prefix.length), 'session');
  const invalid = { error: 'Please sign in again.' };
  if (!session?.id) return res.status(401).json(invalid);
  try {
    const { rows } = await pool.query('SELECT pw FROM account WHERE id = $1', [session.id]);
    if (!rows.length || passwordVersion(rows[0].pw) !== session.version) {
      return res.status(401).json(invalid);
    }
  } catch {
    return res.status(500).json({ error: 'Unable to verify session.' });
  }
  req.jwtPayload = session;
  next();
}

function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 &&
    /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email);
}

// Apply to newly set passwords only. bcrypt ignores bytes past 72.
function passwordError(password) {
  if (typeof password !== 'string' || Array.from(password).length < 15) {
    return 'Use at least 15 characters for your new password.';
  }
  if (Buffer.byteLength(password) > 72) return 'Your new password must fit in 72 UTF-8 bytes.';
}

module.exports = { startSession, endSession, signConfirmation, authLimit, signSession, signReset, verifyToken, checkJwt, validEmail, passwordError };
