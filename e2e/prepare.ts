/** Resets the e2e database and loads the demo seed before Playwright starts the server. */
import { migrate } from "../scripts/migrate";

const url = process.env.E2E_DATABASE_URL ?? "postgres://spotin@127.0.0.1:5433/spotin_e2e";
process.env.DATABASE_URL = url;
process.env.APP_ENV = "demo";
process.env.PILOT_MODE = "on";
process.env.APP_SECRET ??= "e2e-secret-e2e-secret-e2e-secret-e2e";
process.env.EMAIL_DRIVER = "outbox";
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_DIR = "./storage-e2e";
process.env.GEOCODER_DRIVER = "fake";
process.env.ADMIN_EMAILS = "admin@spot-in.test";
process.env.APP_URL = `http://127.0.0.1:${process.env.E2E_PORT ?? 3100}`;

async function main() {
  await migrate(url, { reset: true, quiet: true });
  const { seed } = await import("../scripts/seed");
  const { closeDb, db } = await import("../src/lib/db");
  // The demo scripts use fixed dates (event 12–14 Dec 2026, balance request 21 Nov 2026).
  // Pin the app clock to the day they were written so they keep passing once those dates are in the past.
  const offsetMs = new Date("2026-11-06T03:00:00Z").getTime() - Date.now();
  await db()`
    insert into settings (key, value, changed_at) values ('demo_clock_offset_ms', ${JSON.stringify(offsetMs)}::jsonb, now())
    on conflict (key) do update set value = excluded.value, changed_at = now()`;
  await seed();
  await closeDb();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
