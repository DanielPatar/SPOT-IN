import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";
import { config } from "./config";

type Sql = postgres.Sql<Record<string, unknown>>;
export type Tx = postgres.TransactionSql<Record<string, unknown>> | Sql;

const g = globalThis as unknown as { __spotinSql?: Sql; __spotinTx?: AsyncLocalStorage<Tx> };
const txStore = (g.__spotinTx ??= new AsyncLocalStorage<Tx>());

/**
 * The transaction the current code runs in, if any. Helpers that read the database without being handed
 * a `sql` (the app clock) use it, so they never ask the pool for a second connection while a transaction
 * already holds one. Otherwise a few concurrent transactions that each wait for a second connection use
 * up the whole pool, wait for each other forever, keep their row locks, and every user's page hangs
 * until Vercel ends the request with a 504.
 */
export function currentTx(): Tx | undefined {
  return txStore.getStore();
}

/**
 * Safety net for every transaction: a statement or lock wait that runs too long fails with an error and
 * rolls back (releasing its locks) instead of freezing other users' requests. Values in milliseconds.
 */
export const TX_LIMITS = { statement: 15_000, lock: 5_000, idle: 20_000 } as const;

/**
 * Serverless hosts (Vercel) run many short-lived instances, each with its own pool, and a frozen
 * instance keeps its connections open. With the Supabase session pooler (about 15 clients) a few
 * instances at the default of 10 used every slot and later requests waited forever. So on
 * serverless the pool is small, idle connections close quickly, and connecting gives up after
 * 10 s with an error instead of hanging the page. With the transaction pooler (port 6543) clients are
 * cheap, so the default there is 5 and the cap 10; with the session pooler it stays at 3 (cap 5).
 */
export function poolOptions(env: Record<string, string | undefined> = process.env, url = ""): { max: number; idle_timeout: number; max_lifetime: number; connect_timeout: number; prepare: boolean } {
  const serverless = !!(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  const configured = Number(env.DB_POOL_MAX);
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  const transactionPooler = /:6543(\/|\?|$)/.test(url);
  const cap = transactionPooler ? 10 : 5;
  const max = Number.isInteger(configured) && configured > 0 ? configured : serverless ? (transactionPooler ? 5 : 3) : 10;
  return {
    max: serverless ? Math.max(2, Math.min(max, cap)) : max,
    idle_timeout: serverless ? 5 : 20,
    max_lifetime: serverless ? 5 * 60 : 30 * 60,
    connect_timeout: 10,
    prepare: env.DB_PREPARE ? env.DB_PREPARE !== "false" : !transactionPooler,
  };
}

/** Shared connection pool. All timestamps go over the wire as timestamptz. */
export function db(): Sql {
  if (txStore.getStore() && process.env.NODE_ENV !== "production") {
    console.warn("[db] db() called inside a transaction; pass the transaction's `sql` instead", new Error().stack);
  }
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
    wrapBegin(g.__spotinSql);
  }
  return g.__spotinSql;
}

/** Runs every transaction inside `txStore` and with the limits in TX_LIMITS. */
function wrapBegin(sql: Sql): void {
  const begin = sql.begin.bind(sql) as (...args: unknown[]) => Promise<unknown>;
  (sql as unknown as { begin: unknown }).begin = (...args: unknown[]) => {
    const fn = args[args.length - 1] as (tx: Tx) => unknown;
    args[args.length - 1] = async (tx: Tx) => {
      await tx`select set_config('statement_timeout', ${String(TX_LIMITS.statement)}, true),
                      set_config('lock_timeout', ${String(TX_LIMITS.lock)}, true),
                      set_config('idle_in_transaction_session_timeout', ${String(TX_LIMITS.idle)}, true)`;
      return txStore.run(tx, () => fn(tx));
    };
    return begin(...args);
  };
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
