import { ConfigService, Database } from '@config/env.config';
import { Logger } from '@config/logger.config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export class Query<T> {
  where?: T;
  sort?: 'asc' | 'desc';
  page?: number;
  offset?: number;
}

// The Postgres driver adapter ignores the `schema` query parameter that `prisma migrate` honors, so it is passed explicitly.
export function postgresSchemaFrom(connectionString: string): string | undefined {
  try {
    return new URL(connectionString).searchParams.get('schema') || undefined;
  } catch {
    return undefined;
  }
}

// What the Prisma 6 engine took from the URL, or set by itself, and node-postgres does not.
export function postgresPoolFrom(directUri: string, provider = 'postgresql') {
  const isBouncer = provider === 'psql_bouncer';
  const connectionString = (isBouncer && process.env.DATABASE_BOUNCER_CONNECTION_URI) || directUri;
  const schema = postgresSchemaFrom(connectionString);
  const number = (name: string) => Number(connectionString.match(new RegExp(`[?&]${name}=(\\d+)`))?.[1]);

  // The adapter's schema reaches only generated queries, so raw SQL needs the search_path; and it reads timestamptz as
  // UTC, whatever the session's time zone. PgBouncer refuses `options`.
  const searchPath = schema ? ` -c search_path="${schema.replace(/[\\\s]/g, '\\$&')}"` : '';

  return {
    connectionString,
    schema,
    max: number('connection_limit') || 10,
    connectionTimeoutMillis: (number('pool_timeout') || 10) * 1000,
    ...(isBouncer ? {} : { options: `-c timezone=UTC${searchPath}` }),
  };
}

// Prisma 7 exige driver adapter. Seleciona o adapter conforme DATABASE_PROVIDER.
function createPrismaAdapter(connectionString: string) {
  const provider = process.env.DATABASE_PROVIDER ?? 'postgresql';
  if (provider === 'mysql') {
    return new PrismaMariaDb(connectionString);
  }
  // postgresql e psql_bouncer usam o adapter do Postgres
  const { schema, ...pool } = postgresPoolFrom(connectionString, provider);
  return new PrismaPg(pool, schema ? { schema } : undefined);
}

export class PrismaRepository extends PrismaClient {
  constructor(private readonly configService: ConfigService) {
    super({ adapter: createPrismaAdapter(configService.get<Database>('DATABASE').CONNECTION.URI) });
  }

  private readonly logger = new Logger('PrismaRepository');

  public async onModuleInit() {
    await this.$connect();
    this.logger.info('Repository:Prisma - ON');
  }

  public async onModuleDestroy() {
    await this.$disconnect();
    this.logger.warn('Repository:Prisma - OFF');
  }
}
