import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { articles, suppliers, varieties } from '../src/db/schema.js';
import { call, setupMcpApp, type McpApp } from './mcp-helpers.js';
import { closeTestDatabase, databaseAvailable } from './setup.js';
import type { Client } from '@modelcontextprotocol/client';

describe.skipIf(!databaseAvailable)('MCP result size cap', () => {
  let app: McpApp;
  let client: Client;

  beforeAll(async () => {
    app = await setupMcpApp();
    client = await app.connect((await app.mint('viewer')).token);
  });
  afterAll(async () => {
    await app.close();
    await closeTestDatabase();
  });

  it('repeats the JSON in a second text block for a normal result', async () => {
    const { result, data } = await call(client, 'list_assortment');
    expect(result.content).toHaveLength(2);
    expect(JSON.parse(result.content[1]!.text!)).toEqual(data);
  });

  it('drops the JSON text block of an oversized result but keeps the summary and the structured content', async () => {
    const [supplier] = await app.db.select().from(suppliers).limit(1);
    const [variety] = await app.db.select().from(varieties).limit(1);
    await app.db.insert(articles).values(
      Array.from({ length: 700 }, (_, i) => ({
        clubId: supplier!.clubId,
        supplierId: supplier!.id,
        varietyId: variety!.id,
        name: `Filler article ${i} ${'x'.repeat(60)}`,
        volumeMl: 500,
        unitsPerPackage: 12,
      })),
    );
    const { result, data, isError } = await call(client, 'list_assortment');
    expect(isError).toBe(false);
    expect(JSON.stringify(data).length).toBeGreaterThan(90_000);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.text!.length).toBeLessThan(2_000);
    const listed = data.categories.flatMap((c: { varieties: { articles: unknown[] }[] }) => c.varieties.flatMap((v) => v.articles));
    expect(listed.length).toBeGreaterThanOrEqual(700);
  });
});
