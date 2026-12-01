"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Building2, CreditCard, QrCode, Wallet, Check, Copy } from "lucide-react";

const METHODS = [
  { id: "test_va", icon: Building2, channels: ["bca", "bni", "bri", "mandiri", "permata"] },
  { id: "test_qris", icon: QrCode, channels: [] },
  { id: "test_ewallet", icon: Wallet, channels: ["gopay", "ovo", "dana", "shopeepay"] },
  { id: "test_card", icon: CreditCard, channels: [] },
] as const;

/**
 * Checkout-style method picker (PRD v1.3 FR-M14-01): method cards, then a bank or wallet grid.
 * Submits `method` and `channel` with the surrounding form. No card or account numbers are typed.
 */
export function PayMethodPicker({ defaultMethod = "test_va", defaultChannel }: { defaultMethod?: string; defaultChannel?: string }) {
  const t = useTranslations("pay");
  const [method, setMethod] = useState<string>(defaultMethod);
  const current = METHODS.find((m) => m.id === method) ?? METHODS[0];
  const [channel, setChannel] = useState<string>(defaultChannel && (current.channels as readonly string[]).includes(defaultChannel) ? defaultChannel : (current.channels[0] ?? ""));
  return (
    <div className="grid gap-4">
      <input type="hidden" name="channel" value={channel} />
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">{t("chooseMethod")}</legend>
        {METHODS.map((m) => {
          const on = m.id === method;
          const Icon = m.icon;
          return (
            <label
              key={m.id}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${on ? "border-primary bg-secondary ring-2 ring-primary/30" : "border-border hover:border-primary/60"}`}
            >
              <input
                type="radio"
                name="method"
                value={m.id}
                checked={on}
                onChange={() => {
                  setMethod(m.id);
                  setChannel(m.channels[0] ?? "");
                }}
                className="mt-2.5 size-4 shrink-0 accent-[var(--brand)]"
              />
              <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span className="grid gap-0.5">
                <span className="font-semibold">{t(`methods.${m.id}`)}</span>
                <span className="small muted">{t(`methodHints.${m.id}`)}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {current.channels.length ? (
        <fieldset>
          <legend className="mb-2 font-semibold">{method === "test_va" ? t("chooseBank") : t("chooseWallet")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {current.channels.map((c) => {
              const on = c === channel;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChannel(c)}
                  className={`relative rounded-lg border px-3 py-2.5 text-sm font-bold tracking-wide transition ${on ? "border-primary bg-secondary text-primary" : "border-border hover:border-primary/60"}`}
                >
                  {on ? <Check className="absolute right-1.5 top-1.5 size-3.5" aria-hidden="true" /> : null}
                  {t(`channels.${c}`)}
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

/** Copy-to-clipboard for a VA number. */
export function CopyButton({ value }: { value: string }) {
  const t = useTranslations("pay");
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm font-semibold text-primary hover:bg-secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          /* clipboard blocked: the number stays visible to copy by hand */
        }
      }}
    >
      {done ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {done ? t("copied") : t("copy")}
    </button>
  );
}
