require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const pool = require('./db-connection.js');
const bcrypt = require('bcrypt');
const { authLimit, signSession, signReset, verifyToken, checkJwt, validEmail, passwordError } = require('./auth.js');
const sgMail = require('@sendgrid/mail');
const { v4: uuidv4 } = require('uuid');

sgMail.setApiKey(process.env.SENDGRID_API_KEY);
const PORT = process.env.PORT || 3001;


const app = express();
const production = process.env.NODE_ENV === 'production';
app.disable('x-powered-by');
// Heroku's router appends the client IP to X-Forwarded-For.
if (production) app.set('trust proxy', 1);

app.use((req, res, next) => {
  if (production) {
    if (req.get('X-Forwarded-Proto') !== 'https') {
      if (['GET', 'HEAD'].includes(req.method) && req.originalUrl.startsWith('/')) {
        return res.redirect(301, 'https://www.aqimebaby.com' + req.originalUrl);
      }
      return res.status(403).json({error: 'HTTPS required'});
    }
    res.set('Strict-Transport-Security', 'max-age=31536000');
  }
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    'Referrer-Policy': 'strict-origin',
  });
  next();
});
app.use('/api', (req, res, next) => {
  res.set({'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'});
  next();
});
app.use(cors({origin: production
  ? ['https://aqimebaby.com', 'https://www.aqimebaby.com']
  : ['http://localhost:3000', 'http://127.0.0.1:3000'],
}));
app.use(express.json({limit: '16kb'}));
app.use((error, req, res, next) => {
  // Avoid logging parser errors that include part of a submitted password.
  if (error.status === 413) return res.status(413).json({error: 'Request too large.'});
  return res.status(400).json({error: 'Invalid request body.'});
});
app.use(express.static(path.join(__dirname, '../frontend/build')));

const resetAccepted = 'If that account exists, a password reset email will be sent.';

// Count each address the same way, including ones that have no account.
const limitResetEmail = authLimit(3, {
  keyGenerator: req => req.body.email.toLowerCase(),
  skip: req => !validEmail(req.body?.email),
});

app.post('/api/requestPasswordReset', authLimit(10), limitResetEmail, async (req, res) => {
  const email = req.body?.email;
  if (!validEmail(email)) return res.send(resetAccepted);

  try {
    const nonce = uuidv4();
    const { rows } = await pool.query(
      'UPDATE account SET pw_reset_token = $1 WHERE email = $2 RETURNING email', [nonce, email]);
    // The public response never waits on SendGrid or reveals account status.
    res.send(resetAccepted);
    if (!rows.length) return;

    const link = 'https://www.aqimebaby.com/#pwResetToken=' + signReset(nonce);
    await sgMail.send({
      to: rows[0].email,
      from: 'aqimebaby@aqimebaby.com',
      subject: 'Reset your AQI Me Baby password',
      trackingSettings: { clickTracking: { enable: false, enableText: false } },
      text: `Visit ${link} to reset your password. The link expires in 30 minutes.\n\nLove,\nAQI Me Baby\n\nP.S. If you didn't request a password reset, you can ignore this email.`,
      html: `<p>Click <a href="${link}">here</a> to reset your password. The link expires in 30 minutes.</p><p>Love,<br>AQI Me Baby</p>
        <img src="https://i.imgur.com/Inz6kz1.png" style="max-width:70px;" alt="happy cloud" />
        <br><br><p>P.S. If you didn't request a password reset, you can ignore this email.</p>`
    });
  } catch {
    // Provider errors may contain the message, recipient and link.
    console.error('Password reset request failed');
    if (!res.headersSent) res.status(500).json({error: 'Unable to request a password reset.'});
  }
});

