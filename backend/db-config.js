const { existsSync, readFileSync } = require('node:fs');

function databaseOptions(connectionString, production) {
  if (!connectionString) {
    if (production) throw new Error('DATABASE_URL is required in production')
    return {}
  }
  const url = new URL(connectionString)
  if (!production && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return { connectionString }
  }

  // pg-connection-string replaces the ssl object when these are present.
  for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
    url.searchParams.delete(key)
  }
  const bundle = process.env.PG_CA_FILE || '/usr/lib/ssl/certs/ca-certificates.crt'
  const ca = process.env.PG_CA_FILE || existsSync(bundle) ? readFileSync(bundle, 'utf8') : undefined
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: true, ca } }
}

module.exports = { databaseOptions };
