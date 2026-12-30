"use client";

import { Suspense, useEffect, useState, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { OrderConfirmation } from "@/components/orders/OrderConfirmation";
import Link from "next/link";
import { useCartSummary } from "@/contexts/CartProvider";
import { checkoutConfirmationState, confirmationPollDelay } from "@/lib/checkout-confirmation";
import { fetchCheckoutOrder, type CheckoutOrderFetchResult } from "@/lib/checkout-order-request";
import { sendGa4Event } from "@/components/analytics/GoogleAnalytics";
import { trackMetaPixel } from "@/components/analytics/MetaPixel";
import { submitRazorpayConfirmation } from "@/lib/razorpay-confirm-client";

type OrderSummary = {
  id: string;
  display_id?: number | string;
  status?: string;
  payment_status?: string;
  is_draft_order?: boolean;
  total?: number;
  display_totals?: { grandTotal?: number; itemsSubtotal?: number; shipping?: number; tax?: number; coinDiscount?: number; oweg10Discount?: number; promoDiscount?: number };
  tax_total?: number;
  currency_code?: string;
  items?: Array<{
    id: string;
    title: string;
    quantity: number;
    unit_price?: number;
    total: number;
    thumbnail?: string;
    variant_title?: string;
    variant_id?: string;
    product_id?: string;
    product?: { id?: string } | null;
    variant?: { product_id?: string; product?: { id?: string } | null } | null;
    variant_sku?: string;
  }>;
  shipping_address?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

function resolveOrderTotalRupees(order: OrderSummary | null): number | undefined {
  const total = order?.display_totals?.grandTotal ?? order?.total;
  return typeof total === "number" && total >= 0 ? total : undefined;
}

function OrderSuccessPageInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { refresh: refreshCart } = useCartSummary();
  const orderId = params.get("orderId") || "";
  const isConfirmingFlow = params.get("confirming") === "1";
  const isCodCheckout = params.get("cod") === "1";
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState(false);
  const [autoPollingStarted, setAutoPollingStarted] = useState(false);
  const [initialOrderChecked, setInitialOrderChecked] = useState(false);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const [confirmFailReason, setConfirmFailReason] = useState<string | null>(null);
  const [verifiedConfirmation, setVerifiedConfirmation] = useState<{ id: string; state: "confirmed" | "payment_received" } | null>(null);
  const serverConfirmation = verifiedConfirmation?.id === orderId ? verifiedConfirmation.state : undefined;
  const confirmedByResponse = serverConfirmation === "confirmed";
  const pollAttempts = useRef(0);
  const pollNow = useRef<(() => void) | null>(null);
  const consecutiveNotFound = useRef(0);
  const clearedCartRef = useRef(false);
  const confirmStartedRef = useRef(false);
  const inFlightOrders = useRef(new Map<string, Promise<FetchOrderResult>>());
  const orderRequests = useRef(new Set<AbortController>());
  const requestGeneration = useRef(0);
  const maxPollAttempts = 30;

  async function confirmCodOrder(refId: string) {
    const res = await fetch("/api/checkout/cod", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ medusaOrderId: refId }),
    });
    if (res.status === 409) {
      const issue = await res.json().catch(() => ({}));
      setConfirmFailed(true);
      setConfirmFailReason(issue.error || "This item is out of stock. Please review your cart.");
      setPolling(false);
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { medusaOrderId?: string };
    return data.medusaOrderId || refId;
  }

  type FetchOrderResult = CheckoutOrderFetchResult<OrderSummary>;

  async function fetchOrder(targetId: string = orderId, statusOnly = false): Promise<FetchOrderResult> {
    if (!targetId) return { order: null, notFound: false };
    const key = `${targetId}:${statusOnly ? "status" : "summary"}`;
    const existing = inFlightOrders.current.get(key);
    if (existing) return existing;
    setLoading(true);
    const controller = new AbortController();
    orderRequests.current.add(controller);
    const generation = requestGeneration.current;
    let request!: Promise<FetchOrderResult>;
    request = (async (): Promise<FetchOrderResult> => {
      try {
        const result = await fetchCheckoutOrder<OrderSummary>(targetId, statusOnly, controller);
        if (generation !== requestGeneration.current) return { order: null, notFound: false, cancelled: true };
        if (result.authRequired) { setAuthRequired(true); setPolling(false); }
        return result;
      } catch (err) {
        console.error("fetchOrder error", err);
        return { order: null, notFound: false };
      } finally {
        orderRequests.current.delete(controller);
        if (inFlightOrders.current.get(key) === request) inFlightOrders.current.delete(key);
        if (generation === requestGeneration.current) setLoading(inFlightOrders.current.size > 0);
      }
    })();
    inFlightOrders.current.set(key, request);
    return request;
  }

  function applyReceipt(receipt: OrderSummary) {
    setOrder(previous => {
      const current = checkoutConfirmationState(previous);
      const incoming = checkoutConfirmationState(receipt);
      // A receipt request started earlier can finish after a terminal status read.
      if (previous?.id === receipt.id && !incoming.cancelled &&
          (current.cancelled || (current.complete && !incoming.complete))) {
        return { ...receipt, ...previous, metadata: { ...receipt.metadata, ...previous.metadata } };
      }
      return receipt;
    });
  }

  function stopPollingWithFailure(reason: string) {
    setPolling(false);
    setConfirmFailed(true);
    setConfirmFailReason(reason);
  }

  useEffect(() => {
    setOrder(null);
    setVerifiedConfirmation(previous => previous?.id === orderId ? previous : null);
    setAuthRequired(false);
    setInitialOrderChecked(false);
    setAutoPollingStarted(false);
    setPolling(false);
    setConfirmFailed(false);
    setConfirmFailReason(null);
    pollAttempts.current = 0;
    consecutiveNotFound.current = 0;
    confirmStartedRef.current = false;
    clearedCartRef.current = false;
    const requests = orderRequests.current;
    const inFlight = inFlightOrders.current;
    return () => {
      requestGeneration.current += 1;
      for (const request of requests) request.abort();
      requests.clear();
      inFlight.clear();
    };
  }, [orderId]);

  useEffect(() => {
    if (!orderId || !isConfirmingFlow || !isCodCheckout) return;
    let cancelled = false;

    (async () => {
      try {
        const finalId = await confirmCodOrder(orderId);
        if (cancelled || !finalId || finalId === orderId) return;
        router.replace(`/order/success?orderId=${encodeURIComponent(finalId)}&confirming=1&cod=1`);
      } catch (err) {
        console.error("cod background confirm failed", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orderId, isConfirmingFlow, isCodCheckout, router]);

  function followPlacedOrder(finalId: string) {
    try {
      const checkoutItem = sessionStorage.getItem(`oweg_checkout_item:${orderId}`);
      if (checkoutItem) {
        sessionStorage.setItem(`oweg_checkout_item:${finalId}`, checkoutItem);
        sessionStorage.removeItem(`oweg_checkout_item:${orderId}`);
      }
    } catch { /* Order status remains available when storage is disabled. */ }
    router.replace(`/order/success?orderId=${encodeURIComponent(finalId)}&confirming=1`);
  }

  // Razorpay: await confirm (from session handoff) and replace URL with placed order id.
  useEffect(() => {
    if (!orderId || !isConfirmingFlow || isCodCheckout) return;
    if (confirmedByResponse) return;
    if (confirmStartedRef.current) return;
    confirmStartedRef.current = true;
    let cancelled = false;

    (async () => {
      type PendingRzpConfirm = {
        medusaOrderId?: string;
        finalOrderId?: string;
        razorpay_payment_id?: string;
        razorpay_order_id?: string;
        razorpay_signature?: string;
        amount_minor?: number;
        currency?: string;
        at?: number;
      };
      let pending: PendingRzpConfirm | null = null;

      try {
        const raw = sessionStorage.getItem("oweg_pending_rzp_confirm");
        if (raw) pending = JSON.parse(raw) as PendingRzpConfirm;
      } catch {
        pending = null;
      }

      // Stale handoff (>15 min) — ignore payload but keep reconcile.
      if (pending?.at && Date.now() - pending.at > 15 * 60 * 1000) {
        pending = null;
        try {
          sessionStorage.removeItem("oweg_pending_rzp_confirm");
        } catch {
          /* ignore */
        }
      }

      try {
        if (pending?.finalOrderId && pending.finalOrderId !== orderId) {
          if (!cancelled) {
            try {
              sessionStorage.removeItem("oweg_pending_rzp_confirm");
            } catch {
              /* ignore */
            }
            followPlacedOrder(pending.finalOrderId);
          }
          return;
        }

        if (
          pending?.medusaOrderId === orderId &&
          pending.razorpay_payment_id &&
          pending.razorpay_order_id &&
          pending.razorpay_signature
        ) {
          const { ok, status, data: confirmData } = await submitRazorpayConfirmation({
            medusaOrderId: pending.medusaOrderId,
            razorpay_payment_id: pending.razorpay_payment_id,
            razorpay_order_id: pending.razorpay_order_id,
            razorpay_signature: pending.razorpay_signature,
            amount_minor: pending.amount_minor,
            currency: pending.currency,
          });
          if (cancelled) return;
          try {
            sessionStorage.removeItem("oweg_pending_rzp_confirm");
          } catch {
            /* ignore */
          }

          if (status === 404 || confirmData.error === "order_not_found") {
            // Attempt recover before showing "no longer available" — dismiss race
            // may have tombstoned the draft while Razorpay already captured.
            try {
              const recoverRes = await fetch("/api/checkout/razorpay/recover", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  medusaOrderId: pending.medusaOrderId || orderId,
                  razorpay_payment_id: pending.razorpay_payment_id,
                  razorpay_order_id: pending.razorpay_order_id,
                  razorpay_signature: pending.razorpay_signature,
                  amount_minor: pending.amount_minor,
                  currency: pending.currency,
                }),
              });
              const recoverData = (await recoverRes.json().catch(() => ({}))) as {
                ok?: boolean;
                orderId?: string;
                error?: string;
              };
              if (!cancelled && recoverRes.ok && recoverData.ok && recoverData.orderId) {
                followPlacedOrder(recoverData.orderId);
                return;
              }
              if (!cancelled && recoverData.error === "orphan_capture") {
                stopPollingWithFailure(
                  "Payment was received but we could not attach it to an order automatically. Contact support with your payment reference — you will not be charged twice."
                );
                return;
              }
            } catch (recoverErr) {
              console.error("success recover failed", recoverErr);
            }
            if (!cancelled) {
              stopPollingWithFailure(
                "This order is no longer available. It may have been cancelled before payment finished confirming."
              );
            }
            return;
          }

          if (status === 502 && confirmData.error === "orphan_capture") {
            stopPollingWithFailure(
              "Payment was received but we could not attach it to an order automatically. Contact support with your payment reference — you will not be charged twice."
            );
            return;
          }

          const finalId = confirmData.orderId || confirmData.medusaOrderId || orderId;
          const confirmed = ok && confirmData.confirmation === "confirmed";
          if (confirmed || ((ok || status === 503) && confirmData.confirmation === "payment_received")) {
            setVerifiedConfirmation({ id: finalId, state: confirmed ? "confirmed" : "payment_received" });
          }
          if (confirmed) {
            setPolling(false);
            setConfirmFailed(false);
          }
          if (finalId && finalId !== orderId) {
            followPlacedOrder(finalId);
            return;
          }
          if (confirmed) {
            // Fetch receipt details separately. A pending receipt never blocks the confirmed heading.
            await inFlightOrders.current.get(`${orderId}:summary`);
            if (cancelled) return;
            const { order: receipt } = await fetchOrder();
            if (!cancelled && receipt) applyReceipt(receipt);
            return;
          }
          if (confirmData.confirmation === "payment_received") return;
        } else {
          const reconcileRes = await fetch("/api/checkout/razorpay/reconcile", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ medusaOrderId: orderId }),
          });
          const reconciled = await reconcileRes.json().catch(() => ({})) as { orderId?: string; medusaOrderId?: string };
          const finalId = reconciled.orderId || reconciled.medusaOrderId;
          if (!cancelled && reconcileRes.ok && finalId && finalId !== orderId) {
            followPlacedOrder(finalId);
            return;
          }
        }

        if (!cancelled) {
          const { order: o, notFound } = await fetchOrder();
          if (o) applyReceipt(o);
          if (notFound) {
            consecutiveNotFound.current += 1;
          }
        }
      } catch (err) {
        console.error("razorpay confirm/reconcile failed", err);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, isConfirmingFlow, isCodCheckout, router]);


  useEffect(() => {
    if (!orderId) return;
    let mounted = true;
    (async () => {
      const { order: o, notFound, cancelled, authRequired: needsAuth } = await fetchOrder();
      if (!mounted || cancelled || needsAuth) return;
      if (o) {
        applyReceipt(o);
        const state = checkoutConfirmationState(o);
        if (state.complete || state.cancelled) setPolling(false);
      }
      if (notFound) consecutiveNotFound.current += 1;
      if (!o && !notFound && !(isConfirmingFlow && !isCodCheckout)) {
        setAutoPollingStarted(true);
        setPolling(true);
      }
      if (!o && notFound && !isConfirmingFlow) {
        stopPollingWithFailure(notFound
          ? "We couldn't find this order. Check My Orders or contact support with your order reference."
          : "We couldn't load your order details. Please check your connection and try checking the order status again.");
      }
      setInitialOrderChecked(true);
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  useEffect(() => {
    if (!orderId || authRequired || confirmedByResponse) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let checking = false;
    let lastCheckAt = -Infinity;
    const generation = requestGeneration.current;

    function schedule(delay: number) {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!cancelled && !checking && document.visibilityState !== "hidden") {
        timer = setTimeout(() => { void tick(); }, delay);
      }
    }

    async function tick() {
      timer = null;
      if (cancelled || checking || document.visibilityState === "hidden") return;
      checking = true;
      lastCheckAt = performance.now();
      pollAttempts.current += 1;
      const { order: latest, notFound } = await fetchOrder(orderId, true);
      checking = false;
      if (cancelled) return;

      if (notFound) {
        consecutiveNotFound.current += 1;
      } else if (latest) {
        consecutiveNotFound.current = 0;
        const state = checkoutConfirmationState(latest);
        setOrder(previous => {
          const current = checkoutConfirmationState(previous);
          if (!state.cancelled && (current.cancelled || (current.complete && !state.complete))) return previous;
          return { ...previous, ...latest, metadata: { ...previous?.metadata, ...latest.metadata } };
        });
        if (state.complete || state.cancelled) {
          setPolling(false);
          setConfirmFailed(false);
          await inFlightOrders.current.get(`${orderId}:summary`);
          if (generation !== requestGeneration.current) return;
          const details = await fetchOrder();
          if (generation === requestGeneration.current && details.order) applyReceipt(details.order);
          return;
        }
      }

      if (
        pollAttempts.current >= maxPollAttempts
      ) {
        stopPollingWithFailure(
          consecutiveNotFound.current > 0
            ? "We couldn't find this order anymore. If you paid, check My Orders — your payment may still have gone through under a different reference."
            : "Confirmation is taking longer than expected. Check My Orders or contact support with your order reference."
        );
        return;
      }

      schedule(confirmationPollDelay(pollAttempts.current));
    }

    const checkSoon = () => schedule(Math.max(0, confirmationPollDelay(0) - (performance.now() - lastCheckAt)));
    if (polling) {
      pollAttempts.current = 0;
      pollNow.current = checkSoon;
      schedule(confirmationPollDelay(0));
      document.addEventListener("visibilitychange", checkSoon);
    }

    return () => {
      cancelled = true;
      if (pollNow.current === checkSoon) pollNow.current = null;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkSoon);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling, orderId, authRequired, confirmedByResponse]);

  const metadataStatus =
    typeof order?.metadata?.razorpay_payment_status === "string"
      ? order.metadata?.razorpay_payment_status
      : undefined;
  const rawPaymentStatus =
    metadataStatus || (typeof order?.payment_status === "string" ? order.payment_status : undefined);
  const orderPaymentMethod =
    typeof order?.metadata?.payment_method === "string"
      ? (order.metadata.payment_method as string)
      : undefined;
  const confirmation = checkoutConfirmationState(order);
  const isCod = confirmation.cod || (!order && isCodCheckout);
  const codStatus =
    typeof order?.metadata?.cod_status === "string" ? order.metadata.cod_status : undefined;
  const isCodPending = isCod && codStatus !== "confirmed" && !confirmFailed;
  // The server writes pending_recording only after validating the capture.
  const isPaidOnline = confirmation.paid || metadataStatus === "pending_recording" || serverConfirmation !== undefined;
  const isOrderComplete = confirmation.complete || (confirmedByResponse && !confirmation.cancelled);
  const isPaid = confirmation.complete;
  const statusMessage = confirmation.cancelled ? "This order was cancelled. Check its details for the latest payment or refund status."
    : isPaidOnline && !isOrderComplete && order?.metadata?.checkout_stock_pending === true
    ? "Payment received. We are checking stock for your order. Please do not pay again."
    : confirmFailed && !isOrderComplete
    ? confirmFailReason || "We couldn't confirm this order."
    : isCodPending
      ? "We're confirming your order. This usually takes a few seconds."
      : isCod
        ? "Your order is confirmed. Pay when your order arrives."
        : isPaidOnline && !isOrderComplete
          ? "Payment received. We’re finishing your order confirmation; please don’t pay again."
        : isPaidOnline
          ? "Your payment is confirmed. We'll share updates on your order."
          : rawPaymentStatus
            ? "We’re checking your payment with Razorpay. Your order details will update automatically."
            : "We’re checking your payment. Your order details will update automatically.";

  const orderMode =
    typeof order?.metadata?.mode === "string" ? (order.metadata.mode as string) : undefined;

  useEffect(() => {
    const shouldClear = isPaid && initialOrderChecked;
    if (!shouldClear || clearedCartRef.current) return;
    clearedCartRef.current = true;
    if (orderMode === "buy_now") {
      if (typeof window !== "undefined") {
        const key = `oweg_checkout_item:${orderId}`;
        const purchased = sessionStorage.getItem(key);
        if (purchased && localStorage.getItem("buy_now_item") === purchased) localStorage.removeItem("buy_now_item");
        sessionStorage.removeItem(key);
      }
      return;
    }

    const clearCart = async () => {
      try {
        const guestCartId =
          typeof window !== "undefined" ? localStorage.getItem("guest_cart_id") : null;
        const response = await fetch("/api/medusa/cart/clear", {
          method: "POST",
          credentials: "include",
          headers: {
            "content-type": "application/json",
            ...(guestCartId ? { "x-guest-cart-id": guestCartId } : {}),
          },
          body: JSON.stringify({ orderId }),
        });
        const result = await response.json();
        if (response.ok && result.cleared) {
          if (localStorage.getItem("guest_cart_id") === result.clearedCartId) localStorage.removeItem("guest_cart_id");
          await refreshCart();
        }
      } catch (err) {
        console.warn("Failed to clear cart after order", err);
      }
    };

    void clearCart();
  }, [isPaid, initialOrderChecked, orderMode, orderPaymentMethod, orderId, refreshCart]);

  useEffect(() => {
    if (!orderId || isCod || confirmFailed || authRequired || confirmation.cancelled) return;
    // On Razorpay return the lightweight status read can run while the receipt loads.
    if (!initialOrderChecked && !(isConfirmingFlow && !isCodCheckout)) return;
    if (isOrderComplete || polling || autoPollingStarted) return;
    setAutoPollingStarted(true);
    setPolling(true);
  }, [
    authRequired,
    autoPollingStarted,
    confirmFailed,
    initialOrderChecked,
    isCod,
    isCodCheckout,
    confirmation.cancelled,
    isConfirmingFlow,
    isOrderComplete,
    orderId,
    polling,
  ]);

  useEffect(() => {
    if (!orderId || !isCodPending || isOrderComplete || confirmation.cancelled || confirmFailed || authRequired) return;
    if (!initialOrderChecked) return;
    if (polling || autoPollingStarted) return;
    setAutoPollingStarted(true);
    setPolling(true);
  }, [
    authRequired,
    autoPollingStarted,
    confirmFailed,
    initialOrderChecked,
    isCodPending,
    isOrderComplete,
    confirmation.cancelled,
    isConfirmingFlow,
    orderId,
    polling,
  ]);

  const totalRupees = resolveOrderTotalRupees(order);
  useEffect(() => {
    if (order?.id === orderId && !authRequired) trackPurchase(order, totalRupees);
  }, [order, orderId, authRequired, totalRupees]);

  useEffect(() => {
    if (!isOrderComplete || !order?.id || !order.items?.length) return;
    const eventKey = `oweg-ga4-purchase:${order.id}`;
    let gaAlreadySent = false;
    try {
      gaAlreadySent = Boolean(sessionStorage.getItem(eventKey));
    } catch {
      // GA4 also de-duplicates purchase events by transaction_id.
    }
    const rawItems = order.items
      .filter(item => typeof item.title === "string" && item.title.trim())
      .map(item => {
        const quantity = Math.max(1, Number(item.quantity) || 1);
        const lineTotal = Number(item.total);
        const unitPrice = Number(item.unit_price);
        return {
          item_id: item.variant_id || item.id,
          item_name: item.title.trim(),
          ...(item.variant_title ? { item_variant: item.variant_title } : {}),
          price: Number.isFinite(unitPrice) ? unitPrice : Number.isFinite(lineTotal) ? lineTotal / quantity : 0,
          quantity,
        };
      });
    if (!rawItems.length) return;
    const grossTotal = Number(order.display_totals?.grandTotal ?? order.total);
    const shipping = Number(order.display_totals?.shipping || 0);
    const tax = Number(order.tax_total || order.display_totals?.tax || 0);
    const grossItemsValue = rawItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const fallbackItemsValue = rawItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const value = Math.round((Number.isFinite(grossTotal) ? Math.max(0, grossTotal - shipping - tax) : fallbackItemsValue) * 100) / 100;
    const discountFactor = grossItemsValue > 0 ? value / grossItemsValue : 1;
    const items = rawItems.map(item => ({ ...item, price: Math.round(item.price * discountFactor * 100) / 100 }));
    const currency = (order.currency_code || "INR").toUpperCase();
    if (!gaAlreadySent) {
      try {
        sessionStorage.setItem(eventKey, "sent");
      } catch {
        // transaction_id still protects against duplicate purchase reporting.
      }
      sendGa4Event("purchase", {
        transaction_id: order.id,
        value,
        currency,
        shipping,
        tax,
        items,
      });
    }
    if (totalRupees !== undefined) {
      const metaKey = `oweg-meta-pixel-purchase:${order.id}`;
      try {
        if (sessionStorage.getItem(metaKey)) return;
        sessionStorage.setItem(metaKey, "sent");
      } catch {
        // Meta's event ID also de-duplicates retries for this order.
      }
      const contentIds = order.items
        .map(item => item.product_id ?? item.product?.id ?? item.variant?.product_id ?? item.variant?.product?.id)
        .filter((id): id is string => typeof id === "string" && !!id);
      trackMetaPixel("Purchase", {
        value: totalRupees,
        currency: "INR",
        content_type: "product",
        ...(contentIds.length ? { content_ids: [...new Set(contentIds)] } : {}),
      }, order.id);
    }
  }, [isOrderComplete, order]);
  // Do not invent wallet rewards from the order total; the ledger owns eligibility.
  const coinsEarned = null;

  if (authRequired) return <div className="min-h-[75vh] bg-slate-50 px-4 py-10"><section className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"><h1 className="text-2xl font-semibold text-slate-900">Sign in to view your order</h1><p className="mt-3 text-sm leading-6 text-slate-600">Your session has expired. Sign in with the account used at checkout to see your order and payment status.</p><p className="mt-3 text-sm text-slate-600">You do not need to make another payment.</p><Link className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--oweg-green)] px-5 py-3 font-medium text-[var(--oweg-ink)]" href={`/login?redirect=${encodeURIComponent(`/order/success?${params.toString()}`)}`}>Sign in to view order</Link><p className="mt-5 break-all font-mono text-xs text-slate-500">Order reference: {orderId}</p></section></div>;

  return <OrderConfirmation key={orderId}
    order={order} orderId={orderId} complete={isOrderComplete} failed={(!isOrderComplete && confirmFailed) || confirmation.cancelled || !orderId}
    cod={isCod} paymentReceived={isPaidOnline && !isCod && !confirmation.cancelled} message={orderId ? statusMessage : "Open My Orders to find your purchases and their latest status."} total={totalRupees} coins={coinsEarned}
    loading={loading}
    onRefresh={() => {
      consecutiveNotFound.current = 0;
      setConfirmFailed(false);
      if (pollNow.current) pollNow.current();
      else setPolling(true);
    }}
  />;
}

export default function OrderSuccessPage() {
  return <Suspense fallback={<div className="flex min-h-[75vh] items-center justify-center bg-slate-50" role="status"><Loader2 className="h-8 w-8 motion-safe:animate-spin text-[var(--oweg-green-dark)]" aria-hidden /><span className="sr-only">Loading your order</span></div>}><OrderSuccessPageInner /></Suspense>;
}
