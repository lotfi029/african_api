// scripts/lib/database-url.mjs — DATABASE_URL for the plain-node scripts.
//
// The same parser as src/config/env.ts (the app's copy), duplicated because
// several of these scripts must run without a build:
//   mysql://user:password@host:3306/database   (mariadb:// also accepted)
// The port defaults to 3306; a user or password containing URL-special
// characters (@ : / ? # % …) must be percent-encoded.

/** Parses a connection string. Throws an Error with a readable message. */
export function parseDatabaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL (mysql://user:password@host:3306/database)');
  }
  if (url.protocol !== 'mysql:' && url.protocol !== 'mariadb:') {
    throw new Error('DATABASE_URL must start with mysql:// or mariadb://');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !url.username || !database) {
    throw new Error('DATABASE_URL needs a user, a host and a database name');
  }
  return {
    // URL keeps the brackets on an IPv6 host ([::1]); the driver wants it bare.
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
  };
}

/** DATABASE_URL from process.env, parsed; exits the process if missing or malformed. */
export function dbFromEnv() {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    console.error('Missing required env var: DATABASE_URL');
    process.exit(1);
  }
  try {
    return parseDatabaseUrl(raw);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

/** Host, port and database for log lines — never the user or password. */
export function describeDb({ host, port, database }) {
  return `${database} @ ${host}:${port}`;
}
