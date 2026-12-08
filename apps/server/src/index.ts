import { buildApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';
import { ensureAdmin, ensureClub } from './bootstrap.js';
import { ConfigError, loadConfig } from './config.js';
import { createDatabase, runMigrations } from './db/client.js';
import { purgeExpiredOAuth } from './oauth/purge.js';
import { purgeExpiredDocuments } from './pdf/render.js';

const HOUR_MS = 3600_000;

let config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const database = createDatabase(config.databaseUrl);
const app = await buildApp({
  db: database.db,
  pingDb: () => database.ping(),
  publicUrl: config.publicUrl,
  trustProxy: config.trustProxy,
  sessionTtlHours: config.sessionTtlHours,
  gotenbergUrl: config.gotenbergUrl,
  pdfLinkTtlMinutes: config.pdfLinkTtlMinutes,
  mcpAllowedOrigins: config.mcpAllowedOrigins,
  logLevel: config.logLevel,
  webDist: config.webDist,
});

try {
  const migrated = await runMigrations(database, config.migrationsDir);
  app.log.info(migrated ? 'Migrations applied' : `No migrations found in ${config.migrationsDir}`);
  const { club, created } = await ensureClub(database.db, config.clubName, config.clubShortName);
  if (created) app.log.info(`Club "${club.name}" created`);
  const admin = await ensureAdmin(database.db, club.id, config.adminUsername, config.adminPassword);
  if (admin === 'created') app.log.info(`Admin user "${config.adminUsername}" created`);
  if (admin === 'passwordMissing') app.log.warn(`ADMIN_PASSWORD is required to create the first admin ${config.adminUsername}`);
} catch (error) {
  app.log.error(error, 'Startup failed');
  process.exit(1);
}

// Expired sessions, PDF links and OAuth artefacts are already unusable; this only keeps the tables small.
const housekeeping = setInterval(() => {
  purgeExpiredSessions(database.db).catch((error) => app.log.warn(error, 'Purging expired sessions failed'));
  purgeExpiredDocuments(database.db).catch((error) => app.log.warn(error, 'Purging expired PDF links failed'));
  purgeExpiredOAuth(database.db).catch((error) => app.log.warn(error, 'Purging expired OAuth data failed'));
}, HOUR_MS);
housekeeping.unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info(`${signal} received, shutting down`);
    clearInterval(housekeeping);
    await app.close();
    await database.close();
    process.exit(0);
  });
}

await app.listen({ host: config.host, port: config.port });
