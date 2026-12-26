import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('psql_bouncer schema', () => {
  // It runs the postgresql migrations, so both files must declare the same models and indexes.
  it('is the same as the postgresql schema', () => {
    const read = (file: string) => readFileSync(`prisma/${file}`, 'utf8').replace(/ +/g, ' ').trim();
    expect(read('psql_bouncer-schema.prisma')).toBe(read('postgresql-schema.prisma'));
  });
});

describe('Instance indexes', () => {
  // Created by migration 20260527000000_add_index_instance_client_name_token_number; declared here so that
  // prisma migrate dev does not generate a migration dropping them.
  it.each(['postgresql-schema.prisma', 'psql_bouncer-schema.prisma', 'mysql-schema.prisma'])(
    'declares the clientName, token and number indexes in %s',
    (file) => {
      const schema = readFileSync(`prisma/${file}`, 'utf8');
      const model = schema.slice(schema.indexOf('model Instance {'));
      const block = model.slice(0, model.indexOf('\n}'));
      for (const column of ['clientName', 'token', 'number']) expect(block).toContain(`@@index([${column}])`);
    },
  );
});

describe('MessageUpdate.errors', () => {
  it.each(['postgresql-schema.prisma', 'psql_bouncer-schema.prisma', 'mysql-schema.prisma'])(
    'is declared in %s',
    (file) => {
      const schema = readFileSync(`prisma/${file}`, 'utf8');
      const model = schema.slice(schema.indexOf('model MessageUpdate {'));
      expect(model.slice(0, model.indexOf('\n}'))).toMatch(/^\s*errors\s+Json\?/m);
    },
  );
});
