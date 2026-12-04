/**
 * Rough concurrency check against a running deployment: N virtual users open public pages at the same
 * time, over and over, for a fixed duration. Reports status codes and latency so you can see whether the
 * site stays responsive (no 504s) with that many people on it.
 *
 *   npx tsx scripts/load-check.ts https://spot-in-kapsel.vercel.app 30 60
 *   (url, users = 30, seconds = 60; optional COOKIE env var to send a signed-in session cookie)
 */
const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const users = Number(process.argv[3] ?? 30);
const seconds = Number(process.argv[4] ?? 60);
const paths = (process.env.PATHS ?? "/,/cari,/jelajah,/katalog").split(",");
const headers: Record<string, string> = process.env.COOKIE ? { cookie: process.env.COOKIE } : {};

const latencies: number[] = [];
const statuses = new Map<string, number>();
const end = Date.now() + seconds * 1000;

async function user(id: number): Promise<void> {
  let i = id;
  while (Date.now() < end) {
    const path = paths[i++ % paths.length]!;
    const t0 = Date.now();
    let key: string;
    try {
      const r = await fetch(base + path, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      await r.arrayBuffer();
      key = String(r.status);
    } catch (e) {
      key = e instanceof Error && e.name === "TimeoutError" ? "timeout(30s)" : "network-error";
    }
    latencies.push(Date.now() - t0);
    statuses.set(key, (statuses.get(key) ?? 0) + 1);
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 1500)); // think time, like a person clicking
  }
}

console.log(`${users} users × ${seconds}s on ${base} (${paths.join(" ")})`);
await Promise.all(Array.from({ length: users }, (_, i) => user(i)));
latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] ?? 0;
console.log(`requests: ${latencies.length}`);
console.log(`status:   ${[...statuses].map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`latency:  p50 ${pct(50)} ms   p95 ${pct(95)} ms   max ${latencies.at(-1) ?? 0} ms`);
const bad = [...statuses].filter(([k]) => !/^[23]/.test(k)).reduce((n, [, v]) => n + v, 0);
console.log(bad ? `FAIL: ${bad} failed requests` : "OK: no failed requests");
process.exit(bad ? 1 : 0);

export {};
