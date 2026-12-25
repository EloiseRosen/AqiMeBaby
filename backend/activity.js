const { deliverWarning } = require('./notify');

// Fixed labels only. Never pass a URL, account ID, token or provider response.
const thresholds = {
  login_ok: 40, login_rejected: 20, unauthorized: 40, invalid: 50, rate_limited: 5,
  unknown_api: 40, server_error: 3, account_created: 20, account_deleted: 5,
  confirmation_sent: 20, confirmation_done: 20, mail_failed: 1, reset_sent: 10,
  reset_done: 10, alert_created: 30, alert_deleted: 30, alert_limit: 5,
}

function monitor(write = (message) => console.log(message), endpoint) {
  const counts = new Map()
  let windowStart = Date.now()

  function flush(now = Date.now()) {
    if (counts.size) {
      write(JSON.stringify({ event: 'activity', seconds: Math.round((now - windowStart) / 1000),
        counts: Object.fromEntries(counts) }))
    }
    counts.clear()
    windowStart = now
  }

  function record(name) {
    if (!Object.hasOwn(thresholds, name)) return
    if (Date.now() - windowStart >= 300_000) flush()
    const count = (counts.get(name) ?? 0) + 1
    counts.set(name, count)
    if (count === thresholds[name]) {
      const warning = { event: 'activity_warning', operation: name, count }
      write(JSON.stringify(warning))
      if (endpoint) void deliverWarning(endpoint, JSON.stringify({ service: 'aqimebaby', ...warning }))
    }
  }
  return { record, flush }
}

const activity = monitor(undefined, process.env.ACTIVITY_WEBHOOK_URL)
setInterval(() => activity.flush(), 300_000).unref()
module.exports = { record: activity.record, monitor }
