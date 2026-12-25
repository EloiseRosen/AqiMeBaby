const { test, before, after, beforeEach } = require('node:test');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'test-only-signing-secret';
process.env.SENDGRID_API_KEY = 'SG.test.only';
const pool = require('../db-connection');
const mail = require('@sendgrid/mail');
const app = require('../index');
const { signSession, signReset, verifyToken, passwordError } = require('../auth');

const original = { id: 7, email: 'reader@example.org', pw: bcrypt.hashSync('older password', 10) };
let server, origin, account, sent, ip = 0;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});

after(() => server.close());

beforeEach(t => {
  ip++;
  account = { ...original, email: `reader${ip}@example.org` };
  sent = [];
  t.mock.method(mail, 'send', async message => { sent.push(message); });
  t.mock.method(pool, 'query', async (sql, values) => {
    if (sql.startsWith('SELECT id, pw FROM account')) {
      return { rows: values[0] === account.email ? [account] : [] };
    }
    if (sql.startsWith('SELECT pw FROM account')) {
      return { rows: values[0] === account.id ? [account] : [] };
    }
    if (sql.startsWith('UPDATE account SET pw_reset_token')) {
      if (values[1] !== account.email) return { rows: [] };
      account.nonce = values[0];
      return { rows: [{ email: account.email }] };
    }
    if (sql === 'UPDATE account SET pw = $1, pw_reset_token = NULL WHERE pw_reset_token = $2') {
      if (!account.nonce || values[1] !== account.nonce) return { rowCount: 0 };
      account.pw = values[0];
      account.nonce = null;
      return { rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM account')) return { rows: [] };
    if (sql.startsWith('INSERT INTO account')) {
      account = { id: 8, email: values[0], pw: values[1], email_verification_token: 'test-only' };
      return { rows: [account] };
    }
    throw new Error('Unexpected database query');
  });
});

function request(path, body, token = '') {
  return fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-For': '192.0.2.' + ip,
      Authorization: token,
      Origin: 'https://other.example',
    },
    body: JSON.stringify(body),
  });
}

test('only new passwords must meet the length requirements', async () => {
  assert(passwordError('short'));
  assert(passwordError('🎵'.repeat(19)));
  assert.equal(passwordError('x'.repeat(72)), undefined);
  const login = await request('login', {email: account.email, pw: 'older password'});
  const {token} = await login.json();
  const response = await request('jwt', undefined, token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal((await request('alerts', { location: 'A', aqi: 5, lat: 91, long: 0 }, token)).status, 400);
});

test('login and password reset give consistent responses for missing accounts', async () => {
  for (const path of ['login', 'requestPasswordReset']) {
    const known = await request(path, {email: account.email, pw: 'wrong'});
    const unknown = await request(path, {email: 'unknown@example.org', pw: 'wrong'});
    assert.equal(known.status, unknown.status);
    assert.equal(await known.text(), await unknown.text());
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, account.email);
});

test('reset links and sessions have separate purposes and expiration times', t => {
  const session = signSession(account);
  const reset = signReset('test nonce');
  assert.equal(verifyToken(session, 'password-reset'), null);
  assert.equal(verifyToken(reset, 'session'), null);
  const now = Date.now();
  let time = now + 30 * 60 * 1000;
  t.mock.method(Date, 'now', () => time);
  assert.equal(verifyToken(reset, 'password-reset'), null);
  assert.equal(verifyToken(session, 'session').id, account.id);
  time = now + 7 * 24 * 60 * 60 * 1000;
  assert.equal(verifyToken(session, 'session'), null);
});

test('only the newest reset link works once and existing sessions end', async () => {
  const session = signSession(account);
  const resetLink = async () => {
    await request('requestPasswordReset', {email: account.email});
    const message = sent.at(-1);
    assert.equal(message.trackingSettings.clickTracking.enable, false);
    const url = new URL(message.html.match(/href="([^"]+)"/)[1]);
    assert.equal(url.search, '');
    return new URLSearchParams(url.hash.slice(1)).get('pwResetToken');
  };
  const first = await resetLink();
  const second = await resetLink();
  const reset = pwResetToken => request('resetPassword', {pwResetToken, newPw: 'new test password'});
  assert.equal((await reset(first)).status, 400);
  const responses = await Promise.all([reset(second), reset(second)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 400]);
  assert.equal(account.nonce, null);
  assert(await bcrypt.compare('new test password', account.pw));
  assert.equal((await request('jwt', undefined, session)).status, 401);
  assert.equal((await request('jwt', undefined, signSession(account))).status, 200);
});

test('recovery requests have an address limit even across clients', async () => {
  const body = {email: 'another@example.org'};
  for (let i = 0; i < 3; i++) {
    ip++;
    assert.equal((await request('requestPasswordReset', body)).status, 200);
  }
  ip++;
  const response = await request('requestPasswordReset', body);
  assert.equal(response.status, 429);
  assert(response.headers.has('retry-after'));
});

test('production uses the canonical HTTPS origin for redirects and rejects HTTP login', async () => {
  const response = await fetch(origin + '/', {redirect: 'manual'});
  assert.equal(response.headers.get('location'), 'https://www.aqimebaby.com/');
  assert.equal((await fetch(origin + '/api/login', {method: 'POST'})).status, 403);
});

test('account creation validates inputs and issues a usable session', async () => {
  const email = 'new@example.org';
  const pw = 'example test passphrase';
  assert.equal((await request('account', {email, pw: 'short'})).status, 400);
  assert.equal((await request('account', {email: [email], pw})).status, 400);
  assert.equal(sent.length, 0);
  const created = await request('account', {email, pw});
  const {token} = await created.json();
  assert.equal(sent[0].to, email);
  assert(await bcrypt.compare(pw, account.pw));
  assert.equal((await request('jwt', undefined, token)).status, 200);
});

test('malformed and oversized input does not enter the login handler', async () => {
  for (const [body, expected] of [['{', 400], [JSON.stringify({pw: 'x'.repeat(17000)}), 413]]) {
    const response = await fetch(origin + '/api/login', {
      method: 'POST', body,
      headers: {'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https'},
    });
    assert.equal(response.status, expected);
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal(pool.query.mock.callCount(), 0);
});
