const { randomUUID } = require('node:crypto');
const sgMail = require('@sendgrid/mail');
const pool = require('./db-connection');
const { record } = require('./activity');
const { signConfirmation, verifyToken, authLimit, checkJwt } = require('./auth');

async function sendConfirmation(account) {
  const link = 'https://www.aqimebaby.com/#confirmEmail=' + signConfirmation(account);
  try {
    await sgMail.send({
      to: account.email,
      from: 'aqimebaby@aqimebaby.com',
      subject: 'Verify your AQI Me Baby email address',
      trackingSettings: { clickTracking: { enable: false, enableText: false } },
      text: `Open ${link} and select Confirm email within 24 hours. If you didn't create an account, ignore this email.`,
      html: `<p><a href="${link}">Review your email confirmation</a> and select Confirm email within 24 hours.</p>
        <p>If you didn't create an account, ignore this email.</p>`,
    });
    record('confirmation_sent');
    return true;
  } catch {
    record('mail_failed');
    return false;
  }
}

function confirmationRoutes(app) {
  // Old query links and link scanners must never change account state.
  app.get('/api/confirmEmail', (_req, res) => res.redirect(303, '/#confirmEmail=expired'));

  app.post('/api/confirmEmail', authLimit(20), async (req, res) => {
    const proof = verifyToken(req.body?.token, 'email-verification');
    const invalid = {error: 'Invalid or expired link. Sign in and request a new email.'};
    if (!proof?.id || !proof.nonce) return res.status(400).json(invalid);
    try {
      // Rotate the nonce rather than assuming the existing column is nullable.
      const result = await pool.query(
        `UPDATE account SET confirmed_email = TRUE, email_verification_token = $3
         WHERE id = $1 AND email_verification_token = $2 AND confirmed_email IS NOT TRUE`,
        [proof.id, proof.nonce, randomUUID()]);
      if (!result.rowCount) return res.status(400).json(invalid);
      record('confirmation_done');
      res.json({message: 'Email confirmed!'});
    } catch {
      res.status(500).json({error: 'Unable to confirm email.'});
    }
  });

  const byAccount = authLimit(3, {keyGenerator: req => String(req.jwtPayload.id)});
  app.post('/api/resendConfirmation', checkJwt, authLimit(10), byAccount, async (req, res) => {
    try {
      const {rows} = await pool.query(
        `UPDATE account SET email_verification_token = $2
         WHERE id = $1 AND confirmed_email IS NOT TRUE RETURNING id, email, email_verification_token`,
        [req.jwtPayload.id, randomUUID()]);
      if (!rows.length) return res.status(409).json({error: 'Email already confirmed.'});
      if (!await sendConfirmation(rows[0])) return res.status(503).json({error: 'Try again later.'});
      res.json({message: 'Check your inbox for a new confirmation link.'});
    } catch {
      res.status(500).json({error: 'Unable to request confirmation.'});
    }
  });
}

module.exports = { confirmationRoutes, sendConfirmation };