app.post('/api/resetPassword', authLimit(10), async (req, res) => {
  const reset = verifyToken(req.body?.pwResetToken, 'password-reset');
  const invalid = {error: 'Invalid or expired link. Request a new password reset.'};
  if (!reset?.nonce) return res.status(400).json(invalid);
  const error = passwordError(req.body.newPw);
  if (error) return res.status(400).json({error});

  try {
    const pw = await bcrypt.hash(req.body.newPw, 10);
    // Match and consume the nonce in one write, including concurrent requests.
    const result = await pool.query(
      'UPDATE account SET pw = $1, pw_reset_token = NULL WHERE pw_reset_token = $2',
      [pw, reset.nonce]);
    if (!result.rowCount) return res.status(400).json(invalid);
    res.json({message: 'Password updated successfully.'});
  } catch {
    console.error('Password reset failed');
    res.status(500).json({error: 'An error occurred while resetting the password.'});
  }
});

/**
 * Route to confirm email.
 * Check supplied token against database. If it matches, mark the email confirmed.
 * Send back error or success message accordingly.
 */
app.get('/api/confirmEmail', async (req, res) => {
  try {
    const query = await pool.query('SELECT * FROM account WHERE email_verification_token = $1', [req.query.token]);
    if (!query.rows.length) {
      res.send('<h2 style="margin:20px;">Invalid verification token</h2>');
    } else {
      await pool.query('UPDATE account SET confirmed_email = true WHERE email_verification_token = $1', [req.query.token]);
      res.send('<h2 style="margin:20px;">Email confirmed!</h2>');
    }
  } catch (err) {
    res.status(400).send('Unable to confirm email.');
  }
});

/**
 * Sometimes the frontend just needs to know if a JWT is valid.
 */
app.get('/api/jwt', checkJwt, (req, res) => {
  // If we get to this point, the checkJwt middleware got to next() so the JWT was valid
  res.status(200).send();
});

/**
 * Retrieve user's alerts.
 */
app.get('/api/alerts', checkJwt, async (req, res) => {
  try {
    const alertQuery = await pool.query('SELECT * FROM alert WHERE account_id = $1', [req.jwtPayload.id]);
    res.json(alertQuery.rows);
  } catch (err) {
    console.error('Unable to retrieve alerts');
    res.status(500).json({error: 'an error occurred'});
  }
});

/**
 * Create a new alert.
 */
app.post('/api/alerts', checkJwt, authLimit(30), async (req, res) => {
  try {
    const {location, lat, long, aqi} = req.body || {};
    if (typeof location !== 'string' || !location.trim() || location.length > 255 ||
        /[\x00-\x1f\x7f]/.test(location) || !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        !Number.isFinite(long) || Math.abs(long) > 180) {
      return res.status(400).json({error: 'Select a valid location.'});
    }
    if (!['string', 'number'].includes(typeof aqi) || !Number.isInteger(Number(aqi)) ||
        Number(aqi) < 1 || Number(aqi) > 500) {
      return res.status(400).json({error: 'AQI must be a whole number from 1 to 500.'});
    }

    // don't allow creation of duplicate alerts
    const matchingAlertsQuery = await pool.query('SELECT * FROM alert WHERE account_id = $1 and location_name = $2 and alert_level = $3', [req.jwtPayload.id, location, Number(aqi)]);
    if (matchingAlertsQuery.rows.length > 0) {
      return res.status(400).json({error: 'An alert is already set for this location and AQI'});
    }

    await pool.query('INSERT INTO alert (account_id, alert_level, location_name, latitude, longitude) VALUES ($1, $2, $3, $4, $5)', [req.jwtPayload.id, Number(aqi), location, lat, long]);
    return res.json({message: 'alert successfully created'});

  } catch (err) {
    console.error('Unable to create alert');
    res.status(500).json({error: 'an error occurred while creating new alert'});
  }
});

/**
 * Delete alert.
 */
app.delete('/api/alerts/:id', checkJwt, async (req, res) => {
  try {
    await pool.query('DELETE FROM alert WHERE account_id = $1 and id = $2', [req.jwtPayload.id, req.params.id]);
    return res.json({message: 'alert successfully deleted'});
  } catch (err) {
    console.error('Unable to delete alert');
    res.status(500).json({error: 'an error occurred while deleting alert'});
  }
});

/**
 * Retrieve user's email address.
 */
