import { readFileSync } from 'node:fs';
import { ZodError } from 'zod';
import { ConfigError, defaultMigrationsDir } from '../config.js';
import { createDatabase, runMigrations } from '../db/client.js';
import { seedFile } from './format.js';
import { formatSummary, importSeed, SeedError } from './import.js';

const USAGE = 'Usage: node dist/seed.js <path|-> [--club <id>]   ("-" reads the seed file from stdin)';

function readInput(source: string): string {
  // Reading fd 0 works for pipes and files alike; `-` is the documented spelling of "stdin".
  return source === '-' ? readFileSync(0, 'utf8') : readFileSync(source, 'utf8');
}

function formatZodError(error: ZodError): string {
  return error.issues.map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`).join('\n');
}

async function main(argv: string[]): Promise<number> {
  const args = [...argv];
  let clubId: string | undefined;
  const clubFlag = args.indexOf('--club');
  if (clubFlag !== -1) {
    clubId = args[clubFlag + 1];
    args.splice(clubFlag, 2);
  }
  const [source] = args;
  if (!source || args.length > 1 || (clubFlag !== -1 && !clubId)) {
    console.error(USAGE);
    return 2;
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error(new ConfigError(['DATABASE_URL is required (see .env.example)']).message);
    return 1;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readInput(source));
  } catch (error) {
    console.error(`Cannot read seed file "${source}": ${(error as Error).message}`);
    return 1;
  }
  const parsed = seedFile.safeParse(raw);
  if (!parsed.success) {
    console.error(`The seed file is invalid:\n${formatZodError(parsed.error)}`);
    return 1;
  }

  const database = createDatabase(databaseUrl);
  try {
    await runMigrations(database, process.env.MIGRATIONS_DIR || defaultMigrationsDir());
    const summary = await importSeed(database.db, parsed.data, clubId ? { clubId } : {});
    console.log(formatSummary(summary));
    return 0;
  } catch (error) {
    console.error(error instanceof SeedError ? `Seed import failed: ${error.message}` : error);
    return 1;
  } finally {
    await database.close();
  }
}

process.exitCode = await main(process.argv.slice(2));
