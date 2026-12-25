const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sendEmails, LOOKUP_LIMIT, MAIL_LIMIT} = require('../../jobs/sendEmails');

const row = {latitude: '5', longitude: '5', location_name: 'Test', email: 'test@example.org', alert_level: 50};
const response = aqi => ({ok: true, json: async () => ({status: 'ok', data: {aqi}})});
const sleep = async () => {};

test('bad rows, timeouts and mail failures cannot skip later recipients', async () => {
  const rows = [{...row, latitude: null}, row, row, {...row, id: 4, alert_active_last_check: true}];
  const changes = [];
  const pool = { query: async (sql, args) => sql.startsWith('SELECT') ? {rows} : changes.push(args) };
  let requests = 0;
  const fetch = async (_, opts) => {
    assert(opts.signal instanceof AbortSignal);
    if (++requests === 1) throw new Error('timeout');
    return response(requests === 2 ? 100 : 1);
  };
  let attempts = 0;
  const mail = {send: async () => { if (++attempts === 1) throw new Error('transient'); }};
  const stats = await sendEmails({pool, fetch, mail, sleep});
  assert.deepEqual(stats, {lookups: 3, sent: 1, failed: 2, invalid: 1, deferred: 0, capped: false});
  assert.deepEqual(changes, [[false, 4]]);
  assert(!JSON.stringify(stats).includes(row.email));
});

test('job caps lookups and mail attempts and keeps deferred threshold state', async () => {
  let updates = 0;
  const pool = {query: async sql => sql.startsWith('SELECT')
    ? {rows: Array(LOOKUP_LIMIT + 1).fill(row)} : updates++};
  const stats = await sendEmails({pool, fetch: async () => response(120), mail: {send: async () => {}}, sleep});
  assert.equal(stats.lookups, LOOKUP_LIMIT);
  assert.equal(stats.sent, MAIL_LIMIT);
  assert.equal(updates, MAIL_LIMIT);
  assert.equal(stats.deferred, LOOKUP_LIMIT - MAIL_LIMIT);
  assert(stats.capped);
});

test('completion heartbeat is separate from high-volume and failed job warnings', async t => {
  const {reportJob} = require('../../jobs/sendEmails');
  const calls = [];
  const send = async (target, body) => calls.push([target, JSON.parse(body)]);
  const env = {ACTIVITY_WEBHOOK_URL: 'warnings', AQI_JOB_HEARTBEAT_URL: 'heartbeat'};
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, () => {});
  await reportJob({sent: 1}, env, send);
  await reportJob({sent: 100}, env, send);
  await reportJob(null, env, send);
  assert.deepEqual(calls.map(([key, msg]) => [key, msg.event]), [
    ['heartbeat', 'aqi_job_complete'], ['heartbeat', 'aqi_job_complete'],
    ['warnings', 'activity_warning'], ['warnings', 'aqi_job_failed'],
  ]);
  assert.deepEqual(calls[0][1], {event: 'aqi_job_complete'});
});
