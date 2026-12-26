// Explicit operator action only. This never runs during build/start or page reads.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();
const { Pool } = require('pg');
async function main() {
  if (!process.argv.includes('--apply')) throw new Error('Back up and rehearse first, then pass --apply.');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL missing');
  const isRds = process.env.DATABASE_URL.includes('rds.amazonaws.com');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000, ssl: isRds ? { rejectUnauthorized: false } : undefined });
  try {
    await pool.query(fs.readFileSync(path.join(__dirname, '../migrations/notifications.sql'), 'utf8'));
    console.log('Notification schema installed. Nothing was sent.');
  } finally { await pool.end(); }
}
main().catch(() => { console.error('Migration failed. Verify connection and migration on an isolated restore before retrying.'); process.exitCode = 1; });
