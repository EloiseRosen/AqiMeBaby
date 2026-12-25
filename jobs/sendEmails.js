function htmlText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function notification(alertRow, responseBody, above) {
  if (above) {
    return {
      'to': alertRow.email,
      'from': 'aqimebaby@aqimebaby.com',
      'subject': `AQI in ${alertRow.location_name} has crossed above your threshold`,
      'text': `The AQI in ${alertRow.location_name} has crossed above your threshold of ${alertRow.alert_level}. It is now ${responseBody.data.aqi}. You will receive another email when it crosses back below.\n\nLove,\nAQI Me Baby\n\nIf you'd like to help cover the cost of these alerts, you can donate at buymeacoffee.com/eloiserosen`,
      'html': `<p>The AQI in <strong>${htmlText(alertRow.location_name)}</strong> has crossed above your threshold of <strong>${htmlText(alertRow.alert_level)}</strong>. It is now <strong>${htmlText(responseBody.data.aqi)}</strong>. You will receive another email when it crosses back below.</p><p>Love,<br>AQI Me Baby</p>
      <img src="https://i.imgur.com/Inz6kz1.png" style="max-width:70px;" alt="happy cloud" />
      <br><p style="color: gray;">If you'd like to help cover the cost of these alerts, you can donate <a href="https://www.buymeacoffee.com/eloiserosen">here</a>.</p>
      `
    };
  } else {
    return {
      'to': alertRow.email,
      'from': 'aqimebaby@aqimebaby.com',
      'subject': `AQI in ${alertRow.location_name} has crossed back below your threshold`,
      'text': `The AQI in ${alertRow.location_name} has crossed back below your threshold of ${alertRow.alert_level}. It is now ${responseBody.data.aqi}.\n\nLove,\nAQI Me Baby\n\nIf you'd like to help cover the cost of these alerts, you can donate at buymeacoffee.com/eloiserosen`,
      'html': `<p>The AQI in <strong>${htmlText(alertRow.location_name)}</strong> has crossed back below your threshold of <strong>${htmlText(alertRow.alert_level)}</strong>. It is now <strong>${htmlText(responseBody.data.aqi)}</strong>.</p><p>Love,<br>AQI Me Baby</p>
      <img src="https://i.imgur.com/Inz6kz1.png" style="max-width:70px;" alt="happy cloud" />
      <br><p style="color: gray;">If you'd like to help cover the cost of these alerts, you can donate <a href="https://www.buymeacoffee.com/eloiserosen">here</a>.</p>
      `
    };
  }
}

const LOOKUP_LIMIT = 1000;
const MAIL_LIMIT = 250;

async function sendEmails({pool, fetch, mail, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
  const stats = {lookups: 0, sent: 0, failed: 0, invalid: 0, deferred: 0, capped: false};
  // Random order avoids starving the same rows on every capped run.
  const {rows} = await pool.query(
    'SELECT alert.id, alert.location_name, alert.latitude, alert.longitude, alert.alert_level, ' +
    'alert.alert_active_last_check, account.email FROM alert INNER JOIN account ' +
    'ON alert.account_id = account.id WHERE account.confirmed_email = true ORDER BY random() LIMIT $1',
    [LOOKUP_LIMIT + 1]);
  stats.capped = rows.length > LOOKUP_LIMIT;
  let mailAttempts = 0;
  for (const row of rows.slice(0, LOOKUP_LIMIT)) {
    const lat = Number(row.latitude);
    const long = Number(row.longitude);
    if (row.latitude == null || row.longitude == null || !Number.isFinite(lat) ||
        !Number.isFinite(long) || Math.abs(lat) > 90 || Math.abs(long) > 180) {
      stats.invalid++;
      continue;
    }
    try {
      if (stats.lookups) await sleep(65);
      stats.lookups++;
      const response = await fetch(
        `https://api.waqi.info/feed/geo:${lat};${long}/?token=${process.env.AQI_API_TOKEN}`,
        { signal: AbortSignal.timeout(5000), redirect: 'error', size: 512 * 1024 });
      if (!response.ok) throw new Error('AQI unavailable');
      const body = await response.json();
      if (body.status !== 'ok' || !Number.isFinite(body.data?.aqi)) {
        stats.invalid++;
        continue;
      }

      const above = body.data.aqi > row.alert_level;
      const below = body.data.aqi < row.alert_level;
      if (!(above && !row.alert_active_last_check || below && row.alert_active_last_check)) continue;
      if (mailAttempts >= MAIL_LIMIT) {
        stats.deferred++;
        continue;
      }
      mailAttempts++;
      await mail.send(notification(row, body, above));
      stats.sent++;
      await pool.query('UPDATE alert SET alert_active_last_check = $1 WHERE id = $2', [above, row.id]);
    } catch {
      // Upstream errors can include the API key, location or recipient.
      stats.failed++;
    }
  }
  return stats;
}

const { deliverWarning } = require('../backend/notify');

// A separate heartbeat lets an external monitor notice an entirely missed run.
async function reportJob(stats, env = process.env, send = deliverWarning) {
  if (!stats) {
    console.error(JSON.stringify({event: 'aqi_job_failed'}));
    await send(env.ACTIVITY_WEBHOOK_URL, JSON.stringify({service: 'aqimebaby', event: 'aqi_job_failed'}));
    return;
  }
  console.log(JSON.stringify({event: 'aqi_job_complete', ...stats}));
  await send(env.AQI_JOB_HEARTBEAT_URL, JSON.stringify({event: 'aqi_job_complete'}));
  if (stats.capped || stats.deferred || stats.failed || stats.invalid || stats.sent >= 100) {
    const warning = JSON.stringify({service: 'aqimebaby', event: 'activity_warning', operation: 'aqi_job', ...stats});
    console.warn(warning);
    await send(env.ACTIVITY_WEBHOOK_URL, warning);
  }
}

if (require.main === module) {
  const pool = require('../backend/db-connection.js');
  const mail = require('@sendgrid/mail');
  mail.setApiKey(process.env.SENDGRID_API_KEY);
  mail.setTimeout(5000);
  console.log(JSON.stringify({event: 'aqi_job_started'}));
  sendEmails({pool, fetch: require('node-fetch'), mail})
    .then(stats => reportJob(stats))
    .catch(() => {
      process.exitCode = 1;
      return reportJob(null);
    }).finally(() => pool.end());
}

module.exports = {sendEmails, reportJob, LOOKUP_LIMIT, MAIL_LIMIT};
