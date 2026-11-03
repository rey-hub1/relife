// Writes this month's ledger row for every recurring bill whose day has come (Finance → Credit).
// Node port of tools/charge-recurring.php. Idempotent: each bill is claimed in the database
// before anything is written, so running it often, or twice a day, records each bill once a month.
//
// Cron, every day at 07:30 (server time; the bill's day is judged in the LifeOS timezone):
//   30 7 * * * node /path/to/lifeos/tools/charge-recurring.mjs
//
// Preview without writing anything:  node tools/charge-recurring.mjs --dry-run
import { query, pool } from '../src/db.js';
import { chargeRecurringDue } from '../src/credit.js';

const dryRun = process.argv.includes('--dry-run');
let failed = 0;
try {
  const { rows } = await query('SELECT DISTINCT r.user_id FROM assistant_recurring r JOIN app_users u ON u.id = r.user_id WHERE r.active = 1 AND u.active = 1 ORDER BY r.user_id');
  for (const { user_id: userId } of rows) {
    const report = await chargeRecurringDue(Number(userId), { dryRun });
    for (const line of report.charged) console.log(`account ${userId}: ${dryRun ? 'would charge' : 'charged'} ${line}`);
    for (const name of report.reminders) console.log(`account ${userId}: due today, amount changes, log it yourself: ${name}`);
    for (const line of report.failed) { failed += 1; console.log(`account ${userId}: FAILED ${line}`); }
    if (report.charged.length === 0 && report.failed.length === 0) console.log(`account ${userId}: nothing to charge`);
  }
} finally {
  await pool.end();
}
process.exitCode = failed ? 1 : 0;
