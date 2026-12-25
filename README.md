# AQI Me Baby

Custom AQI alerts by location and AQI level: [AqiMeBaby.com](https://www.aqimebaby.com)

## Account security

Set a strong, unique `JWT_SECRET` on the backend. The API assumes one Heroku router in production and accepts browser requests from the apex and www AQI Me Baby origins. Development uses port 3000. Use the same origin for the API by default, or set `REACT_APP_URL` when building a separate frontend.

Sessions last seven days and end on password change. Reset links expire in 30 minutes. The newest link works once. Tokens issued before this update will require a new login or a new reset request. No database migration is needed. New passwords need at least 15 characters and must fit in bcrypt's 72-byte input limit.

Request limits apply per web process. Use a shared limiter if running several processes. In Google Cloud, restrict the browser Maps key to the site's HTTPS referrers and only the APIs needed for Places autocomplete. Use a separate restricted key for development.

## Local verification

Run `npm ci` and `npm test` in `backend`. The tests use a loopback server, a test signing secret, and mocked database and mail calls. Run `npm ci` and `npm run build` in `frontend`.
