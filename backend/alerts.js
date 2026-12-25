const pool = require('./db-connection');
const maxAlerts = 20;

// Serialize creation for one account. Concurrent tabs must see each other's inserts.
async function createAlert(accountId, level, location, lat, long) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM account WHERE id = $1 FOR UPDATE', [accountId]);
    const {rows} = await client.query(
      'SELECT location_name, alert_level FROM alert WHERE account_id = $1 LIMIT $2',
      [accountId, maxAlerts]);
    let outcome;
    if (rows.length >= maxAlerts) {
      outcome = 'limit';
    } else if (rows.some(row => row.location_name === location && Number(row.alert_level) === level)) {
      outcome = 'duplicate';
    } else {
      await client.query(
        'INSERT INTO alert (account_id, alert_level, location_name, latitude, longitude) VALUES ($1, $2, $3, $4, $5)',
        [accountId, level, location, lat, long]);
      outcome = 'created';
    }
    await client.query('COMMIT');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createAlert, maxAlerts };
