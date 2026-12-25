require('dotenv').config();
const { Pool } = require('pg');
const { databaseOptions } = require('./db-config');

const pool = new Pool(databaseOptions(process.env.DATABASE_URL, process.env.NODE_ENV === 'production'));
pool.on('error', () => console.error('Idle database connection failed'));
module.exports = pool;
