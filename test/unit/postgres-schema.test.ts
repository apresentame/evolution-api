import { postgresPoolFrom, postgresSchemaFrom } from '@api/repository/repository.service';
import { describe, expect, it } from 'vitest';

describe('postgresSchemaFrom', () => {
  it('reads the schema query parameter', () => {
    expect(postgresSchemaFrom('postgresql://user:pass@db:5432/evolution?schema=evolution_api')).toBe('evolution_api');
  });

  it('reads it next to other parameters', () => {
    expect(postgresSchemaFrom('postgresql://user:pass@db:5432/evolution?sslmode=require&schema=tenant_a')).toBe(
      'tenant_a',
    );
  });

  it('returns undefined without a schema parameter, so the adapter keeps its default', () => {
    expect(postgresSchemaFrom('postgresql://user:pass@db:5432/evolution')).toBeUndefined();
    expect(postgresSchemaFrom('postgresql://user:pass@db:5432/evolution?schema=')).toBeUndefined();
  });

  it('returns undefined for a value that is not a URL', () => {
    expect(postgresSchemaFrom('not a url')).toBeUndefined();
  });
});

describe('postgresPoolFrom', () => {
  const uri = 'postgresql://user:pass@db:5432/evolution';

  it('sends the schema to raw queries too, and bounds the wait for a connection', () => {
    expect(postgresPoolFrom(`${uri}?schema=evolution_api`)).toMatchObject({
      max: 10,
      connectionTimeoutMillis: 10_000,
      options: '-c timezone=UTC -c search_path="evolution_api"',
    });
    expect(postgresPoolFrom(uri).options).toBe('-c timezone=UTC');
  });

  it('reads the pool parameters Prisma documents', () => {
    expect(postgresPoolFrom(`${uri}?connection_limit=50&pool_timeout=30`)).toMatchObject({
      max: 50,
      connectionTimeoutMillis: 30_000,
    });
  });

  it('connects through PgBouncer, without the startup options it refuses', () => {
    process.env.DATABASE_BOUNCER_CONNECTION_URI = 'postgresql://user:pass@bouncer:6432/evolution?schema=tenant_a';
    try {
      const pool = postgresPoolFrom(uri, 'psql_bouncer');
      expect(pool.connectionString).toContain('bouncer:6432');
      expect(pool.schema).toBe('tenant_a');
      expect(pool).not.toHaveProperty('options');
    } finally {
      delete process.env.DATABASE_BOUNCER_CONNECTION_URI;
    }
  });
});
