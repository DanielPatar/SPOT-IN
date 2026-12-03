import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { CheckCircle2, Clock, ShieldCheck, Download } from "lucide-react";
import { t } from "@/lib/i18n";
import { db, num } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { formatRupiah } from "@/lib/money";
import { PermissionError } from "@/lib/permissions";
import { requireSession } from "@/web/session";
import { requestForActor, paymentForActor } from "@/server/bookings";
import { isTestMode } from "@/adapters/payments";
import { Form, Submit } from "@/components/Form";
import { MoneyRow, Notice, PageTitle, Panel, Status } from "@/components/kit";
import { PayMethodPicker, CopyButton } from "@/components/PayMethodPicker";
import { AutoRefresh } from "@/components/AutoRefresh";
import { now } from "@/lib/clock";
import { simulatePaymentAction, startPaymentAction } from "@/web/actions/booking";

/**
 * Checkout page (FR-M14-01..04, PRD v1.3): VA per bank, QRIS, e-wallet and card, shown like a
 * real payment gateway. Behind it the built-in simulator or provider test mode runs; no real
 * money moves, and no card or account numbers are ever typed (AGENTS.md pilot rules).
 */
export default async function PayPage({ params, searchParams }: { params: Promise<{ id: string; requestId: string }>; searchParams: Promise<{ payment?: string }> }) {
  const { id, requestId } = await params;
  const { payment: paymentId } = await searchParams;
  const s = await requireSession(`/pemesanan/${id}/bayar/${requestId}`);
  const a = { userId: s.userId };
  let r, booking;
  try {
    ({ request: r, booking } = await requestForActor(a, requestId));
    if (String(booking.id) !== id) notFound();
  } catch (e) {
    if (e instanceof PermissionError) notFound();
    throw e;
  }
  let p: Record<string, unknown> | null = null;
  if (paymentId) {
    try {
      p = (await paymentForActor(a, paymentId)).payment;
      if (String(p.request_id) !== requestId) p = null;
    } catch (e) {
      if (!(e instanceof PermissionError)) throw e;
    }
  }
  const [ctx] = await db()`select p.timezone, e.name as event_name from bookings b join spaces s on s.id = b.space_id join properties p on p.id = s.property_id join events e on e.id = b.event_id where b.id = ${id}`;
  const tz = String(ctx!.timezone);
  const instr = (p?.instructions ?? {}) as Record<string, string>;
  const status = String(p?.status ?? "");
  const test = isTestMode();
  const kind = t(`payments.kinds.${String(r.kind)}`);
  const ref = String(booking.reference);
  // Deposit or full payment past its deadline: the booking lapses at the next deadline job (startPayment refuses too).
  const late = r.status === "open" && r.kind !== "balance" && new Date(r.due_at as Date) <= (await now());

  if (r.status === "paid") {
    const [receipt] = await db()`select id, number from receipts where booking_id = ${id} and kind = 'receipt' and payment_id in (select id from payments where request_id = ${requestId}) order by created_at desc limit 1`;
    const [paid] = await db()`select method, instructions, paid_at from payments where request_id = ${requestId} and status in ('paid', 'refunded') order by paid_at desc nulls last limit 1`;
    const pi = (paid?.instructions ?? {}) as Record<string, string>;
    return (
      <div className="mx-auto max-w-lg">
        <Panel className="text-center">
          <CheckCircle2 className="mx-auto size-14 text-brand" aria-hidden="true" />
          <h1 className="mb-1 mt-3">{t("pay.paidTitle")}</h1>
          <p className="muted mt-0">{t("pay.paidBody")}</p>
          <p className="num my-4 text-3xl font-bold">{formatRupiah(num(r.amount))}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted p-4 text-left text-sm">
            {receipt ? (
              <>
                <dt className="muted">{t("pay.receiptNo")}</dt>
                <dd className="num m-0 text-right font-semibold">{String(receipt.number)}</dd>
              </>
            ) : null}
            <dt className="muted">{t("pay.bookingRef")}</dt>
            <dd className="num m-0 text-right font-semibold">{ref}</dd>
            <dt className="muted">{t("pay.for")}</dt>
            <dd className="m-0 text-right font-semibold">{kind}</dd>
            {paid ? (
              <>
                <dt className="muted">{t("pay.method")}</dt>
                <dd className="m-0 text-right font-semibold">{methodLabel(String(paid.method), pi)}</dd>
                <dt className="muted">{t("pay.paidAt")}</dt>
                <dd className="m-0 text-right font-semibold">{paid.paid_at ? formatDateTime(paid.paid_at as Date, tz) : "–"}</dd>
              </>
            ) : null}
          </dl>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {receipt ? (
              <Link className="btn btn-secondary inline-flex items-center gap-1" href={`/api/documents/receipt/${receipt.id}`}>
                <Download className="size-4" aria-hidden="true" />
                {t("pay.receipt", { number: String(receipt.number) })}
              </Link>
            ) : null}
            <Link className="btn btn-primary" href={`/pemesanan/${id}`}>
              {t("pay.toWorkspace")}
            </Link>
          </div>
        </Panel>
      </div>
    );
  }

  const qr = p && status === "pending" && (instr.qrString || p.method === "test_ewallet") ? await QRCode.toDataURL(instr.qrString ?? `SPOTIN-EWALLET-${String(p.provider_ref)}`, { margin: 1, width: 220 }) : null;

  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle back={{ href: `/pemesanan/${id}`, label: t("pay.back") }} title={t("pay.title", { kind })} description={String(ctx!.event_name)} />

      <Panel className="mb-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="small muted m-0">{t("pay.amount")}</p>
            <p className="num m-0 text-3xl font-bold">{formatRupiah(num(r.amount))}</p>
          </div>
          <div className="text-right">
            <p className="small muted m-0">{t("pay.bookingRef")}</p>
            <p className="num m-0 font-semibold">{ref}</p>
          </div>
        </div>
        {num(r.fee_part) ? <MoneyRow className="mt-3" label={t("quoteBuilder.spotinFee")} value={formatRupiah(num(r.fee_part))} muted /> : null}
        <p className="small muted mb-0 mt-2 inline-flex items-center gap-1">
          <Clock className="size-4" aria-hidden="true" />
          {t("pay.due", { at: formatDateTime(r.due_at as Date, tz) })}
        </p>
      </Panel>

      {r.status !== "open" ? (
        <Notice tone="danger" title={t("pay.closedTitle")}>{t("pay.closedBody")}</Notice>
      ) : late ? (
        <Notice tone="danger" title={t("pay.lateTitle")}>{t("pay.lateBody", { at: formatDateTime(r.due_at as Date, tz) })}</Notice>
      ) : (
        <>
          {status === "failed" ? <Notice tone="danger" className="mb-4" title={t("pay.failedTitle")}>{t("pay.failedBody")}</Notice> : null}
          {status === "expired" ? <Notice tone="danger" className="mb-4" title={t("pay.expiredTitle")}>{t("pay.expiredBody")}</Notice> : null}

          {p && status === "pending" ? (
            <Panel className="mb-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0">{methodLabel(String(p.method), instr)}</h2>
                <Status tone="waiting">{t("pay.processing")}</Status>
              </div>

              {p.method === "test_va" ? (
                <div className="mt-4">
                  <p className="small muted m-0">{t("pay.vaNumber")}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <span className="num text-2xl font-bold tracking-wider">{groupDigits(instr.vaNumber ?? "")}</span>
                    <CopyButton value={instr.vaNumber ?? ""} />
                  </div>
                  <p className="small muted">{t("pay.vaExact", { amount: formatRupiah(num(r.amount)) })}</p>
                  {(["atm", "mobile", "internet"] as const).map((how) => (
                    <details key={how} className="mt-2 rounded-lg border border-border px-3 py-2">
                      <summary className="cursor-pointer font-semibold">{t(`pay.vaSteps.${how}.title`, { bank: t(`pay.channels.${instr.channel ?? "bca"}`) })}</summary>
                      <ol className="small mb-1 mt-2 pl-5">
                        {[1, 2, 3, 4].map((n) => (
                          <li key={n}>{t(`pay.vaSteps.${how}.s${n}`, { bank: t(`pay.channels.${instr.channel ?? "bca"}`) })}</li>
                        ))}
                      </ol>
                    </details>
                  ))}
                </div>
              ) : null}

              {qr ? (
                <div className="mt-4 grid justify-items-center gap-2 text-center">
                  <img src={qr} width={220} height={220} alt={t("pay.qrAlt")} className="rounded-lg border border-border p-2" />
                  <p className="m-0 font-semibold">{p.method === "test_qris" ? t("pay.qrisScan") : t("pay.walletScan", { wallet: t(`pay.channels.${instr.channel ?? "gopay"}`) })}</p>
                  <p className="small muted m-0">{p.method === "test_qris" ? t("pay.qrisApps") : t("pay.walletOpen", { wallet: t(`pay.channels.${instr.channel ?? "gopay"}`) })}</p>
                </div>
              ) : null}

              {p.method === "test_card" ? (
                <div className="mt-4 grid gap-3">
                  <div className="aspect-[1.6] w-full max-w-xs rounded-2xl bg-gradient-to-br from-brand to-brand-deep p-5 text-white shadow-lg">
                    <div className="flex h-full flex-col justify-between">
                      <span className="text-sm font-semibold opacity-80">{t("pay.cardSaved")}</span>
                      <span className="num text-xl tracking-widest">{t("pay.cardMasked", { last4: instr.cardLast4 ?? "1091" })}</span>
                      <span className="self-end text-lg font-black italic">{instr.cardBrand ?? "VISA"}</span>
                    </div>
                  </div>
                  <p className="small muted m-0 inline-flex items-center gap-1">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    {t("pay.card3ds")}
                  </p>
                </div>
              ) : null}

              <p className="small muted">{t("pay.pendingHint", { at: formatDateTime(p.expires_at as Date, tz) })}</p>
              <AutoRefresh />

              {test ? (
                <div className="mt-3 grid gap-3">
                  <Form action={simulatePaymentAction}>
                    <input type="hidden" name="paymentId" value={String(p.id)} />
                    <input type="hidden" name="bookingId" value={id} />
                    <input type="hidden" name="requestId" value={requestId} />
                    <Submit name="outcome" value="paid">
                      {p.method === "test_card" ? t("pay.payNow", { amount: formatRupiah(num(r.amount)) }) : t("pay.iHavePaid")}
                    </Submit>
                  </Form>
                  <details className="small muted">
                    <summary className="cursor-pointer">{t("pay.simulateTitle")}</summary>
                    <div className="row mt-2">
                      {(["failed", "expired"] as const).map((o) => (
                        <Form key={o} action={simulatePaymentAction}>
                          <input type="hidden" name="paymentId" value={String(p.id)} />
                          <input type="hidden" name="bookingId" value={id} />
                          <input type="hidden" name="requestId" value={requestId} />
                          <Submit name="outcome" value={o} variant="secondary">
                            {t(`pay.simulate.${o}`)}
                          </Submit>
                        </Form>
                      ))}
                    </div>
                  </details>
                </div>
              ) : null}
            </Panel>
          ) : null}

          <Panel>
            <h2 className="mt-0">{p && status === "pending" ? t("pay.otherMethod") : t("pay.chooseMethod")}</h2>
            <Form action={startPaymentAction}>
              <input type="hidden" name="requestId" value={requestId} />
              <input type="hidden" name="bookingId" value={id} />
              <PayMethodPicker defaultMethod={p ? String(p.method) : undefined} defaultChannel={instr.channel} />
              <Submit>{t("pay.start")}</Submit>
            </Form>
            <p className="small muted mb-0 mt-3 inline-flex items-center gap-1">
              <ShieldCheck className="size-4" aria-hidden="true" />
              {test ? t("pay.testNote") : t("pay.secureNote")}
            </p>
          </Panel>
        </>
      )}
    </div>
  );
}

function methodLabel(method: string, instr: Record<string, string>): string {
  const base = t(`pay.methods.${method}`);
  return instr.channel ? `${base} · ${t(`pay.channels.${instr.channel}`)}` : base;
}

function groupDigits(v: string): string {
  return v.replace(/(\d{4})(?=\d)/g, "$1 ");
}
