# AQI Me Baby

Custom AQI alerts by location and AQI level: [AqiMeBaby.com](https://www.aqimebaby.com)

## Account security

Set a strong, unique `JWT_SECRET` on the backend. The API assumes one Heroku router in production and accepts browser requests from the apex and www AQI Me Baby origins. Development uses port 3000. Production always uses same-origin API paths. The legacy `REACT_APP_URL` override works only during local development.

Sessions last seven days and end on password change. Reset links expire in 30 minutes. The newest link works once. Tokens issued before this update will require a new login or a new reset request. No database migration is needed. New passwords need at least 15 characters and must fit in bcrypt's 72-byte input limit.

Request limits apply per web process. Use a shared limiter if running several processes. In Google Cloud, restrict the browser Maps key to the site's HTTPS referrers and only the APIs needed for Places autocomplete. Use a separate restricted key for development.

## Local verification

Run `npm ci` and `npm test` in `backend`. The tests use a loopback server, a test signing secret, and mocked database and mail calls. Run `npm ci` and `npm run build` in `frontend`.

## Rollout and monitoring

- Test on a staging database first. Remote Postgres connections check the
  certificate and hostname with the Heroku CA bundle. Use `PG_CA_FILE` for
  an alternative trusted RDS bundle. No schema change is required.
- Run `heroku features:enable http-router-no-log-query -a aqi` before forwarding
  logs. Verify with `heroku features:info http-router-no-log-query -a aqi`.
  Retain only aggregate application events and restrict access.
- Set a separately restricted development `REACT_APP_MAPS_KEY` for autocomplete.
  Production can override the existing public browser key using the same build
  variable. Restrict the production key to Maps and Places and the two HTTPS site
  origins after checking that no legitimate traffic uses other referrers.
- Users sign in once after this release. Sessions use a seven-day HttpOnly
  cookie with Secure in production. The frontend sends credentials and the
  X-AQI-Request header on the allowed origins. Local Vite proxies /api to port
  3001. Use the same hostname throughout development.
- Opening an email link never confirms an address. New links expire after 24
  hours, need a button press and work once. Sign in to resend an old link.
  Resending invalidates the previous link. Check tracking stays off in SendGrid.
- New alert creation stops at 20 per account. Existing rows are retained.
  A scheduled run tries at most 1,000 lookups and 250 email deliveries. A capped
  run can delay alerts. Review volumes before rollout and size the limits to
  the provider plan. A failure on one alert does not stop later alerts.

Every active five-minute window emits an `activity` count by fixed event name.
See `backend/activity.js` for per-process thresholds. Route `activity_warning`
events to the operator, including successful signups, mail and alert writes.
Counters reset on restart. The scheduler logs `aqi_job_started` and
`aqi_job_complete` with counts. Notify on `aqi_job_failed`, missing completion
after a scheduled interval, delivery failures and exhausted budgets. Run
`npm test` under backend to exercise the warnings with fake services.

For private notification delivery without a log drain, set two optional
server config variables. Treat both HTTPS URLs as secrets. Neither is a build
variable. Set neither for logs only.

- `ACTIVITY_WEBHOOK_URL` receives a JSON POST to an operator-controlled receiver.
  Web warnings contain only service, event, operation and count. They are limited
  to one warning per operation per five-minute window per worker. Scheduled
  jobs report failures, aggregate budget warnings and high delivery volume.
- `AQI_JOB_HEARTBEAT_URL` receives a POST containing only the completion
  event after a job finishes. Configure a separate uptime monitor to alert on
  absence beyond the scheduled interval plus a grace period. Inspect job
  warnings separately for partial failures.

Delivery has a three-second timeout with no redirects or retries. Check
`activity_delivery_failed` and test both receivers in staging first.