app.get('/api/email', checkJwt, async (req, res) => {
  try {
    const emailQuery = await pool.query('SELECT * FROM account WHERE id = $1', [req.jwtPayload.id]);
    res.json({email: emailQuery.rows[0].email, confirmed_email: emailQuery.rows[0].confirmed_email});
  } catch (err) {
    console.error('Unable to retrieve account email');
    res.status(500).json({error: 'an error occurred'});
  }
});

// Do the same password comparison for missing accounts.
const dummyHash = bcrypt.hashSync(uuidv4(), 10);
app.post('/api/login', authLimit(10, {skipSuccessfulRequests: true}), async (req, res) => {
  const { email, pw } = req.body || {};
  const invalid = {error: 'Invalid email or password'};
  if (typeof email !== 'string' || typeof pw !== 'string') return res.status(401).json(invalid);
  try {
    const { rows } = await pool.query('SELECT id, pw FROM account WHERE email = $1', [email]);
    const matches = await bcrypt.compare(pw, rows[0]?.pw || dummyHash);
    if (!matches || !rows.length) return res.status(401).json(invalid);
    return res.json({token: signSession(rows[0])});
  } catch {
    console.error('Login failed');
    res.status(500).json({error: 'An error occurred while signing in.'});
  }
});

/**
 * Create a new account.
 * Check email and password are valid. Then salt and hash password, and enter new account into 
 * database. Also set JWT and send email verfication request email.
 */
app.post('/api/account', authLimit(5), async (req, res) => {
  try {
    if (!validEmail(req.body?.email)) {
      return res.status(400).json({error: 'Enter a valid email address.'});
    }
    const error = passwordError(req.body.pw);
    if (error) return res.status(400).json({error});
    const matchingEmailQuery = await pool.query('SELECT id FROM account WHERE email = $1', [req.body.email]);
    if (matchingEmailQuery.rows.length > 0) {
      return res.status(400).json({error: 'This email already has an account. Log in to continue.'});
    }
    const salt = await bcrypt.genSalt(10);
    const saltedHashedPw = await bcrypt.hash(req.body.pw, salt);
    const newRowQuery = await pool.query('INSERT INTO account (email, pw) VALUES ($1, $2) RETURNING *', [req.body.email, saltedHashedPw]);

    // send email verification request
    try {
      await sgMail.send({
        'to': newRowQuery.rows[0].email,
        'from': 'aqimebaby@aqimebaby.com',
        'subject': `Verify your AQI Me Baby email address`,
        'text': `Visit here to verify your email:\nhttps://www.aqimebaby.com/api/confirmEmail?token=${newRowQuery.rows[0].email_verification_token}\n\nLove,\nAQI Me Baby\n\nP.S. If you didn't just create an AQI Me Baby account, you can ignore this email.`,
        'html': `<p>Click <a href="https://www.aqimebaby.com/api/confirmEmail?token=${newRowQuery.rows[0].email_verification_token}">here</a> to verify your email.</p><p>Love,<br>AQI Me Baby</p>
        <img src="https://i.imgur.com/Inz6kz1.png" style="max-width:70px;" alt="happy cloud" />
        <br><br><p>P.S. If you didn't just create an <strong>AQI Me Baby</strong> account, you can ignore this email.</p>
        `
      });
    } catch (err) {
      console.error('Error sending verification email');
    }

    // want users to be signed in after they create account, so create and send back JWT
    return res.json({token: signSession(newRowQuery.rows[0])});
  } catch (err) {
    console.error('Account creation failed');
    res.status(500).json({error: 'an error occurred'});
  }
});

/**
 * Delete user account.
 */
app.delete('/api/account', checkJwt, async (req, res) => {
  try {
    await pool.query('DELETE FROM account WHERE id = $1', [req.jwtPayload.id]);
    return res.json({message: 'account successfully deleted'});
  } catch (err) {
    console.error('Unable to delete account');
    res.status(500).json({error: 'an error occurred while deleting account'});
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server has started on port ${PORT}`);
  });
}
module.exports = app;
