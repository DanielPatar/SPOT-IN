import postgres from "postgres";
import { config } from "./config";

type Sql = postgres.Sql<Record<string, unknown>>;
export type Tx = postgres.TransactionSql<Record<string, unknown>> | Sql;

const g = globalThis as unknown as { __spotinSql?: Sql };

/**
 * Serverless hosts (Vercel) run many short-lived instances, each with its own pool, and a frozen
 * instance keeps its connections open. With the Supabase session pooler (about 15 clients) a few
 * instances at the default of 10 used every slot and later requests waited forever. So on
 * serverless the pool is small, idle connections close quickly, and connecting gives up after
 * 10 s with an error instead of hanging the page. Minimum 2: in the demo environment the app
 * clock reads the database while a transaction holds the other connection.
 */
export function poolOptions(env: Record<string, string | undefined> = process.env, url = ""): { max: number; idle_timeout: number; max_lifetime: number; connect_timeout: number; prepare: boolean } {
  const serverless = !!(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  const configured = Number(env.DB_POOL_MAX);
  const max = Number.isInteger(configured) && configured > 0 ? configured : serverless ? 3 : 10;
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  const transactionPooler = /:6543(\/|\?|$)/.test(url);
  return {
    max: serverless ? Math.max(2, Math.min(max, 5)) : max,
    idle_timeout: serverless ? 5 : 20,
    max_lifetime: serverless ? 5 * 60 : 30 * 60,
    connect_timeout: 10,
    prepare: env.DB_PREPARE ? env.DB_PREPARE !== "false" : !transactionPooler,
  };
}

/** Shared connection pool. All timestamps go over the wire as timestamptz. */
export function db(): Sql {
  if (!g.__spotinSql) {
    const url = config().DATABASE_URL;
    g.__spotinSql = postgres(url, {
      ...poolOptions(process.env, url),
      onnotice: () => {},
      types: {
        bigint: postgres.BigInt,
      },
      transform: { undefined: null },
    }) as unknown as Sql;
  }
  return g.__spotinSql;
}

export async function closeDb(): Promise<void> {
  if (g.__spotinSql) {
    await g.__spotinSql.end({ timeout: 5 });
    g.__spotinSql = undefined;
  }
}

/** bigint columns come back as JS bigint; money helpers want number (safe below 2^53). */
export function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return typeof v === "bigint" ? Number(v) : Number(v);
}
