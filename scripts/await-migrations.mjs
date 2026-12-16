// Runs before `next build` on Vercel (vercel.json buildCommand). A production build waits here
// until CI's `Migrate production database` job has applied every migration this commit carries,
// so new code never goes live against an older database (ADR-111). Preview and local builds,
// which have no production database, go straight on.
//
// Drizzle counts a migration as applied when the newest `created_at` in
// drizzle.__drizzle_migrations is at least that migration's `when` in the journal; this asks the
// same question, read-only. If the migration does not arrive in time (CI failed or is held for
// approval) the build fails and the version already live keeps serving.

import { readFileSync } from 'node:fs';

import postgres from 'postgres';

if (process.env.VERCEL_ENV !== 'production') {
  console.log('Migration wait: not a production build, nothing to wait for.');
  process.exit(0);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Migration wait: DATABASE_URL is not set for this production build.');
  process.exit(1);
}

const journal = JSON.parse(
  readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
);
const newest = journal.entries.reduce((latest, entry) =>
  entry.when > latest.when ? entry : latest,
);

const WAIT_MINUTES = Number(process.env.MIGRATION_WAIT_MINUTES ?? 35);
const POLL_SECONDS = 20;
const deadline = Date.now() + WAIT_MINUTES * 60_000;

// prepare: false: the transaction pooler cannot use prepared statements.
const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 15 });

async function appliedUpTo() {
  const [row] = await sql`
    select coalesce(max(created_at), 0)::bigint as newest
      from drizzle.__drizzle_migrations`;
  return Number(row.newest);
}

let exitCode = 1;
try {
  for (;;) {
    const applied = await appliedUpTo();
    if (applied >= newest.when) {
      console.log(`Migration wait: the database has ${newest.tag}. Building.`);
      exitCode = 0;
      break;
    }
    if (Date.now() >= deadline) {
      console.error(
        `Migration wait: after ${WAIT_MINUTES} minutes the database still lacks ${newest.tag}. ` +
          'Check the "Migrate production database" job in GitHub Actions, then redeploy. ' +
          'The version already live keeps serving.',
      );
      break;
    }
    console.log(
      `Migration wait: the database does not have ${newest.tag} yet; checking again in ${POLL_SECONDS}s.`,
    );
    await new Promise((resolve) => setTimeout(resolve, POLL_SECONDS * 1000));
  }
} catch (error) {
  // Only the message: a connection error can carry the host, never print the URL itself.
  console.error(`Migration wait: could not read the migration journal (${error.message}).`);
} finally {
  await sql.end({ timeout: 5 });
}
process.exit(exitCode);
