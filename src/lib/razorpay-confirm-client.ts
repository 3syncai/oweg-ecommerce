type ConfirmRequest = {
  medusaOrderId: string;
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
  amount_minor?: number;
  currency?: string;
};

type ConfirmResponse = {
  orderId?: string;
  medusaOrderId?: string;
  error?: string;
  confirmation?: "confirmed" | "payment_received";
};

let latest: { key: string; until: number; result: Promise<{ ok: boolean; status: number; data: ConfirmResponse }> } | undefined;

/** Checkout and its landing page share the same submission within this tab. */
export function submitRazorpayConfirmation(input: ConfirmRequest) {
  const key = JSON.stringify(input);
  if (latest?.key === key && latest.until > Date.now()) return latest.result;
  const result = fetch("/api/checkout/razorpay/confirm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    keepalive: true,
    body: key,
  }).then(async response => ({
    ok: response.ok,
    status: response.status,
    data: (await response.json().catch(() => ({}))) as ConfirmResponse,
  })).finally(() => {
    if (latest?.result === result) latest.until = Date.now() + 60_000;
  });
  latest = { key, until: Infinity, result };
  return result;
}
