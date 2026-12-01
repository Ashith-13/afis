import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import API from "@/api/axiosConfig";

interface PaymentRow {
  _id: string;
  status: "created" | "authorized" | "captured" | "failed";
  mode: "test" | "live";
  amountPaise: number;
  providerOrderId: string;
  receiptNumber?: string;
  failureReason?: string;
  confirmedBy?: string;
}
interface PaymentConfig {
  available: boolean;
  mode: "test" | "live" | null;
  keyId?: string;
  allowedBookingStatuses: string[];
  note: string;
}

declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => { open: () => void } }
}

const inr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

const errMessage = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Please try again";

/** Downloads an authorised document through the API (the auth header cannot ride on a plain link). */
async function download(path: string, fallbackName: string) {
  const res = await API.get(path, { responseType: "blob" });
  const disposition = String(res.headers["content-disposition"] || "");
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] || fallbackName;
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load the payment provider's checkout."));
    document.body.appendChild(script);
  });
}

export function BookingPaymentsPanel({ bookingId, bookingRef, status, hasDelivery, onChanged }: {
  bookingId: string;
  bookingRef: string;
  status: string;
  hasDelivery: boolean;
  onChanged?: () => void;
}) {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await API.get(`/payments/bookings/${bookingId}`);
      setPayments(data.data.payments);
      setConfig(data.data.config);
    } catch {
      setPayments([]);
    }
  }, [bookingId]);

  useEffect(() => { load(); }, [load]);

  const captured = payments.find(p => p.status === "captured");
  const latest = payments[0];
  const payable = config && config.allowedBookingStatuses.includes(status) && !captured;

  const pay = async () => {
    setBusy(true);
    try {
      const { data } = await API.post(`/payments/bookings/${bookingId}/orders`, {}, {
        headers: { "Idempotency-Key": `pay-${bookingId}-${Date.now()}` },
      });
      const payment: PaymentRow = data.data.payment;
      await loadCheckout();
      const checkout = new window.Razorpay!({
        key: config!.keyId,
        order_id: payment.providerOrderId,
        amount: payment.amountPaise,
        currency: "INR",
        name: "AFIS freight booking",
        description: `${bookingRef}${payment.mode === "test" ? " (sandbox test payment)" : ""}`,
        handler: async (resp: Record<string, string>) => {
          try {
            const { data: v } = await API.post(`/payments/${payment._id}/verify`, resp);
            toast.success(v.message);
          } catch (e) {
            toast.error("Payment verification failed", { description: errMessage(e) });
          } finally {
            await load();
            onChanged?.();
          }
        },
      });
      checkout.open();
    } catch (e) {
      toast.error("Payment could not be started", { description: errMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const describe = (p: PaymentRow) => {
    const sandbox = p.mode === "test" ? " (sandbox, no real money)" : "";
    if (p.status === "captured") return `Paid ${inr(p.amountPaise)}${sandbox}: confirmed by the payment provider`;
    if (p.status === "authorized") return `${inr(p.amountPaise)}${sandbox}: waiting for the provider to confirm`;
    if (p.status === "failed") return `Payment failed${p.failureReason ? `: ${p.failureReason}` : ""}`;
    return `Payment of ${inr(p.amountPaise)}${sandbox} started, not completed`;
  };

  return (
    <div className="pt-3 border-t border-border/40 space-y-2 text-xs">
      <h4 className="font-semibold uppercase tracking-wider text-muted-foreground">Payment &amp; documents</h4>
      {latest && <p className="text-muted-foreground">{describe(captured || latest)}</p>}
      {payable && (config!.available ? (
        <Button size="sm" className="h-8 text-xs w-full" disabled={busy} onClick={pay}>
          {config!.mode === "test" ? "Pay (sandbox test mode)" : "Pay"}
        </Button>
      ) : (
        <p className="text-muted-foreground">{config!.note}</p>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="h-7 text-xs"
          onClick={() => download(`/documents/bookings/${bookingId}/booking-summary`, `${bookingRef}-summary.html`).catch(e => toast.error("Download failed", { description: errMessage(e) }))}>
          Booking summary
        </Button>
        {hasDelivery && (
          <Button size="sm" variant="outline" className="h-7 text-xs"
            onClick={() => download(`/documents/bookings/${bookingId}/delivery-record`, `${bookingRef}-delivery.html`).catch(e => toast.error("Download failed", { description: errMessage(e) }))}>
            Delivery record
          </Button>
        )}
        {captured && (
          <Button size="sm" variant="outline" className="h-7 text-xs"
            onClick={() => download(`/documents/payments/${captured._id}/receipt`, `${captured.receiptNumber}.html`).catch(e => toast.error("Download failed", { description: errMessage(e) }))}>
            {captured.mode === "test" ? "Sandbox receipt" : "Receipt"}
          </Button>
        )}
      </div>
    </div>
  );
}
