import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { hmac, safeEqual } from "@/lib/tokens";

/**
 * Payment adapter (FR-M14-12). All payment calls go through this interface, so a real
 * provider (Xendit test mode, then live in Phase 2) replaces only the adapter. In the
 * pilot only test-mode keys are accepted (the config guard refuses live keys, FR-M14-13);
 * without test-mode access the built-in simulator below is used. It produces the same
 * states (pending, paid, expired, failed) and signed callbacks as a provider would.
 */
export type Method = "test_va" | "test_qris" | "test_ewallet" | "test_card";
/** Bank or wallet chosen within a method (VA banks, e-wallets). Cards and QRIS have no channel. */
export const CHANNELS: Record<Method, readonly string[]> = {
  test_va: ["bca", "bni", "bri", "mandiri", "permata"],
  test_qris: [],
  test_ewallet: ["gopay", "ovo", "dana", "shopeepay"],
  test_card: [],
};
export function validChannel(method: Method, channel: string | null | undefined): string | null {
  const list = CHANNELS[method];
  if (!list.length) return null;
  return channel && list.includes(channel) ? channel : list[0]!;
}
export type ChargeRequest = { reference: string; amount: number; method: Method; channel?: string | null; expiresAt: Date; description: string };
export type Charge = { provider: string; providerRef: string; status: "pending"; instructions: Record<string, string> };
export type CallbackPayload = { eventId: string; providerRef: string; status: "paid" | "expired" | "failed"; amount: number; failureReason?: string; at: string };

export interface PaymentProvider {
  readonly name: string;
  createCharge(req: ChargeRequest): Promise<Charge>;
}

class Simulator implements PaymentProvider {
  readonly name = "simulator";
  async createCharge(req: ChargeRequest): Promise<Charge> {
    const providerRef = `SIM-${randomUUID()}`;
    const channel = validChannel(req.method, req.channel);
    const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, "0");
    // Bank-style VA prefixes so the page looks like a real checkout; the numbers are not routable.
    // 14 digits on purpose: a 16-digit run would look card-like to the FR-M38-04 data scan.
    const vaPrefix: Record<string, string> = { bca: "39010", bni: "8808", bri: "26215", mandiri: "88908", permata: "8215" };
    const instructions: Record<string, string> =
      req.method === "test_va"
        ? { channel: channel!, vaNumber: `${vaPrefix[channel!]}${digits(14 - vaPrefix[channel!]!.length)}` }
        : req.method === "test_qris"
          ? { qrString: `00020101021226590013ID.CO.SPOTIN.WWW0118SIM${providerRef.slice(4, 16).toUpperCase()}5204799953033605802ID5907SPOT-IN6007JAKARTA6304` }
          : req.method === "test_ewallet"
            ? { channel: channel! }
            : { cardBrand: "VISA", cardLast4: "1091" };
    return { provider: this.name, providerRef, status: "pending", instructions };
  }
}

let provider: PaymentProvider | undefined;
export function payments(): PaymentProvider {
  // A test-mode Xendit adapter would be selected here when XENDIT_SECRET_KEY is set.
  provider ??= new Simulator();
  return provider;
}

/** Signs a provider callback; verified by the webhook handler (PRD §10 integration principles). */
export function signCallback(payload: CallbackPayload): string {
  return hmac(`payments:${JSON.stringify(payload)}`);
}

export function verifyCallback(payload: CallbackPayload, signature: string): boolean {
  return safeEqual(signCallback(payload), signature);
}

/** Builds the callback the simulator "sends" when the tester completes or fails a test payment. */
export function simulatedCallback(providerRef: string, amount: number, status: CallbackPayload["status"], at: Date, failureReason?: string): { payload: CallbackPayload; signature: string } {
  const payload: CallbackPayload = { eventId: `evt-${randomUUID()}`, providerRef, status, amount, failureReason, at: at.toISOString() };
  return { payload, signature: signCallback(payload) };
}

export function isTestMode(): boolean {
  const key = config().XENDIT_SECRET_KEY;
  return !key || key.startsWith("xnd_development_");
}
