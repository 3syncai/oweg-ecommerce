"use client";

import BrandLoader from "@/components/ui/BrandLoader";
import { ArrowDown, ChevronDown, Coins, CreditCard, Link2, LockKeyhole, MapPin, ShoppingBag, TicketPercent, type LucideIcon } from "lucide-react";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hasDeliveryPincode, useDeliveryLocation } from "@/contexts/DeliveryLocationProvider";
import type { CustomerAddress } from "@/hooks/useAccountAddresses";
import { useAuth } from "@/contexts/AuthProvider";
import { useOnlineStatus, useSlowPending } from "@/hooks/useOnlineStatus";
import CustomerLoginModal from "@/components/auth/CustomerLoginModal";
import { calculateOweg10Discount, OWEG10_CODE } from "@/lib/oweg10-shared";
import {
  loadRazorpayScript,
  openRazorpayCheckout,
  type RazorpaySuccessResponse,
} from "@/lib/razorpay-client";
import { warmRazorpayCheckout } from "@/lib/razorpay-warmup";
import { submitRazorpayConfirmation } from "@/lib/razorpay-confirm-client";
import {
  clearStaleBuyNowSnapshot,
  getCheckoutFailedPath,
  getCheckoutSuccessPath,
} from "@/lib/checkout-redirects";
import { calculateStatewiseShipping } from "@/lib/shipping-rules";
import { eligibleCoinDiscount, productCoins, PURCHASE_COIN_RATE } from "@/lib/wallet-policy";
import { findMatchingCustomerAddress } from "@/lib/customer-address-dedupe";
import styles from "@/components/shopping/Shopping.module.css";
import { cartVariantLabel } from "@/lib/cart-variant-label";
import { trackMetaEvent } from "@/components/analytics/MetaPixel";

type CartItem = {
  id: string;
  title: string;
  variant_title?: string;
  quantity: number;
  unit_price: number;
  thumbnail?: string;
  product_id?: string;
  variant_id?: string;
  variant_sku?: string;
  variant?: { product_id?: string; id?: string; sku?: string } | null;
};

type CartResponse = {
  cart?: {
    id: string;
    region_id?: string;
    currency_code?: string;
    total?: number;
    shipping_total?: number;
    items?: CartItem[];
  };
};

type DraftOrderResponse = {
  medusaOrderId: string;
  total: number;
  currency_code: string;
  cartId: string;
  razorpay?: {
    orderId: string;
    key: string;
    amount: number;
    currency: string;
  };
  codConfirmed?: boolean;
  codFast?: boolean;
};

const DRAFT_WARMUP_TTL_MS = 3 * 60 * 1000;

type DraftWarmupEntry = {
  fingerprint: string;
  draft: DraftOrderResponse;
  payableRupees: number;
  at: number;
};

function buildCheckoutWarmupFingerprint(input: {
  paymentMethod: string;
  customerId?: string;
  shipping: {
    email?: string;
    firstName?: string;
    lastName?: string;
    address1?: string;
    address2?: string;
    city?: string;
    postalCode?: string;
    phone?: string;
    state?: string;
    countryCode?: string;
  };
  billingSame: boolean;
  billing: {
    email?: string;
    firstName?: string;
    lastName?: string;
    address1?: string;
    address2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    phone?: string;
  };
  referralCode: string;
  customerAffiliateCode?: string;
  coinDiscount: number;
  oweg10Applied: boolean;
  oweg10CanApply: boolean;
  promoCode: string | null;
  promoDiscount: number;
  payableTotal: number;
  cartId?: string;
  cartItems?: Array<{ id?: string; quantity?: number; unit_price?: number }>;
  isBuyNow: boolean;
  buyNowVariantId?: string;
  buyNowQty?: number;
  buyNowPrice?: string;
  buyNowSellerSelected?: boolean;
}): string {
  return JSON.stringify({
    pm: input.paymentMethod,
    customerId: input.customerId,
    sh: {
      email: input.shipping.email?.trim(),
      firstName: input.shipping.firstName?.trim(),
      lastName: input.shipping.lastName?.trim(),
      address1: input.shipping.address1?.trim(),
      address2: input.shipping.address2?.trim(),
      city: input.shipping.city?.trim(),
      postalCode: input.shipping.postalCode?.trim(),
      phone: input.shipping.phone?.trim(),
      state: input.shipping.state?.trim(),
      country: input.shipping.countryCode?.trim(),
    },
    bs: input.billingSame,
    bi: input.billingSame ? null : input.billing,
    ref: input.referralCode.trim(),
    customerAffiliateCode: input.customerAffiliateCode,
    coin: input.coinDiscount,
    o10: input.oweg10Applied && input.oweg10CanApply,
    promo: input.promoCode,
    promoAmt: Math.round(input.promoDiscount * 100) / 100,
    pay: Math.round(input.payableTotal * 100) / 100,
    cart: input.cartId,
    cartItems: input.cartItems?.map((item) => [item.id, item.quantity, item.unit_price]),
    bn: input.isBuyNow,
    bv: input.buyNowVariantId,
    bq: input.buyNowQty,
    bp: input.buyNowPrice,
    bSeller: input.buyNowSellerSelected,
  });
}

function savedAddressFields(address: CustomerAddress) {
  return {
    firstName: address.first_name || "",
    lastName: address.last_name || "",
    phone: address.phone || "",
    address1: address.address_1 || "",
    address2: address.address_2 || "",
    city: address.city || "",
    state: address.province || "",
    postalCode: address.postal_code?.trim() || "",
    countryCode: address.country_code || "IN",
  };
}

const RAZORPAY_SUCCESS = getCheckoutSuccessPath();
const RAZORPAY_FAILED = getCheckoutFailedPath();

const INR = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
});

const INDIAN_STATES_AND_UTS = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

function getStateSuggestions(queryValue: string): string[] {
  const query = queryValue.trim().toLowerCase();
  if (!query) return INDIAN_STATES_AND_UTS.slice(0, 12);

  const startsWith: string[] = [];
  const contains: string[] = [];

  for (const stateName of INDIAN_STATES_AND_UTS) {
    const lowered = stateName.toLowerCase();
    if (!lowered.includes(query)) continue;
    if (lowered.startsWith(query)) {
      startsWith.push(stateName);
    } else {
      contains.push(stateName);
    }
  }

  return [...startsWith, ...contains].slice(0, 12);
}


function CheckoutOption({ icon: Icon, title, hint, applied }: {
  icon: LucideIcon;
  title: string;
  hint: string;
  applied: boolean;
}) {
  return (
    <summary className={styles.checkoutOptionSummary}>
      <span className={styles.checkoutOptionIcon}><Icon size={20} aria-hidden /></span>
      <span className="min-w-0">
        <span className="block font-semibold">{title}{applied && " · Applied"}</span>
        <span className="mt-0.5 block break-words text-xs leading-5 text-[#52685e]" aria-live="polite">{hint}</span>
      </span>
      <ChevronDown size={18} className={styles.checkoutOptionArrow} aria-hidden />
    </summary>
  );
}

function CheckoutPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { customer, expiredCustomerId, expireSession, initializing: authInitializing } = useAuth();
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const { addresses, addressList, selectedAddress, addressReviewPending, pincode, place } = useDeliveryLocation();
  const isBuyNow = searchParams?.get("buyNow") === "1";
  const variantFromQuery =
    searchParams?.get("variant_id") ||
    searchParams?.get("variantId") ||
    searchParams?.get("variant") ||
    undefined;
  const qtyFromQuery = searchParams?.get("qty") || searchParams?.get("quantity") || undefined;
  const priceFromQuery = searchParams?.get("price");
  const sellerSelectedFromQuery = searchParams?.get("sellerSelected") === "1";
  const [guestCartId, setGuestCartId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartResponse["cart"] | null>(null);
  const [buyNowItem, setBuyNowItem] = useState<{
    variantId: string;
    sku?: string;
    quantity: number;
    title?: string;
    variantTitle?: string;
    thumbnail?: string;
    priceMinor?: number;
    sellerSelected?: boolean;
  } | null>(null);
  const [loadingCart, setLoadingCart] = useState(true);
  const [cartLoadError, setCartLoadError] = useState(false);
  const [cartRetry, setCartRetry] = useState(0);
  const cartSlow = useSlowPending(online && loadingCart);
  const [processing, setProcessing] = useState(false);
  const checkoutSlow = useSlowPending(processing);
  const [formError, setFormError] = useState("");
  const [paymentReceivedOverlay, setPaymentReceivedOverlay] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"razorpay" | "cod">("razorpay");
  const [oweg10Applied, setOweg10Applied] = useState(false);
  const [oweg10Status, setOweg10Status] = useState<{
    loading: boolean;
    canApply: boolean;
    consumed: boolean;
    pending: boolean;
  }>({
    loading: true,
    canApply: false,
    consumed: false,
    pending: false,
  });
  const [oweg10StatusCustomerId, setOweg10StatusCustomerId] = useState<string | null>(null);
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [promoApplied, setPromoApplied] = useState<{
    code: string;
    discountRupees: number;
    label: string;
  } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [couponOpen, setCouponOpen] = useState(false);
  const [promoValidating, setPromoValidating] = useState(false);
  const autoCheckoutNoticeShownRef = useRef(false);
  const draftWarmupRef = useRef<DraftWarmupEntry | null>(null);
  const draftWarmupInFlightRef = useRef<Promise<DraftOrderResponse | null> | null>(null);
  const draftWarmupStartedRef = useRef(false);
  const dismissCleanupRef = useRef<Promise<void> | null>(null);
  const holdReleaseInFlightRef = useRef<Promise<boolean> | null>(null);
  const holdReleaseOrderIdRef = useRef<string | null>(null);
  const unpaidWarmupOrderIdRef = useRef<string | null>(null);
  const checkoutPaidRef = useRef(false);
  const razorpayModalOpenRef = useRef(false);
  const checkoutSubmitInFlightRef = useRef(false);
  const checkoutFingerprintRef = useRef("");
  const createDraftOrderRef = useRef<(() => Promise<DraftOrderResponse>) | null>(null);

  const [referralCode, setReferralCode] = useState("");
  const [referralCodeApplied, setReferralCodeApplied] = useState(false); // Track if auto-applied
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralCheckedCustomerId, setReferralCheckedCustomerId] = useState<string | null>(null);
  const [referralValidating, setReferralValidating] = useState(false);
  const [referralAgentName, setReferralAgentName] = useState("");

  // Customer-affiliate (separate, customer-shared "?ref=" code) state
  const [affiliateCode, setAffiliateCode] = useState("");
  const [affiliateCodeApplied, setAffiliateCodeApplied] = useState(false);
  const [affiliateCodeCleared, setAffiliateCodeCleared] = useState(false);
  const [checkingLink, setCheckingLink] = useState(false);
  const [affiliateRequest, setAffiliateRequest] = useState<string | null>(null);
  const affiliateValidating = checkingLink || Boolean(affiliateRequest && customer?.id && !cartLoadError);
  const inboundRef = searchParams?.get("ref")?.trim().toUpperCase();
  const affiliateProducts = [...new Set((cart?.items || [])
    .map(item => item.product_id || item.variant?.product_id)
    .filter(Boolean))].sort().join(",");
  const affiliateVariant = isBuyNow ? cart?.items?.[0]?.variant_id : undefined;
  const [affiliateName, setAffiliateName] = useState("");
  const [affiliateError, setAffiliateError] = useState<string | null>(null);
  const [affiliateOpen, setAffiliateOpen] = useState(false);
  useEffect(() => {
    if (affiliateError) setAffiliateOpen(true);
  }, [affiliateError]);
  useEffect(() => {
    if (promoError) setCouponOpen(true);
  }, [promoError]);
  const customerAffiliateCode = affiliateCodeApplied ? affiliateCode : affiliateCodeCleared || affiliateError ? "" : undefined;

  // Auto-fetch partner code from database for logged in customers
  useEffect(() => {
    const customerId = customer?.id;
    let cancelled = false;
    const fetchReferralCode = async () => {
      if (!customerId) return;

      setReferralLoading(true);
      try {
        const res = await fetch('/api/store/referral-code', {
          headers: { 'x-customer-id': customerId },
          credentials: 'include',
        });

        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          if (data.referral_code) {
            setReferralCode(data.referral_code);
            setReferralCodeApplied(data.locked !== false);
            console.log('Auto-applied partner code:', data.referral_code);
          }
        }
      } catch (error) {
        console.error('Failed to fetch partner code:', error);
      } finally {
        if (!cancelled) {
          setReferralCheckedCustomerId(customerId);
          setReferralLoading(false);
        }
      }
    };

    fetchReferralCode();
    return () => { cancelled = true; };
  }, [customer?.id]);

  // Auto-route an inbound ?ref=CODE (from URL or persisted localStorage) to
  // the correct section:
  //   - Agent codes (sales executive, branch_admin, ASM, state_admin,
  //     affiliate_user) → Partner Code section. For logged-in customers we
  //     also lock the code on their profile so it survives the session.
  //   - Customer-shared affiliate codes → validate automatically once the cart is ready.
  // For logged-in users we wait for the customer's saved-referral lookup to
  // finish before routing. A locked partner code only blocks replacing the
  // partner referral. Customer affiliate codes use their own field.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (authInitializing) return;
    if (customer?.id && referralCheckedCustomerId !== customer.id) return;

    if (affiliateCodeCleared) {
      setCheckingLink(false);
      return;
    }
    let stored = "";
    try {
      stored = window.localStorage.getItem("oweg_affiliate_ref") || "";
    } catch {
      /* ignore */
    }
    const cookie = document.cookie.match(/(?:^|;\s*)oweg_affiliate_ref=([^;]*)/)?.[1] || "";
    const code = (inboundRef || stored || cookie).trim().toUpperCase();
    if (!code || code.length > 32) {
      if (code) setAffiliateError("This link has an invalid code. Ask for a new link or enter the code manually.");
      setCheckingLink(false);
      return;
    }

    let cancelled = false;
    setCheckingLink(true);
    setAffiliateRequest(null);
    setAffiliateCodeApplied(false);
    setAffiliateCode("");
    setAffiliateError(null);

    (async () => {
      try {
        const referralRes = await fetch(
          `/api/store/validate-referral?code=${encodeURIComponent(code)}`,
          { cache: "no-store" }
        );
        const referralData = await referralRes.json().catch(() => ({} as { valid?: boolean; agent_name?: string }));
        if (cancelled) return;

        if (referralData?.valid) {
          if (referralCodeApplied) return;
          // Agent partner code → populate the Partner Code section.
          setReferralCode(code);
          setReferralAgentName(referralData.agent_name || "");

          if (customer?.id) {
            try {
              const saveRes = await fetch("/api/store/save-referral", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ customer_id: customer.id, referral_code: code }),
              });
              if (cancelled) return;
              const saveData = await saveRes.json().catch(() => ({} as { existing_code?: string }));
              if (saveRes.ok) {
                setReferralCodeApplied(true);
                toast.success(
                  referralData.agent_name
                    ? `Partner Code applied: ${referralData.agent_name}`
                    : "Partner Code applied"
                );
              } else if (saveData?.existing_code) {
                // Customer already had a different locked code — surface that.
                setReferralCode(saveData.existing_code);
                setReferralCodeApplied(true);
              }
            } catch (saveErr) {
              console.warn("[checkout] save-referral failed", saveErr);
            }
          } else {
            // Guest checkout — lock the field visually so the code travels
            // with the order when they finish checkout.
            setReferralCodeApplied(true);
            toast.success(
              referralData.agent_name
                ? `Partner Code applied: ${referralData.agent_name}`
                : "Partner Code applied"
            );
          }

          // Clear the affiliate storage so the Affiliate Code section
          // doesn't also pick this same code up.
          try {
            window.localStorage.removeItem("oweg_affiliate_ref");
            document.cookie = "oweg_affiliate_ref=; Max-Age=0; path=/; SameSite=Lax";
          } catch {
            /* ignore */
          }
          return;
        }

      } catch (err) {
        console.warn("[checkout] inbound ref validation failed", err);
      } finally {
        if (!cancelled) setCheckingLink(false);
      }
      if (!cancelled) {
        setAffiliateCode(code);
        setAffiliateRequest(code);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authInitializing, customer?.id, referralCheckedCustomerId, inboundRef, affiliateCodeCleared]);

  useEffect(() => {
    let cancelled = false;

    if (!customer?.id) {
      setOweg10Applied(false);
      setOweg10StatusCustomerId(null);
      setOweg10Status({
        loading: false,
        canApply: false,
        consumed: false,
        pending: false,
      });
      return;
    }

    const loadOweg10Status = async () => {
      try {
        setOweg10StatusCustomerId(null);
        setOweg10Status((prev) => ({ ...prev, loading: true }));
        const res = await fetch("/api/store/oweg10/status", {
          cache: "no-store",
          credentials: "include",
        });
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !data?.isLoggedIn) throw new Error("Offer status unavailable");
        const canApply = Boolean(data.canApply);
        setOweg10StatusCustomerId(customer.id);
        setOweg10Status({
          loading: false,
          canApply,
          consumed: Boolean(data?.consumed),
          pending: Boolean(data?.pending),
        });
        if (!canApply) {
          setOweg10Applied(false);
        }
      } catch {
        if (cancelled) return;
        setOweg10StatusCustomerId(customer.id);
        setOweg10Status({
          loading: false,
          canApply: false,
          consumed: false,
          pending: false,
        });
        setOweg10Applied(false);
      }
    };

    void loadOweg10Status();

    return () => {
      cancelled = true;
    };
  }, [customer?.id]);

  const isOweg10StatusReady = !customer?.id || (oweg10StatusCustomerId === customer.id && !oweg10Status.loading);

  // Link and manual codes use the same checks. Never save a referral before
  // the signed-in customer's cart or Buy Now variant is known.
  useEffect(() => {
    const customerId = customer?.id;
    if (!affiliateRequest || !customerId || referralCheckedCustomerId !== customerId ||
        authInitializing || checkingLink || loadingCart || cartLoadError) return;
    const trimmed = affiliateRequest;
    const controller = new AbortController();
    const { signal } = controller;
    const apply = async () => {
      setAffiliateError(null);
      try {
        if (!affiliateProducts && !affiliateVariant) {
          setAffiliateError("Select a product before applying an affiliate code.");
          return;
        }
        const params = new URLSearchParams({ code: trimmed });
        if (affiliateProducts) params.set("product_ids", affiliateProducts);
        if (affiliateVariant) params.set("variant_id", affiliateVariant);
        const res = await fetch(
          `/api/customer-affiliate/validate?${params.toString()}`,
          { headers: { "x-customer-id": customerId }, signal, cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (signal.aborted) return;
        if (!res.ok || !data?.valid) {
          const message = data?.message || data?.error || "We couldn’t verify this affiliate code. Please try again.";
          setAffiliateError(message);
          toast.error(message);
          setAffiliateCodeApplied(false);
          return;
        }

        if (data.affiliate_customer_id === customerId) {
          setAffiliateError("You can't use your own affiliate code.");
          toast.error("You can't use your own affiliate code.");
          setAffiliateCodeApplied(false);
          return;
        }

        const tracked = await fetch("/api/customer-affiliate/track-referral", {
          method: "POST",
          signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refer_code: trimmed, referred_customer_id: customerId }),
        });
        const saved = await tracked.json().catch(() => null);
        if (signal.aborted) return;
        if (!tracked.ok || saved?.success !== true) {
          const message = typeof saved?.error === "string"
            ? saved.error : "Could not save the affiliate code. Please try again.";
          setAffiliateError(message);
          toast.error(message);
          return;
        }

        setAffiliateName(data.affiliate_name || "");
        setAffiliateCode(trimmed);
        setAffiliateCodeApplied(true);

        // The validate endpoint refuses any cart that contains a product the
        // customer has already used with this same code, so by the time we get
        // here every product in the cart is eligible. Nothing extra to flag.
        toast.success(
          data.affiliate_name
            ? `Affiliate Code applied (${data.affiliate_name})`
            : "Affiliate Code applied"
        );
      } catch (err) {
        if (signal.aborted) return;
        console.error(err);
        setAffiliateError("Could not validate affiliate code. Please try again.");
        toast.error("Error applying affiliate code.");
      } finally {
        if (!signal.aborted) setAffiliateRequest(null);
      }
    };
    void apply();
    return () => controller.abort();
  }, [affiliateRequest, customer?.id, referralCheckedCustomerId, authInitializing, checkingLink, loadingCart, cartLoadError, affiliateProducts, affiliateVariant]);

  const handleClearAffiliate = () => {
    setAffiliateRequest(null);
    setAffiliateCodeCleared(true);
    setAffiliateCode("");
    setAffiliateCodeApplied(false);
    setAffiliateName("");
    setAffiliateError(null);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem("oweg_affiliate_ref");
        document.cookie = "oweg_affiliate_ref=; Max-Age=0; path=/; SameSite=Lax";
      }
    } catch {
      /* ignore */
    }
  };

  // Handler to apply the partner code manually
  const handleApplyReferral = async () => {
    const trimmed = referralCode.trim();
    if (!trimmed) return;
    setReferralValidating(true);
    try {
      // 1. Validate the code
      const validateRes = await fetch(`/api/store/validate-referral?code=${encodeURIComponent(trimmed)}`)
      const validateData = await validateRes.json();

      if (!validateData.valid) {
        toast.error("Invalid partner code.");
        setReferralValidating(false);
        return;
      }

      // 2. If valid, try to save it to the customer profile permanently
      if (customer?.id) {
        const saveRes = await fetch('/api/store/save-referral', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer_id: customer.id,
            referral_code: trimmed
          })
        });

        const saveData = await saveRes.json();

        if (!saveRes.ok) {
           // It might fail if they already have one locked
           const reason = saveData?.message || saveData?.error || "Could not apply partner code.";
           toast.error(reason);
           if (saveData?.existing_code) {
            setReferralCode(saveData.existing_code);
            setReferralCodeApplied(true);
           }
           setReferralValidating(false);
           return;
        }
      }

      // 3. Success! Lock UI.
      setReferralCodeApplied(true);
      setReferralAgentName(validateData.agent_name || "");
      toast.success(`Partner Code applied: ${validateData.agent_name}`);

    } catch {
      toast.error("Error applying partner code.");
    } finally {
      setReferralValidating(false);
    }
  };

  // WALLET SYSTEM STATE
  const [walletBalance, setWalletBalance] = useState(0);
  const [_walletPending, setWalletPending] = useState(0);
  const [_walletLocked, setWalletLocked] = useState(0);
  const [walletExpiring, setWalletExpiring] = useState(0);
  const [walletAdjustmentMessage, setWalletAdjustmentMessage] = useState<string | null>(null);
  const [walletCanRedeem, setWalletCanRedeem] = useState(true);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletUnavailable, setWalletUnavailable] = useState(false);
  const [useCoins, setUseCoins] = useState(false);
  const [coinsToUse, setCoinsToUse] = useState(0);

  // Fetch wallet balance when customer loads
  useEffect(() => {
    const controller = new AbortController();
    const fetchWallet = async () => {
      if (!customer?.id) {
        setWalletBalance(0);
        setWalletExpiring(0);
        return;
      }

      setWalletLoading(true);
      setWalletUnavailable(false);
      setWalletBalance(0);
      try {
        const res = await fetch('/api/store/wallet', {
          headers: { 'x-customer-id': customer.id },
          credentials: 'include',
          signal: controller.signal,
        });

        if (!res.ok) throw new Error("Wallet unavailable");
        const data = await res.json();
        if (controller.signal.aborted) return;
        setWalletBalance(data.balance || 0);
        setWalletPending(data.pending_coins || 0);
        setWalletLocked(data.locked_coins || 0);
        setWalletExpiring(data.expiring_soon || 0);
        setWalletAdjustmentMessage(data.adjustment_message || null);
        setWalletCanRedeem(data.can_redeem !== false);
      } catch (error) {
        if (controller.signal.aborted) return;
        setWalletUnavailable(true);
        console.error('Failed to fetch wallet:', error);
      } finally {
        if (!controller.signal.aborted) setWalletLoading(false);
      }
    };

    fetchWallet();
    return () => controller.abort();
  }, [customer?.id]);


  const [billingSame, setBillingSame] = useState(true);
  const [shipping, setShipping] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    postalCode: "",
    countryCode: "IN",
  });
  const [billing, setBilling] = useState({ ...shipping });
  const recoveryDraft = useRef<{
    owner: string;
    shipping: typeof shipping;
    billing: typeof billing;
    billingSame: boolean;
  } | null>(null);
  const [hasRecoveryDraft, setHasRecoveryDraft] = useState(false);
  const defaultAddress = addresses.find(addr => addr.is_default_shipping) || addresses[0];
  const shippingTouched = useRef(false);
  const billingTouched = useRef(false);
  const addressOwner = useRef<string | undefined>(undefined);
  const prefilledFromAddress = useRef(false);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [showSaveDefault, setShowSaveDefault] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [stateDropdownOpen, setStateDropdownOpen] = useState(false);
  const [billingStateDropdownOpen, setBillingStateDropdownOpen] = useState(false);
  const toDigits = (value: string, max: number) => value.replace(/\D/g, "").slice(0, max);
  const normalizeEmail = (value: string) => value.replace(/\s+/g, "").trim();

  const shippingStateSuggestions = useMemo(() => getStateSuggestions(shipping.state), [shipping.state]);
  const billingStateSuggestions = useMemo(() => getStateSuggestions(billing.state), [billing.state]);

  // Prefill email and partner code from logged-in customer
  useEffect(() => {
    if (customer?.email) {
      const normalizedCustomerEmail = normalizeEmail(customer.email as string);
      setShipping((prev) => (prev.email ? prev : { ...prev, email: normalizedCustomerEmail }));
      setBilling((prev) => (prev.email ? prev : { ...prev, email: normalizedCustomerEmail }));
    }
    const meta = (customer?.metadata || {}) as { referral_code?: string; referral?: string; referralCode?: string };
    const refCode = meta.referral_code || meta.referral || meta.referralCode;
    if (refCode && !referralCode) {
      setReferralCode(refCode);
    }
  }, [customer, referralCode]);

  const shippingAddress = selectedAddress ?? (defaultAddress && hasDeliveryPincode(defaultAddress) ? defaultAddress : addresses.find(hasDeliveryPincode));
  const billingAddress = addresses.find(address => address.is_default_billing);
  const areaState = place.split(",").pop()?.trim() || "";
  const customerId = customer?.id;

  useLayoutEffect(() => {
    const previousOwner = addressOwner.current;
    addressOwner.current = customerId;
    if (previousOwner === customerId) return;
    if (previousOwner && !customerId && expiredCustomerId === previousOwner) {
      if (shippingTouched.current || billingTouched.current) {
        recoveryDraft.current = { owner: previousOwner, shipping, billing, billingSame };
        setHasRecoveryDraft(true);
      }
    }
    if (previousOwner) {
      if (!isBuyNow) setCart(null);
      shippingTouched.current = false;
      billingTouched.current = false;
      prefilledFromAddress.current = false;
      draftWarmupRef.current = null;
      setShipping({ ...savedAddressFields({ id: "" }), email: customer?.email || "" });
      setBilling({ ...savedAddressFields({ id: "" }), email: customer?.email || "" });
      setBillingSame(true);
      setSaveAsDefault(false);
      setFormError("");
    }
    if (customerId && recoveryDraft.current) {
      const draft = recoveryDraft.current;
      recoveryDraft.current = null;
      setHasRecoveryDraft(false);
      if (draft.owner === customerId) {
        shippingTouched.current = true;
        billingTouched.current = true;
        setShipping(draft.shipping);
        setBilling(draft.billing);
        setBillingSame(draft.billingSame);
        toast.success("Checkout details restored", { description: "Review your order before continuing." });
      }
    }
  }, [billing, billingSame, customerId, customer?.email, expiredCustomerId, isBuyNow, shipping]);

  useEffect(() => {
    if (!shippingTouched.current) {
      if (shippingAddress) {
        setShipping(prev => ({ ...prev, ...savedAddressFields(shippingAddress) }));
        prefilledFromAddress.current = true;
      } else if (addressList.isSuccess || !customerId) {
        const clear = prefilledFromAddress.current;
        prefilledFromAddress.current = false;
        setShipping(prev => ({
          ...prev, ...(clear ? savedAddressFields({ id: "" }) : {}), postalCode: pincode, state: areaState,
        }));
      }
    }
    if (!billingTouched.current && billingAddress) {
      setBilling(prev => ({ ...prev, ...savedAddressFields(billingAddress) }));
      setBillingSame(!shippingAddress || billingAddress.id === shippingAddress.id);
    } else if (!billingTouched.current && !billingAddress) {
      setBillingSame(true);
    }
  }, [addressList.isSuccess, areaState, billingAddress, customerId, pincode, shippingAddress]);

  useEffect(() => {
    if (!defaultAddress) {
      setShowSaveDefault(Boolean(customer?.id));
      return;
    }
    const normalize = (value?: string | null) => (value || "").trim().toLowerCase();
    const changed =
      normalize(defaultAddress.first_name) !== normalize(shipping.firstName) ||
      normalize(defaultAddress.last_name) !== normalize(shipping.lastName) ||
      normalize(defaultAddress.phone) !== normalize(shipping.phone) ||
      normalize(defaultAddress.address_1) !== normalize(shipping.address1) ||
      normalize(defaultAddress.address_2) !== normalize(shipping.address2) ||
      normalize(defaultAddress.city) !== normalize(shipping.city) ||
      normalize(defaultAddress.province) !== normalize(shipping.state) ||
      normalize(defaultAddress.postal_code) !== normalize(shipping.postalCode) ||
      normalize(defaultAddress.country_code) !== normalize(shipping.countryCode);
    setShowSaveDefault(changed);
    if (!changed) {
      setSaveAsDefault(false);
    }
  }, [defaultAddress, shipping, customer?.id]);

  const saveDefaultAddress = async () => {
    if (!customer?.id || !saveAsDefault) return;
    const payload = {
      first_name: shipping.firstName,
      last_name: shipping.lastName,
      phone: shipping.phone,
      address_1: shipping.address1,
      address_2: shipping.address2,
      city: shipping.city,
      province: shipping.state,
      postal_code: shipping.postalCode,
      country_code: shipping.countryCode || "IN",
      is_default_shipping: true,
    };

    const matched =
      findMatchingCustomerAddress(addresses, {
        address_1: payload.address_1,
        address_2: payload.address_2,
        city: payload.city,
        postal_code: payload.postal_code,
        country_code: payload.country_code,
      });

    try {
      setSavingAddress(true);
      const endpoint = matched?.id
        ? `/api/medusa/customer-addresses/${encodeURIComponent(matched.id)}`
        : "/api/medusa/customer-addresses";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        keepalive: true,
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error("Unable to save the default address");
      void queryClient.invalidateQueries({ queryKey: ["account-addresses", customer.id] });
    } catch (error) {
      console.warn("Failed to save default address", error);
    } finally {
      setSavingAddress(false);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = localStorage.getItem("guest_cart_id");
    if (stored) setGuestCartId(stored);

    if (!isBuyNow) {
      clearStaleBuyNowSnapshot();
      setBuyNowItem(null);
      return;
    }

    const buyNowRaw = localStorage.getItem("buy_now_item");
    if (buyNowRaw) {
      try {
        const parsed = JSON.parse(buyNowRaw);
        if (parsed?.variantId && parsed?.quantity) {
          setBuyNowItem({
            variantId: String(parsed.variantId),
            sku: typeof parsed.sku === "string" ? parsed.sku : undefined,
            quantity: Math.max(1, Number(parsed.quantity) || 1),
            title: parsed.title,
            variantTitle: typeof parsed.variantTitle === "string" ? parsed.variantTitle : undefined,
            thumbnail: parsed.thumbnail,
            priceMinor: typeof parsed.priceMinor === "number" ? parsed.priceMinor : undefined,
            sellerSelected: parsed.sellerSelected === true,
          });
          return;
        }
      } catch {
        // ignore parse error
      }
    }

    if (variantFromQuery) {
      // fallback when localStorage blocked or cleared
      // priceFromQuery is likely in Major units (e.g. 186), convert to Minor (18600)
      setBuyNowItem({
        variantId: variantFromQuery,
        quantity: Math.max(1, Number(qtyFromQuery) || 1),
        priceMinor: priceFromQuery ? Number(priceFromQuery) : undefined,
        sellerSelected: sellerSelectedFromQuery,
      });
    }
  }, [isBuyNow, variantFromQuery, qtyFromQuery, priceFromQuery, sellerSelectedFromQuery]);

  useEffect(() => {
    if (!isBuyNow && (!online || (expiredCustomerId && !customerId))) {
      setLoadingCart(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    let cancelled = false;
    const loadCart = async () => {
      try {
        setLoadingCart(true);
        setCartLoadError(false);
        const fallbackBuyNow =
          buyNowItem ||
          (isBuyNow && variantFromQuery
            ? {
              variantId: variantFromQuery,
              quantity: Math.max(1, Number(qtyFromQuery) || 1),
              title: "Selected item",
              priceMinor: priceFromQuery ? Number(priceFromQuery) : undefined,
              sellerSelected: sellerSelectedFromQuery,
            }
            : null);

        if (isBuyNow && fallbackBuyNow) {
          // For buy-now, show a lightweight summary; totals are recalculated server-side on submit
          setCart({
            id: "buy-now",
            currency_code: "INR",
            items: [
              {
                id: fallbackBuyNow.variantId,
                variant_id: fallbackBuyNow.variantId,
                variant_sku: buyNowItem?.sku,
                title: fallbackBuyNow.title || "Selected item",
                variant_title: buyNowItem?.variantId === fallbackBuyNow.variantId ? buyNowItem.variantTitle : undefined,
                quantity: fallbackBuyNow.quantity,
                unit_price: fallbackBuyNow.priceMinor ?? 0,
                thumbnail: fallbackBuyNow.thumbnail,
              },
            ],
          });
          return;
        }
        const res = await fetch("/api/medusa/cart", {
          cache: "no-store",
          signal: controller.signal,
          headers: {
            ...(guestCartId ? { "x-guest-cart-id": guestCartId } : {}),
          },
        });
        if (!res.ok) throw new Error("Cart unavailable");
        const data = (await res.json()) as CartResponse;
        if (!cancelled) setCart(data.cart ?? null);
      } catch {
        if (!cancelled) setCartLoadError(true);
      } finally {
        window.clearTimeout(timer);
        if (!cancelled) setLoadingCart(false);
      }
    };
    void loadCart();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [guestCartId, buyNowItem, isBuyNow, variantFromQuery, qtyFromQuery, priceFromQuery, sellerSelectedFromQuery, cartRetry, customerId, expiredCustomerId, online]);

  const clientTotals = useMemo(() => {
    const itemsTotal =
      cart?.items?.reduce((sum, item) => sum + (item.unit_price || 0) * (item.quantity || 1), 0) || 0;

    const shippingAmount = calculateStatewiseShipping(itemsTotal, shipping.state);

    return {
      subtotal: itemsTotal,
      shipping: shippingAmount,
      total: itemsTotal + shippingAmount,
    };
  }, [cart?.items, shipping.state]);

  const [serverTotals, setServerTotals] = useState<{
    subtotal: number;
    shipping: number;
    total: number;
  } | null>(null);
  const [totalsLoading, setTotalsLoading] = useState(false);
  const [totalWarning, setTotalWarning] = useState<string | null>(null);

  // Calculate wallet coin values (after serverTotals and clientTotals are defined)
  const activeTotals = serverTotals || clientTotals;
  const oweg10Discount =
    customer?.id && oweg10Applied && oweg10Status.canApply
      ? calculateOweg10Discount(activeTotals.subtotal)
      : 0;
  const promoDiscount = promoApplied?.discountRupees || 0;
  const expectedCoins = productCoins(activeTotals.subtotal);
  const maxUsableCoins = Math.floor(eligibleCoinDiscount({subtotal:activeTotals.subtotal,shipping:activeTotals.shipping,
    otherDiscounts:oweg10Discount+promoDiscount,balance:walletBalance}));
  // Trust coinsToUse when useCoins is checked (coins are only deducted after payment succeeds).
  const coinDiscount = useCoins ? Math.min(coinsToUse,maxUsableCoins) : 0;
  const payableTotal = Math.max(
    0,
    activeTotals.total - coinDiscount - oweg10Discount - promoDiscount
  );

  const startedCheckout = useRef(false);
  useEffect(() => {
    if (startedCheckout.current || loadingCart || cartLoadError || !cart?.items?.length) return;
    startedCheckout.current = true;
    trackMetaEvent("InitiateCheckout", cart.items, activeTotals.subtotal);
  }, [loadingCart, cartLoadError, cart, activeTotals.subtotal]);

  const applyCheckoutPromo = async () => {
    const code = promoCodeInput.trim().toUpperCase();
    if (!code) {
      setPromoError("Enter a coupon code.");
      return;
    }
    if (code === OWEG10_CODE) {
      if (!customer?.id) {
        setPromoError("Sign in to check if you can use OWEG10.");
      } else if (!isOweg10StatusReady) {
        setPromoError("Checking OWEG10 eligibility. Please try again in a moment.");
      } else if (oweg10Status.consumed) {
        setPromoError("OWEG10 has already been used on this account. Enter another coupon.");
      } else if (oweg10Status.pending) {
        setPromoError("OWEG10 is reserved for another checkout. Finish that checkout or try again later.");
      } else if (!oweg10Status.canApply) {
        setPromoError("We couldn’t verify OWEG10. Refresh checkout to try again.");
      } else {
        setOweg10Applied(true);
        setPromoCodeInput("");
        setPromoError(null);
        toast.success(`OWEG10 applied. You saved ${INR.format(calculateOweg10Discount(activeTotals.subtotal))}.`);
      }
      return;
    }
    setPromoValidating(true);
    setPromoError(null);
    try {
      const res = await fetch("/api/store/promo/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code,
          itemsSubtotal: activeTotals.subtotal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setPromoApplied(null);
        setPromoError(
          typeof data?.error === "string" ? data.error : "Invalid coupon code."
        );
        return;
      }
      setPromoApplied({
        code: String(data.code),
        discountRupees: Number(data.discountRupees) || 0,
        label: String(data.label || data.code),
      });
      setPromoError(null);
    } catch {
      setPromoApplied(null);
      setPromoError("Could not validate coupon code.");
    } finally {
      setPromoValidating(false);
    }
  };

  // Discard any coupon left in the tab by the retired cart form.
  useEffect(() => {
    try {
      sessionStorage.removeItem("oweg_pending_promo");
    } catch {
      // Checkout also works when the browser blocks session storage.
    }
  }, []);

  useEffect(() => {
    const hasCartItems = (cart?.items?.length || 0) > 0;
    const hasBuyNowItem = isBuyNow && (buyNowItem || variantFromQuery);

    // Explicitly reset server totals if we have no valid items to checkout
    if (!hasCartItems && !hasBuyNowItem) {
      setServerTotals(null);
      setTotalWarning(null);
      return;
    }

    const safeNumber = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const normalizeTotals = (data: unknown) => ({
      subtotal: safeNumber((data as Record<string, unknown>)?.subtotal),
      shipping: safeNumber((data as Record<string, unknown>)?.shipping),
      total: safeNumber((data as Record<string, unknown>)?.total),
    });

    const fetchTotals = async () => {
      const fallbackBuyNow =
        buyNowItem ||
        (isBuyNow && variantFromQuery
          ? {
            variantId: variantFromQuery,
            quantity: Math.max(1, Number(qtyFromQuery) || 1),
            priceMinor: priceFromQuery ? Number(priceFromQuery) : undefined,
              sellerSelected: sellerSelectedFromQuery,
          }
          : null);

      try {
        setTotalsLoading(true);
        setTotalWarning(null);
        const res = await fetch("/api/checkout/order-summary", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(guestCartId ? { "x-guest-cart-id": guestCartId } : {}),
          },
          body: JSON.stringify({
            mode: isBuyNow ? "buy_now" : "cart",
            cartId: cart?.id,
            guestCartId,
            shippingState: shipping.state,
            coinDiscount,
            itemsOverride: isBuyNow && fallbackBuyNow
              ? [
                {
                  variant_id: fallbackBuyNow.variantId,
                  quantity: fallbackBuyNow.quantity,
                  price_minor: fallbackBuyNow.priceMinor,
                  seller_selected: fallbackBuyNow.sellerSelected,
                },
              ]
              : undefined,
          }),
        });

        if (!res.ok) throw new Error("order summary unavailable");
        const data = await res.json();
        const next = normalizeTotals(data);
        setServerTotals(next);
        const delta = Math.abs(next.total - clientTotals.total);
        if (next.total > 0 && clientTotals.total > 0 && delta >= 100) {
          setTotalWarning("Review Before you pay");
        }
      } catch (err) {
        console.warn("order-summary fallback to client totals", err);
        setServerTotals(null);
      } finally {
        setTotalsLoading(false);
      }
    };

    void fetchTotals();
  }, [
    cart?.id,
    cart?.items,
    shipping.state,
    guestCartId,
    isBuyNow,
    buyNowItem,
    variantFromQuery,
    qtyFromQuery,
    priceFromQuery,
    clientTotals.total,
    coinDiscount,
  ]);

  useEffect(() => {
    warmRazorpayCheckout();
  }, []);

  const formatInr = (value: number) => INR.format(value);

  const createDraftOrder = async () => {
    const fallbackBuyNow =
      buyNowItem ||
      (isBuyNow && variantFromQuery
        ? {
          variantId: variantFromQuery,
          quantity: Math.max(1, Number(qtyFromQuery) || 1),
          priceMinor: priceFromQuery ? Number(priceFromQuery) : undefined,
          sellerSelected: sellerSelectedFromQuery,
        }
        : null);

    // GUARD: If in Buy Now mode but item details are missing, block checkout
    if (isBuyNow && !fallbackBuyNow) {
      toast.error("Buy Now session expired. Please select the product again.");
      // Optional: Redirect back to home or history
      router.push("/");
      throw new Error("Buy Now session expired");
    }

    const normalizedShipping = {
      ...shipping,
      email: normalizeEmail(shipping.email),
    };
    const normalizedBilling = {
      ...billing,
      email: normalizeEmail(billing.email),
    };

    setShipping((prev) => (prev.email === normalizedShipping.email ? prev : { ...prev, email: normalizedShipping.email }));
    setBilling((prev) => (prev.email === normalizedBilling.email ? prev : { ...prev, email: normalizedBilling.email }));

    const requestPayload = {
      reviewedCartPrices: isBuyNow ? undefined : cart?.items?.map(item => ({ id: item.id, price: item.unit_price })),
      shipping: normalizedShipping,
      billing: normalizedBilling,
      billingSameAsShipping: billingSame,
      referralCode,
      customerAffiliateCode,
      paymentMethod,
      mode: isBuyNow ? "buy_now" : "cart",
      coinDiscount,
      oweg10Applied: customer?.id ? oweg10Applied && oweg10Status.canApply : false,
      promoCode: promoApplied?.code || undefined,
      itemsOverride: isBuyNow && fallbackBuyNow
        ? [
          {
            variant_id: fallbackBuyNow.variantId,
            quantity: fallbackBuyNow.quantity,
            price_minor: fallbackBuyNow.priceMinor,
            seller_selected: fallbackBuyNow.sellerSelected,
          },
        ]
        : undefined,
    };

    const res = await fetch("/api/checkout/draft-order", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(guestCartId ? { "x-guest-cart-id": guestCartId } : {}),
      },
      body: JSON.stringify(requestPayload),
    });
    if (!res.ok) {
      if (res.status === 401 && customer?.id) {
        expireSession(customer.id);
        throw new Error("Your session expired. Sign in again to continue checkout.");
      }
      const err = await res.json().catch(() => ({}));
      const message = typeof err.error === "string" ? err.error : null;
      const normalized = message ? message.toLowerCase() : "";
      if (normalized.includes("insufficient_inventory") || normalized.includes("does not have the required inventory")) {
        throw new Error("One or more items are out of stock. Please update quantity or remove the item.");
      }
      const reference = typeof err.reference === "string" ? err.reference : null;
      throw new Error(reference && message ? `${message} Reference ${reference}.` : message || "Failed to start checkout. Please try again.");
    }
    return (await res.json()) as DraftOrderResponse;
  };

  createDraftOrderRef.current = createDraftOrder;

  const getCheckoutWarmupFingerprint = () =>
    buildCheckoutWarmupFingerprint({
      paymentMethod,
      customerId: customer?.id,
      shipping,
      billingSame,
      billing,
      referralCode,
      customerAffiliateCode,
      coinDiscount,
      oweg10Applied,
      oweg10CanApply: oweg10Status.canApply,
      promoCode: promoApplied?.code || null,
      promoDiscount,
      payableTotal,
      cartId: cart?.id,
      cartItems: cart?.items,
      isBuyNow,
      buyNowVariantId: buyNowItem?.variantId || variantFromQuery,
      buyNowQty: buyNowItem?.quantity || (qtyFromQuery ? Number(qtyFromQuery) : undefined),
      buyNowPrice: buyNowItem?.priceMinor?.toString() || priceFromQuery || undefined,
      buyNowSellerSelected: buyNowItem?.sellerSelected ?? sellerSelectedFromQuery,
    });
  checkoutFingerprintRef.current = getCheckoutWarmupFingerprint();

  const resolveDraftOrderForCheckout = async (): Promise<DraftOrderResponse> => {
    const fingerprint = getCheckoutWarmupFingerprint();
    const cached = draftWarmupRef.current;

    if (
      cached &&
      cached.fingerprint === fingerprint &&
      Date.now() - cached.at < DRAFT_WARMUP_TTL_MS
    ) {
      return cached.draft;
    }

    if (draftWarmupInFlightRef.current) {
      const inFlight = await draftWarmupInFlightRef.current;
      if (
        inFlight &&
        draftWarmupRef.current?.fingerprint === fingerprint &&
        Date.now() - draftWarmupRef.current.at < DRAFT_WARMUP_TTL_MS
      ) {
        return inFlight;
      }
    }

    const previousWarmupOrderId = unpaidWarmupOrderIdRef.current;
    draftWarmupRef.current = null;
    // Release the previous hold first. Creating the replacement draft first can
    // make the last unit look out of stock to the same customer.
    if (previousWarmupOrderId) {
      if (!(await releaseUnusedWarmupHold(previousWarmupOrderId))) {
        throw new Error("Could not release the previous checkout reservation. Please try again.");
      }
      if (checkoutPaidRef.current) {
        throw new Error("Payment already received.");
      }
    }
    const draft = await createDraftOrder();
    rememberUnpaidWarmupHold(draft.medusaOrderId);
    draftWarmupRef.current = {
      fingerprint,
      draft,
      payableRupees: payableTotal,
      at: Date.now(),
    };
    return draft;
  };

  // Prepare at most one draft per checkout visit once all details are
  // entered. A later edit invalidates its fingerprint and falls back to click.
  useEffect(() => {
    if (!customer?.id) return;
    if (!online || processing || addressReviewPending || affiliateValidating || promoValidating || totalsLoading || !isOweg10StatusReady || payableTotal <= 0) return;
    if (!isBuyNow && (loadingCart || cartLoadError)) return;
    if (draftWarmupStartedRef.current) return;
    if (draftWarmupInFlightRef.current) return;

    const shippingReady =
      !!shipping.email?.trim() &&
      !!shipping.firstName?.trim() &&
      !!shipping.address1?.trim() &&
      !!shipping.city?.trim() && !!shipping.state?.trim() &&
      shipping.postalCode?.trim().length === 6 &&
      shipping.phone?.trim().length === 10;
    if (!shippingReady) return;
    if (!billingSame && (!billing.email?.trim() || !billing.firstName?.trim() ||
      !billing.address1?.trim() || !billing.city?.trim() || !billing.state?.trim() ||
      billing.postalCode?.trim().length !== 6 || billing.phone?.trim().length !== 10)) return;

    const hasCartItems = (cart?.items?.length || 0) > 0;
    const hasBuyNowItem = isBuyNow && !!(buyNowItem || variantFromQuery);
    if (!(isBuyNow ? hasBuyNowItem : hasCartItems)) return;

    const fingerprint = getCheckoutWarmupFingerprint();
    const cached = draftWarmupRef.current;
    if (
      cached &&
      cached.fingerprint === fingerprint &&
      Date.now() - cached.at < DRAFT_WARMUP_TTL_MS
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || checkoutSubmitInFlightRef.current || draftWarmupStartedRef.current) return;
      const create = createDraftOrderRef.current;
      if (!create) return;
      draftWarmupStartedRef.current = true;

      const warmPromise = (async () => {
        const previousWarmupOrderId = unpaidWarmupOrderIdRef.current;
        if (previousWarmupOrderId) {
          const released = await releaseUnusedWarmupHold(previousWarmupOrderId);
          if (!released || checkoutPaidRef.current) return null;
        }
        return create();
      })()
        .then((draft) => {
          if (!draft) return null;
          const stillCurrent = checkoutFingerprintRef.current === fingerprint;
          rememberUnpaidWarmupHold(draft.medusaOrderId);
          if (!stillCurrent) {
            releaseUnusedWarmupHold(draft.medusaOrderId);
            return null;
          }
          draftWarmupRef.current = {
            fingerprint,
            draft,
            payableRupees: payableTotal,
            at: Date.now(),
          };
          return draft;
        })
        .catch(() => null)
        .finally(() => {
          if (draftWarmupInFlightRef.current === warmPromise) {
            draftWarmupInFlightRef.current = null;
          }
        });

      draftWarmupInFlightRef.current = warmPromise;
    }, 700);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fingerprint deps listed explicitly
  }, [
    paymentMethod,
    online,
    processing,
    affiliateValidating,
    promoValidating,
    addressReviewPending,
    loadingCart,
    cartLoadError,
    totalsLoading,
    isOweg10StatusReady,
    customer?.id,
    shipping.email,
    shipping.firstName,
    shipping.lastName,
    shipping.address1,
    shipping.address2,
    shipping.city,
    shipping.postalCode,
    shipping.countryCode,
    shipping.phone,
    shipping.state,
    billingSame,
    billing.email,
    billing.firstName,
    billing.lastName,
    billing.address1,
    billing.address2,
    billing.city,
    billing.state,
    billing.postalCode,
    billing.countryCode,
    billing.phone,
    referralCode,
    customerAffiliateCode,
    coinDiscount,
    oweg10Applied,
    oweg10Status.canApply,
    promoApplied?.code,
    promoDiscount,
    payableTotal,
    cart?.id,
    cart?.items,
    isBuyNow,
    buyNowItem,
    variantFromQuery,
    qtyFromQuery,
    priceFromQuery,
    sellerSelectedFromQuery,
  ]);

  const rememberUnpaidWarmupHold = (orderId: string) => {
    unpaidWarmupOrderIdRef.current = orderId;
    try {
      sessionStorage.setItem("oweg_checkout_unpaid_hold", orderId);
    } catch {
      /* Session storage is optional. */
    }
  };

  const clearUnpaidWarmupHold = () => {
    unpaidWarmupOrderIdRef.current = null;
    try {
      sessionStorage.removeItem("oweg_checkout_unpaid_hold");
    } catch {
      /* Session storage is optional. */
    }
  };

  const releaseUnusedWarmupHold = (orderId?: string | null): Promise<boolean> => {
    let stored = "";
    try {
      stored = sessionStorage.getItem("oweg_checkout_unpaid_hold") || "";
    } catch {
      stored = "";
    }
    const id = (orderId || unpaidWarmupOrderIdRef.current || stored).trim();
    if (!id || checkoutPaidRef.current) return Promise.resolve(true);
    if (holdReleaseInFlightRef.current && holdReleaseOrderIdRef.current === id) {
      return holdReleaseInFlightRef.current;
    }

    const pending = (async () => {
      try {
        const failRes = await fetch("/api/checkout/payment-failed", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ medusaOrderId: id }),
          keepalive: true,
        });
        const failData = (await failRes.json().catch(() => ({}))) as {
          ok?: boolean;
          recovered?: boolean;
          orderId?: string;
        };
        if (failData.recovered && failData.orderId) {
          checkoutPaidRef.current = true;
          clearUnpaidWarmupHold();
          setProcessing(true);
          router.push(
            `${RAZORPAY_SUCCESS}?orderId=${encodeURIComponent(failData.orderId)}&confirming=1`
          );
          return true;
        }
        if (!failRes.ok || failData.ok === false) return false;
        if (!orderId || unpaidWarmupOrderIdRef.current === id || stored === id) {
          clearUnpaidWarmupHold();
        }
        return true;
      } catch {
        return false;
      } finally {
        if (holdReleaseOrderIdRef.current === id) {
          holdReleaseInFlightRef.current = null;
          holdReleaseOrderIdRef.current = null;
        }
      }
    })();

    holdReleaseOrderIdRef.current = id;
    holdReleaseInFlightRef.current = pending;
    return pending;
  };

  useEffect(() => {
    try {
      const staleHold = sessionStorage.getItem("oweg_checkout_unpaid_hold");
      if (staleHold) releaseUnusedWarmupHold(staleHold);
    } catch {
      /* Session storage is optional. */
    }
    const releaseOnLeave = () => {
      if (checkoutPaidRef.current || checkoutSubmitInFlightRef.current || razorpayModalOpenRef.current || dismissCleanupRef.current || holdReleaseInFlightRef.current) return;
      releaseUnusedWarmupHold();
    };
    window.addEventListener("pagehide", releaseOnLeave);
    return () => {
      window.removeEventListener("pagehide", releaseOnLeave);
      releaseOnLeave();
    };
  }, []);

  useEffect(() => {
    if (processing || checkoutSubmitInFlightRef.current || razorpayModalOpenRef.current || dismissCleanupRef.current) return;
    const fingerprint = checkoutFingerprintRef.current;
    const cached = draftWarmupRef.current;
    if (!cached || cached.fingerprint === fingerprint) return;
    // Address or coupon edits must drop the stale warmup hold immediately.
    draftWarmupRef.current = null;
    draftWarmupStartedRef.current = false;
    const staleWarmupHold = unpaidWarmupOrderIdRef.current;
    if (staleWarmupHold) void releaseUnusedWarmupHold(staleWarmupHold);
  }, [
    processing,
    paymentMethod,
    payableTotal,
    promoApplied?.code,
    promoDiscount,
    shipping.email,
    shipping.firstName,
    shipping.lastName,
    shipping.address1,
    shipping.address2,
    shipping.city,
    shipping.postalCode,
    shipping.countryCode,
    shipping.phone,
    shipping.state,
    billingSame,
    billing.email,
    billing.firstName,
    billing.lastName,
    billing.address1,
    billing.address2,
    billing.city,
    billing.state,
    billing.postalCode,
    billing.countryCode,
    billing.phone,
    referralCode,
    customerAffiliateCode,
    coinDiscount,
    oweg10Applied,
    oweg10Status.canApply,
    cart?.id,
    cart?.items,
    isBuyNow,
    buyNowItem,
    variantFromQuery,
    qtyFromQuery,
    priceFromQuery,
    sellerSelectedFromQuery,
  ]);

  const rememberCheckoutItem = (orderId: string) => {
    try {
      const item = isBuyNow ? localStorage.getItem("buy_now_item") : null;
      if (item) sessionStorage.setItem(`oweg_checkout_item:${orderId}`, item);
    } catch { /* Storage is optional; leave a newer shopping selection intact. */ }
  };

  const finalizeCodCheckout = async (draft: DraftOrderResponse) => {
    rememberCheckoutItem(draft.medusaOrderId);
    checkoutPaidRef.current = true;
    clearUnpaidWarmupHold();
    const confirmation = await fetch("/api/checkout/cod", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ medusaOrderId: draft.medusaOrderId }),
      keepalive: true,
    });
    if (!confirmation.ok) {
      checkoutPaidRef.current = false;
      rememberUnpaidWarmupHold(draft.medusaOrderId);
      const problem = await confirmation.json().catch(() => ({}));
      throw new Error(problem.error || "We could not confirm your order. Please try again.");
    }
    setProcessing(false);
    router.push(
      `${RAZORPAY_SUCCESS}?orderId=${encodeURIComponent(draft.medusaOrderId)}&confirming=1&cod=1`
    );
  };

  const refundCoinsForOrder = async (orderId: string) => {
    try {
      await fetch("/api/store/wallet/refund-coin-discount-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ order_id: orderId, reason: "failed" }),
      });
    } catch (err) {
      console.warn("Failed to trigger coin refund on payment failure", err);
    }
  };

  const finalizeRazorpayCheckout = (
    draft: DraftOrderResponse,
    response: RazorpaySuccessResponse,
    amountMinor: number,
    currency: string
  ) => {
    rememberCheckoutItem(draft.medusaOrderId);
    checkoutPaidRef.current = true;
    clearUnpaidWarmupHold();
    setPaymentReceivedOverlay(true);
    setProcessing(true);
    // Hand off confirm payload to the success page so it can await the final
    // placed order id and replace the URL (draft id may be converted/deleted).
    try {
      sessionStorage.setItem(
        "oweg_pending_rzp_confirm",
        JSON.stringify({
          medusaOrderId: draft.medusaOrderId,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_order_id: response.razorpay_order_id,
          razorpay_signature: response.razorpay_signature,
          amount_minor: amountMinor,
          currency,
          at: Date.now(),
        })
      );
    } catch {
      // sessionStorage unavailable — success page still fire-and-forgets via reconcile
    }
    void submitRazorpayConfirmation({
      medusaOrderId: draft.medusaOrderId,
      razorpay_payment_id: response.razorpay_payment_id,
      razorpay_order_id: response.razorpay_order_id,
      razorpay_signature: response.razorpay_signature,
      amount_minor: amountMinor,
      currency,
    }).catch((err) => {
      console.error("razorpay background confirm failed", err);
    });
    router.push(
      `${RAZORPAY_SUCCESS}?orderId=${encodeURIComponent(draft.medusaOrderId)}&confirming=1`
    );
  };

  const handleStandardRazorpay = async (draft: DraftOrderResponse, payableRupees: number) => {
    // The draft endpoint already created and saved a Razorpay order. Reuse it
    // when the server quote matches the amount shown to the customer.
    const draftPayment = draft.razorpay;
    const targetRupees = payableRupees > 0 ? payableRupees : draft.total;
    let createData: {
      key: string;
      amount: number;
      currency: string;
      orderId: string;
    };
    let amountMinor: number;
    if (draftPayment?.key && draftPayment.orderId &&
      draftPayment.currency?.toUpperCase() === "INR" &&
      Number.isFinite(draftPayment.amount) && draftPayment.amount > 0 &&
      Math.abs(draftPayment.amount - draft.total) <= 0.01 &&
      Math.abs(draftPayment.amount - targetRupees) <= 1) {
      createData = draftPayment;
      amountMinor = Math.round(draftPayment.amount * 100);
    } else {
      const createRes = await fetch("/api/create-razorpay-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ medusaOrderId: draft.medusaOrderId, amount: targetRupees }),
      });
      if (!createRes.ok) {
        if (createRes.status === 401 && customer?.id) {
          expireSession(customer.id);
          throw new Error("Your session expired. Sign in again to continue checkout.");
        }
        const err = await createRes.json().catch(() => ({}));
        if (createRes.status === 404 || err.error === "order_not_found" || err.error === "Order not found") {
          draftWarmupRef.current = null;
          draftWarmupInFlightRef.current = null;
        }
        throw new Error(err.error || "Unable to create payment");
      }
      createData = (await createRes.json()) as typeof createData;
      // create-razorpay-order returns Razorpay's amount in paise.
      amountMinor = Math.round(createData.amount);
    }
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 ||
      Math.abs(amountMinor - Math.round(targetRupees * 100)) > 100) {
      throw new Error("Payment amount changed. Please refresh your checkout and try again.");
    }

    const email = shipping.email || billing.email;
    const contact = shipping.phone || billing.phone;
    const name = `${shipping.firstName} ${shipping.lastName}`.trim();

    // Handler-only: omit callback_url so Razorpay does not show its 3s redirect screen.
    // HTTP callback route + webhooks remain as server-side backups.
    razorpayModalOpenRef.current = true;
    await openRazorpayCheckout({
      key: createData.key,
      amountMinor,
      currency: createData.currency,
      orderId: createData.orderId,
      name: "OWEG",
      description: `Order ${draft.medusaOrderId}`,
      prefill: { name, email, contact },
      notes: { medusaOrderId: draft.medusaOrderId },
      onSuccess: (response) => {
        razorpayModalOpenRef.current = false;
        finalizeRazorpayCheckout(draft, response, amountMinor, createData.currency);
      },
      onFailure: async () => {
        razorpayModalOpenRef.current = false;
        draftWarmupRef.current = null;
        draftWarmupInFlightRef.current = null;
        setPaymentReceivedOverlay(false);
        await fetch("/api/checkout/payment-failed", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ medusaOrderId: draft.medusaOrderId }),
        }).catch(() => undefined);
        await refundCoinsForOrder(draft.medusaOrderId);
        setProcessing(false);
        router.push(`${RAZORPAY_FAILED}?orderId=${encodeURIComponent(draft.medusaOrderId)}`);
      },
      onDismiss: async () => {
        razorpayModalOpenRef.current = false;
        draftWarmupRef.current = null;
        draftWarmupInFlightRef.current = null;
        setPaymentReceivedOverlay(false);
        const cleanup = (async () => {
          const released = await releaseUnusedWarmupHold(draft.medusaOrderId);
          if (checkoutPaidRef.current) return;
          if (released) await refundCoinsForOrder(draft.medusaOrderId);
        })();
        dismissCleanupRef.current = cleanup;
        // Unlock immediately. Cleanup talks to Razorpay and Medusa and can take
        // several seconds; the Pay button must not keep spinning after cancel.
        setProcessing(false);
        await cleanup;
        if (dismissCleanupRef.current === cleanup) dismissCleanupRef.current = null;
      },
    });
    // Keep processing=true while Razorpay modal is open so the form does not
    // flash if the user pays and the handler redirects immediately.
  };

  const performCheckout = async () => {
    if (checkoutSubmitInFlightRef.current || processing || affiliateValidating || promoValidating || addressReviewPending) return;
    if (!isBuyNow && (loadingCart || cartLoadError)) return;
    if (!online || !navigator.onLine) {
      setFormError("You’re offline. Reconnect to continue checkout.");
      return;
    }
    if (!isOweg10StatusReady) {
      if (!autoCheckoutNoticeShownRef.current) {
        toast.message("Checking OWEG10 eligibility before checkout...");
        autoCheckoutNoticeShownRef.current = true;
      }
      return;
    }
    autoCheckoutNoticeShownRef.current = false;

    const missingShipping =
      !shipping.email?.trim() ||
      !shipping.firstName?.trim() ||
      !shipping.address1?.trim() ||
      !shipping.postalCode?.trim() ||
      !shipping.phone?.trim();
    if (missingShipping) {
      setFormError("Complete your shipping details before paying.");
      return;
    }

    // Validate presence of items before hitting backend
    const hasCartItems = (cart?.items?.length || 0) > 0;
    const hasBuyNowItem = isBuyNow && (buyNowItem || variantFromQuery);
    const allowCheckout = isBuyNow ? hasBuyNowItem : hasCartItems;
    if (!allowCheckout) {
      toast.error("Cart is empty. Please add an item before checkout.");
      return;
    }
    checkoutSubmitInFlightRef.current = true;
    setFormError("");
    // An explicit submit also consumes the single background preparation slot.
    draftWarmupStartedRef.current = true;
    setProcessing(true);
    try {
      if (dismissCleanupRef.current) {
        await dismissCleanupRef.current;
      }
      if (checkoutPaidRef.current) {
        return;
      }
      if (isBuyNow && !buyNowItem) {
        throw new Error("Selected item unavailable. Please try again.");
      }

      const [draft] = await Promise.all([
        resolveDraftOrderForCheckout(),
        paymentMethod === "razorpay" ? loadRazorpayScript() : Promise.resolve(),
      ]);
      if (checkoutPaidRef.current) {
        return;
      }
      if (addressOwner.current !== customer?.id) {
        setProcessing(false);
        return;
      }
      if (saveAsDefault) void saveDefaultAddress();
      if (paymentMethod === "cod") {
        await finalizeCodCheckout(draft);
        return;
      }
      await handleStandardRazorpay(draft, payableTotal);
    } catch (err) {
      if (checkoutPaidRef.current) return;
      console.error(err);
      const message = err instanceof Error ? err.message : "Checkout failed";
      if (
        /order not found|requested quantity|out of stock|checkout has expired/i.test(message) ||
        /order_not_found/i.test(message)
      ) {
        draftWarmupRef.current = null;
        draftWarmupInFlightRef.current = null;
      }
      setFormError(message);
      setProcessing(false);
    } finally {
      checkoutSubmitInFlightRef.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) {
      setLoginModalOpen(true);
      return;
    }
    await performCheckout();
  };

  const cartItems = cart?.items || [];
  const reviewCart = !isBuyNow && /out of stock|requested quantity/i.test(formError)
    ? <a href="/cart" className="ml-2 font-semibold underline">Review cart</a>
    : null;
  const payDisabled =
    !online ||
    processing ||
    affiliateValidating ||
    promoValidating ||
    addressReviewPending ||
    (!isBuyNow && (loadingCart || cartLoadError || !cartItems.length)) ||
    (isBuyNow && !buyNowItem && !variantFromQuery);
  const payButtonLabel = processing
    ? paymentMethod === "cod"
      ? "Placing order…"
      : "Processing Payment…"
    : paymentMethod === "cod"
      ? `Place COD order (${formatInr(payableTotal)})`
      : `Pay securely (${formatInr(payableTotal)})`;
  const openCheckoutLogin = () => {
    setLoginModalOpen(true);
  };

  const checkoutCard =
    styles.checkoutCard;
  const checkoutField =
    `${styles.checkoutField} h-11 border-slate-200/90 bg-white shadow-none transition-[border-color,box-shadow] placeholder:text-slate-400 focus-visible:border-[var(--oweg-green)] focus-visible:ring-[3px] focus-visible:ring-[var(--oweg-green)]/20`;
  const checkoutCta =
    styles.primaryButton;
  const paymentTabActive =
    styles.paymentActive;
  const paymentTabIdle =
    styles.paymentIdle;

  return (
    <div className={`${styles.page} ${styles.checkoutPage} min-h-screen`}>
      <div className={`${styles.container} ${styles.checkoutContainer}`}>
        <div className={styles.checkoutHeading}>
          <div className={styles.checkoutTitle}>
            <h1>Checkout</h1>
            <span><LockKeyhole size={14} aria-hidden="true" /> Secure checkout</span>
          </div>
          {customer && (
            <nav className={styles.checkoutNavigation} aria-label="Checkout sections">
              <a href="#checkout-delivery"><MapPin size={16} aria-hidden="true" /> Delivery</a>
              <a href="#checkout-payment"><CreditCard size={16} aria-hidden="true" /> Payment</a>
              <a href="#checkout-review"><ShoppingBag size={16} aria-hidden="true" /> Summary</a>
            </nav>
          )}
        </div>
        <form id="checkout-form" onSubmit={handleSubmit} className={styles.checkoutForm}
          onChangeCapture={() => { if (formError) setFormError(""); }}
          onInvalidCapture={event => {
            const field = event.target;
            if (field instanceof HTMLInputElement && field === event.currentTarget.querySelector("input:invalid")) {
              const label = field.getAttribute("aria-label");
              setFormError(label ? `${label} — ${field.validationMessage}` : field.validationMessage);
            }
          }}>
          <div className={styles.checkoutFields}>
            {!customer ? (
              <section className={checkoutCard}>
                <h2 className="text-lg font-semibold text-[#2c342f]">{expiredCustomerId ? "Your session expired" : "Your account"}</h2>
                <p className="text-sm text-slate-600">
                  {hasRecoveryDraft ? "Sign in with the same account to restore your details. Keep this tab open." : "Use your account to choose a delivery address and place your order."}
                </p>
                {affiliateRequest && (
                  <p className="text-sm text-[var(--oweg-green-dark)]">
                    Sign in to apply Affiliate Code {affiliateRequest} automatically.
                  </p>
                )}
                <Button
                  type="button"
                  className={`${checkoutCta} ${styles.checkoutInlineAction}`}
                  onClick={openCheckoutLogin}
                >
                  {expiredCustomerId ? "Sign in again" : "Sign in to continue"}
                </Button>
              </section>
            ) : (
              <>
            <section id="checkout-delivery" tabIndex={-1} className={checkoutCard} aria-labelledby="checkout-delivery-title">
              <div className={styles.checkoutSectionHeading}>
                <span><MapPin size={20} aria-hidden="true" /></span>
                <h2 id="checkout-delivery-title">Delivery address</h2>
              </div>
              {addresses.some(hasDeliveryPincode) && (
                <label className="block text-sm font-medium text-slate-700">
                  Use a saved shipping address
                  <select
                    value=""
                    disabled={processing}
                    className={`${checkoutField} mt-1 block w-full`}
                    onChange={event => {
                      const address = addresses.find(item => item.id === event.target.value && hasDeliveryPincode(item));
                      if (!address) return;
                      shippingTouched.current = true;
                      setShipping(prev => ({ ...prev, ...savedAddressFields(address) }));
                    }}
                  >
                    <option value="">Choose a saved address</option>
                    {addresses.filter(hasDeliveryPincode).map(address => (
                      <option key={address.id} value={address.id}>
                        {[address.address_name, address.address_1, address.city, address.postal_code].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className={styles.checkoutAddressGrid}>
                <label>
                  <span>First name</span>
                  <Input
                    required
                    aria-label="First name"
                    autoComplete="given-name"
                    className={checkoutField}
                    value={shipping.firstName}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, firstName: e.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>Last name <small>Optional</small></span>
                  <Input
                    aria-label="Last name"
                    autoComplete="family-name"
                    className={checkoutField}
                    value={shipping.lastName}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, lastName: e.target.value });
                    }}
                  />
                </label>
                <label className={styles.checkoutWideField}>
                  <span>Email</span>
                  <Input
                    required
                    type="email"
                    aria-label="Email"
                    autoComplete="email"
                    value={shipping.email}
                    onChange={(e) => { shippingTouched.current = true; setShipping({ ...shipping, email: normalizeEmail(e.target.value) }); }}
                    onBlur={(e) => setShipping((prev) => ({ ...prev, email: normalizeEmail(e.target.value) }))}
                    inputMode="email"
                    title="Enter a valid email address"
                    readOnly={!!customer?.email}
                    className={
                      customer?.email
                        ? `${checkoutField} bg-slate-50 cursor-not-allowed`
                        : checkoutField
                    }
                    aria-readonly={!!customer?.email}
                  />
                </label>
                <label className={styles.checkoutWideField}>
                  <span>Mobile number</span>
                  <Input
                    required
                    type="tel"
                    aria-label="Phone"
                    autoComplete="tel-national"
                    className={checkoutField}
                    value={shipping.phone}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, phone: toDigits(e.target.value, 10) });
                    }}
                    inputMode="numeric"
                    pattern="^[0-9]{10}$"
                    maxLength={10}
                    title="Enter a 10-digit phone number"
                  />
                </label>
                <label className={styles.checkoutWideField}>
                  <span>Address line 1</span>
                  <Input
                    required
                    aria-label="Address line 1"
                    autoComplete="address-line1"
                    className={checkoutField}
                    value={shipping.address1}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, address1: e.target.value });
                    }}
                  />
                </label>
                <label className={styles.checkoutWideField}>
                  <span>Address line 2 <small>Optional</small></span>
                  <Input
                    aria-label="Address line 2"
                    autoComplete="address-line2"
                    className={checkoutField}
                    value={shipping.address2}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, address2: e.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>City</span>
                  <Input
                    required
                    aria-label="City"
                    autoComplete="address-level2"
                    className={checkoutField}
                    value={shipping.city}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, city: e.target.value });
                    }}
                  />
                </label>
                <label>
                  <span>PIN code</span>
                  <Input
                    required
                    aria-label="PIN code"
                    autoComplete="postal-code"
                    className={checkoutField}
                    value={shipping.postalCode}
                    onChange={(e) => {
                      shippingTouched.current = true;
                      setShipping({ ...shipping, postalCode: toDigits(e.target.value, 6) });
                    }}
                    inputMode="numeric"
                    pattern="^[0-9]{6}$"
                    maxLength={6}
                    title="Enter a 6-digit PIN code"
                  />
                </label>
                <div className={styles.checkoutWideField}>
                  <label className="block">
                    <span>State</span>
                    <Input
                      required
                      aria-label="State"
                      className={checkoutField}
                      value={shipping.state}
                      autoComplete="off"
                      onFocus={() => setStateDropdownOpen(true)}
                      onBlur={() => {
                        setTimeout(() => setStateDropdownOpen(false), 120);
                      }}
                      onChange={(e) => {
                        shippingTouched.current = true;
                        setStateDropdownOpen(true);
                        setShipping((prev) => ({ ...prev, state: e.target.value }));
                      }}
                    />
                  </label>
                  {stateDropdownOpen && (
                    <div className="absolute z-20 mt-1.5 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200/80 bg-white shadow-xl">
                      {shippingStateSuggestions.length > 0 ? (
                        shippingStateSuggestions.map((stateName) => (
                          <button
                            key={stateName}
                            type="button"
                            className="w-full px-3.5 py-2.5 text-left text-sm text-slate-700 hover:bg-[#f2f9ef] transition-colors"
                            onMouseDown={() => {
                              shippingTouched.current = true;
                              setShipping((prev) => ({ ...prev, state: stateName }));
                              setStateDropdownOpen(false);
                            }}
                          >
                            {stateName}
                          </button>
                        ))
                      ) : (
                        <div className="px-3 py-2 text-sm text-slate-500">No matching state found</div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {showSaveDefault && customer?.id && (
                <label className={styles.checkoutSaveAddress}>
                  <input
                    type="checkbox"
                    checked={saveAsDefault}
                    onChange={(e) => setSaveAsDefault(e.target.checked)}
                    disabled={savingAddress}
                    className="h-4 w-4 rounded border-slate-300 text-[var(--oweg-green)] focus:ring-[var(--oweg-green)]"
                  />
                  <span>Save this as default address for next time</span>
                  {savingAddress && <span className="text-xs text-slate-400">Saving...</span>}
                </label>
              )}
            </section>

            <section className={checkoutCard}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#2c342f]">Billing details</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Invoice address for this order</p>
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-600 shrink-0 rounded-full bg-[#f7faf5] border border-slate-200/60 px-3 py-1.5">
                  <input
                    type="checkbox"
                    checked={billingSame}
                    onChange={(e) => {
                      billingTouched.current = true;
                      const checked = e.target.checked;
                      setBillingSame(checked);
                      if (checked) {
                        setBilling({ ...shipping });
                      }
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-[var(--oweg-green)] focus:ring-[var(--oweg-green)]"
                  />
                  Same as shipping
                </label>
              </div>
              {!billingSame && (
                <div className="grid md:grid-cols-2 gap-3.5 md:gap-4" onChangeCapture={() => { billingTouched.current = true; }}>
                  <Input
                    required
                    aria-label="First name"
                    placeholder="First name"
                    className={checkoutField}
                    value={billing.firstName}
                    onChange={(e) => setBilling({ ...billing, firstName: e.target.value })}
                  />
                  <Input
                    aria-label="Last name"
                    placeholder="Last name"
                    className={checkoutField}
                    value={billing.lastName}
                    onChange={(e) => setBilling({ ...billing, lastName: e.target.value })}
                  />
                  <Input
                    required
                    type="email"
                    aria-label="Email"
                    placeholder="Email"
                    value={billing.email}
                    onChange={(e) => setBilling({ ...billing, email: normalizeEmail(e.target.value) })}
                    onBlur={(e) => setBilling((prev) => ({ ...prev, email: normalizeEmail(e.target.value) }))}
                    inputMode="email"
                    title="Enter a valid email address"
                    readOnly={!!customer?.email}
                    className={
                      customer?.email
                        ? `${checkoutField} bg-slate-50 cursor-not-allowed`
                        : checkoutField
                    }
                    aria-readonly={!!customer?.email}
                  />
                  <Input
                    required
                    type="tel"
                    aria-label="Phone"
                    placeholder="Phone"
                    className={checkoutField}
                    value={billing.phone}
                    onChange={(e) => setBilling({ ...billing, phone: toDigits(e.target.value, 10) })}
                    inputMode="numeric"
                    pattern="^[0-9]{10}$"
                    maxLength={10}
                    title="Enter a 10-digit phone number"
                  />
                  <Input
                    required
                    aria-label="Address line 1"
                    placeholder="Address line 1"
                    className={`md:col-span-2 ${checkoutField}`}
                    value={billing.address1}
                    onChange={(e) => setBilling({ ...billing, address1: e.target.value })}
                  />
                  <Input
                    aria-label="Address line 2"
                    placeholder="Address line 2"
                    className={`md:col-span-2 ${checkoutField}`}
                    value={billing.address2}
                    onChange={(e) => setBilling({ ...billing, address2: e.target.value })}
                  />
                  <Input
                    required
                    aria-label="City"
                    placeholder="City"
                    className={checkoutField}
                    value={billing.city}
                    onChange={(e) => setBilling({ ...billing, city: e.target.value })}
                  />
                  <div className="relative">
                    <Input
                      required
                      aria-label="State"
                      placeholder="State"
                      className={checkoutField}
                      value={billing.state}
                      autoComplete="off"
                      onFocus={() => setBillingStateDropdownOpen(true)}
                      onBlur={() => {
                        setTimeout(() => setBillingStateDropdownOpen(false), 120);
                      }}
                      onChange={(e) => {
                        setBillingStateDropdownOpen(true);
                        setBilling((prev) => ({ ...prev, state: e.target.value }));
                      }}
                    />
                    {billingStateDropdownOpen && (
                      <div className="absolute z-20 mt-1.5 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200/80 bg-white shadow-xl">
                        {billingStateSuggestions.length > 0 ? (
                          billingStateSuggestions.map((stateName) => (
                            <button
                              key={stateName}
                              type="button"
                              className="w-full px-3.5 py-2.5 text-left text-sm text-slate-700 hover:bg-[#f2f9ef] transition-colors"
                              onMouseDown={() => {
                                setBilling((prev) => ({ ...prev, state: stateName }));
                                setBillingStateDropdownOpen(false);
                              }}
                            >
                              {stateName}
                            </button>
                          ))
                        ) : (
                          <div className="px-3 py-2 text-sm text-slate-500">No matching state found</div>
                        )}
                      </div>
                    )}
                  </div>
                  <Input
                    required
                    aria-label="PIN code"
                    placeholder="PIN code"
                    className={checkoutField}
                    value={billing.postalCode}
                    onChange={(e) => setBilling({ ...billing, postalCode: toDigits(e.target.value, 6) })}
                    inputMode="numeric"
                    pattern="^[0-9]{6}$"
                    maxLength={6}
                    title="Enter a 6-digit PIN code"
                  />
                </div>
              )}
            </section>

            <section id="checkout-payment" tabIndex={-1} className={checkoutCard} aria-labelledby="checkout-payment-title">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={styles.checkoutSectionHeading}>
                  <span><CreditCard size={20} aria-hidden="true" /></span>
                  <h2 id="checkout-payment-title">Payment method</h2>
                </div>
                <Image
                  src="/razorpay_logo.png"
                  alt="Secured by Razorpay"
                  width={88}
                  height={24}
                  unoptimized
                  className="opacity-70"
                />
              </div>

              <div className="flex gap-2 p-1 rounded-2xl bg-[#f0f5ef] border border-slate-200/50">
                <button
                  type="button"
                  aria-pressed={paymentMethod === "razorpay"}
                  onClick={() => setPaymentMethod("razorpay")}
                  className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all duration-200 ${
                    paymentMethod === "razorpay" ? paymentTabActive : paymentTabIdle
                  }`}
                >
                  Pay online
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === "cod"}
                  onClick={() => setPaymentMethod("cod")}
                  className={`flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all duration-200 ${
                    paymentMethod === "cod" ? paymentTabActive : paymentTabIdle
                  }`}
                >
                  Cash on delivery
                </button>
              </div>

              {paymentMethod === "razorpay" ? (
                <div className="rounded-xl border border-slate-200/60 bg-[#f7faf5] px-4 py-3.5 space-y-1">
                  <p className="text-sm font-medium text-[#2c342f]">
                    You&apos;ll pay securely with Razorpay
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Choose UPI, card, net banking or wallet in Razorpay after you select Pay securely.
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-600 rounded-xl border border-slate-200/60 bg-[#f7faf5] px-4 py-3.5">
                  Cash on delivery — pay when your order arrives. No online payment needed.
                </p>
              )}
            </section>

            <section className={checkoutCard}>
              <h2 className="text-lg font-semibold text-[#2c342f]">Partner Code</h2>
              {referralLoading ? (
                <p className="text-sm text-slate-500">Loading partner code...</p>
              ) : referralCodeApplied && referralCode ? (
                <div className="flex items-center justify-between bg-[#f2f9ef] border border-[var(--oweg-green)]/25 rounded-xl p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--oweg-green)]/15 text-[var(--oweg-green-dark)] text-sm font-bold">✓</span>
                    <div>
                      <p className="text-sm font-medium text-[#2a5d00]">Partner Code applied and locked</p>
                      <p className="text-xs text-[var(--oweg-green-dark)] font-semibold">{referralCode} {referralAgentName ? `(${referralAgentName})` : ""}</p>
                    </div>
                  </div>
                  <span className="text-xs text-[#2a5d00] bg-white/80 border border-[var(--oweg-green)]/20 px-2.5 py-1 rounded-full font-medium">Locked</span>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input
                    aria-label="Enter Partner Code (optional)"
                    placeholder="Enter Partner Code (optional)"
                    value={referralCode}
                    onChange={(e) => setReferralCode(e.target.value)}
                    className={`uppercase flex-1 ${checkoutField}`}
                  />
                  <Button 
                    type="button" 
                    onClick={handleApplyReferral}
                    disabled={referralValidating || checkingLink || !referralCode.trim()}
                    className="rounded-xl bg-[#2c342f] text-white hover:bg-[#1f2622] px-5"
                  >
                    {referralValidating ? "Checking..." : "Apply"}
                  </Button>
                </div>
              )}
            </section>

            {/* AFFILIATE CODE (customer-shared "?ref=") — independent of the
                partner code section above. */}
            <details className={styles.checkoutOption} open={affiliateOpen} onToggle={(e) => setAffiliateOpen(e.currentTarget.open)}>
              <CheckoutOption icon={Link2} title="Affiliate Code" applied={affiliateCodeApplied}
                hint={affiliateCodeApplied ? affiliateCode : affiliateValidating ? "Checking your code…"
                  : affiliateError ? "Code not applied. View details." : "Add a code from a friend or shared link"} />
              <div className={styles.checkoutOptionBody}>
              {affiliateCodeApplied && affiliateCode ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[#f2f9ef] p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--oweg-green)]/15 text-[var(--oweg-green-dark)] text-sm font-bold">✓</span>
                    <div>
                      <p className="text-sm font-medium text-[#2a5d00]">Affiliate Code applied</p>
                      <p className="text-xs text-[var(--oweg-green-dark)] font-semibold [overflow-wrap:anywhere]">
                        {affiliateCode}{affiliateName ? ` · ${affiliateName}` : ""}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearAffiliate}
                    className="min-h-11 px-2 text-sm font-semibold text-[var(--oweg-green-dark)] underline underline-offset-2"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-sm text-[#52685e]">Shared links apply the code automatically. If you received a code separately, enter it here.</p>
                  <div className="flex gap-2">
                    <Input
                      aria-label="Enter Affiliate Code (optional)"
                      placeholder="Enter Affiliate Code (optional)"
                      value={affiliateCode}
                      disabled={affiliateValidating}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        if (!affiliateValidating && !cartLoadError && !loadingCart && affiliateCode.trim()) {
                          setAffiliateRequest(affiliateCode.trim().toUpperCase());
                        }
                      }}
                      onChange={(e) => {
                        setAffiliateRequest(null);
                        setAffiliateCodeCleared(true);
                        setAffiliateCode(e.target.value.toUpperCase());
                        if (affiliateError) setAffiliateError(null);
                      }}
                      className={`uppercase min-w-0 flex-1 ${checkoutField}`}
                      maxLength={32}
                    />
                    <Button
                      type="button"
                      onClick={() => setAffiliateRequest(affiliateCode.trim().toUpperCase())}
                      disabled={affiliateValidating || !affiliateCode.trim() || cartLoadError || loadingCart}
                      className={`px-5 ${checkoutCta}`}
                    >
                      {affiliateValidating ? "Checking…" : affiliateError ? "Retry" : "Apply"}
                    </Button>
                  </div>
                  {affiliateError ? (
                    <p role="alert" className="text-sm text-red-700">{affiliateError}</p>
                  ) : null}
                </>
              )}
              </div>
            </details>

            {/* WALLET COINS SECTION */}
            {customer && (
              <details className={styles.checkoutOption}>
                <CheckoutOption icon={Coins} title="Wallet Coins" applied={coinDiscount > 0}
                  hint={walletLoading ? "Checking your balance…" : walletUnavailable ? "Balance unavailable"
                    : coinDiscount > 0 ? `Saving ${formatInr(coinDiscount)}`
                    : `${walletBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })} coins available${maxUsableCoins > 0 ? ` · Save ${formatInr(maxUsableCoins)}` : ""}`} />
                <div className={styles.checkoutOptionBody}>
                {walletLoading ? (
                  <p className="text-sm text-slate-500">Loading wallet...</p>
                ) : walletUnavailable ? (
                  <p role="alert" className="text-sm text-red-700">We couldn’t load your wallet. Refresh the page to try again.</p>
                ) : walletBalance > 0 ? (
                  <div className="space-y-3">
                    {/* Available Balance */}
                    {walletBalance > 0 && (
                      <div className="flex items-center justify-between bg-amber-50/90 border border-amber-200/70 rounded-xl p-3.5">
                        <div>
                          <p className="text-sm font-medium text-amber-900">Available Balance</p>
                          <p className="text-lg font-bold text-amber-800">{walletBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })} coins</p>
                          <p className="text-xs text-amber-700/80">1 coin = ₹1 discount</p>
                        </div>
                        {walletExpiring > 0 && (
                          <div className="text-right">
                            <p className="text-xs text-red-500">⏰ {Math.round(walletExpiring)} expiring soon</p>
                          </div>
                        )}
                      </div>
                    )}
                    {walletAdjustmentMessage && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200/70 rounded-xl p-2.5">
                        {walletAdjustmentMessage}
                      </div>
                    )}



                    <label className="flex items-center gap-3 p-3.5 border border-slate-200/70 rounded-xl cursor-pointer hover:bg-[#f7faf5] transition-colors">
                      <input
                        type="checkbox"
                        checked={useCoins}
                        onChange={(e) => {
                          const isChecked = e.target.checked;

                          if (isChecked) {
                            if (!customer?.id) {
                              toast.error("Please sign in to redeem wallet coins.");
                              return;
                            }
                            const maxCoins = maxUsableCoins;
                            if (maxCoins <= 0) {
                              toast.error("Add items to checkout before applying coins.");
                              return;
                            }
                            setUseCoins(true);
                            setCoinsToUse(maxCoins);
                          } else {
                            setUseCoins(false);
                            setCoinsToUse(0);
                          }
                        }}
                        className="w-4 h-4 text-[var(--oweg-green)] rounded border-slate-300 focus:ring-[var(--oweg-green)]"
                        disabled={!walletCanRedeem || maxUsableCoins <= 0}
                      />
                      <div className="flex-1">
                        <p className="text-sm font-medium text-[#2c342f]">
                          Use {maxUsableCoins} coins
                        </p>
                        <p className="text-xs text-[var(--oweg-green-dark)] font-medium">
                          Save ₹{maxUsableCoins}
                        </p>
                      </div>
                    </label>

                    {useCoins && (
                      <div className="flex items-center gap-2 bg-[#f2f9ef] border border-[var(--oweg-green)]/25 rounded-xl p-3.5">
                        <span className="text-[var(--oweg-green-dark)]">✓</span>
                        <p className="text-sm text-[#2a5d00]">
                          <strong>{coinDiscount} coins</strong> will be deducted from your wallet after payment succeeds.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-sm text-slate-500 bg-[#f7faf5] rounded-xl p-3.5 border border-slate-200/50">
                    <p>Use your coins on a future order. 1 coin = ₹1 off.</p>
                  </div>
                )}
                {expectedCoins > 0 && (
                  <p className="text-sm text-[#52685e]">
                    Earn <strong className="text-[#145448]">{expectedCoins} coins</strong> after delivery ({PURCHASE_COIN_RATE * 100}% of product value).
                  </p>
                )}
                </div>
              </details>
            )}
              </>
            )}
          </div>

          <div className={styles.checkoutSummary}>
            <section id="checkout-review" tabIndex={-1} className={checkoutCard} aria-labelledby="checkout-review-title">
              <div className={styles.checkoutSectionHeading}>
                <span><ShoppingBag size={20} aria-hidden="true" /></span>
                <h2 id="checkout-review-title">Order summary</h2>
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/60 overflow-hidden bg-[#fafcf9]">
                {cartItems.map((item) => (
                  <div key={item.id} className="flex items-center gap-3 p-3.5">
                    <div className="h-14 w-14 rounded-xl bg-white border border-slate-100 relative overflow-hidden shadow-sm">
                      {item.thumbnail ? (
                        <Image src={item.thumbnail} alt={item.title} fill className="object-contain" />
                      ) : null}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[#2c342f] line-clamp-2">{item.title}</p>
                      {cartVariantLabel(item) && <p className="mt-1 text-xs text-[#5f7168]">{cartVariantLabel(item)}</p>}
                      <p className="text-xs text-slate-500 mt-0.5">Qty {item.quantity}</p>
                    </div>
                    <div className="text-sm font-semibold text-[#2c342f]">
                      {formatInr((item.unit_price || 0) * (item.quantity || 1))}
                    </div>
                  </div>
                ))}
                {!isBuyNow && expiredCustomerId && !customerId ? (
                  <p className="p-4 text-sm text-slate-600">Sign in again to see your cart.</p>
                ) : !isBuyNow && !online ? (
                  <p role="status" className="p-4 text-sm text-slate-600">Reconnect to check your cart and continue.</p>
                ) : loadingCart ? (
                  <div role="status" className="p-3.5 text-sm text-slate-600">
                    {cartItems.length === 0 && (
                      <div aria-hidden="true" className="mb-3 flex items-center gap-3 motion-safe:animate-pulse">
                        <div className="size-14 shrink-0 rounded-xl bg-slate-200/70" />
                        <div className="flex-1 space-y-2">
                          <div className="h-3 w-3/4 rounded bg-slate-200/70" />
                          <div className="h-3 w-1/3 rounded bg-slate-200/70" />
                        </div>
                        <div className="h-3 w-12 rounded bg-slate-200/70" />
                      </div>
                    )}
                    {cartSlow ? "Your order summary is taking a little longer to load." : "Loading your order summary…"}
                  </div>
                ) : cartLoadError ? (
                  <div className="p-4 text-sm text-slate-700">
                    <p role="alert">We couldn’t load your cart.</p>
                    <button type="button" onClick={() => setCartRetry(attempt => attempt + 1)} className="mt-2 min-h-11 font-semibold text-[#145448] underline">
                      Try again
                    </button>
                  </div>
                ) : !cartItems.length ? (
                  <p className="p-4 text-sm text-slate-600">No items in cart</p>
                ) : null}
              </div>
              {customer ? (
                oweg10Status.canApply ? (
                  <div className="rounded-xl border border-[var(--oweg-green)]/30 bg-[#f2f9ef] p-4">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={oweg10Applied}
                        onChange={(e) => {
                          setOweg10Applied(e.target.checked);
                          if (promoCodeInput.trim() === OWEG10_CODE) {
                            setPromoCodeInput("");
                            setPromoError(null);
                          }
                        }}
                        className="mt-1 h-4 w-4 rounded text-[var(--oweg-green)] border-slate-300 focus:ring-[var(--oweg-green)]"
                      />
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-[#2a5d00]">
                          {oweg10Applied ? `${OWEG10_CODE} applied · Saved ${formatInr(oweg10Discount)}` : `Apply ${OWEG10_CODE} for 10% off`}
                        </p>
                      </div>
                    </label>
                  </div>
                ) : oweg10Status.pending ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                    {OWEG10_CODE} is already being processed for this account. Complete the current checkout or wait a few minutes.
                  </div>
                ) : oweg10Status.consumed ? (
                  <p className="text-xs text-slate-600">OWEG10 has already been used on this account.</p>
                ) : null
              ) : (
                <div className="rounded-xl border border-slate-200/70 bg-[#f7faf5] px-4 py-3 text-xs text-slate-600">
                  Eligible accounts can use {OWEG10_CODE} for 10% off once.
                </div>
              )}
              <details className={`${styles.checkoutOption} ${styles.checkoutCoupon}`} open={couponOpen} onToggle={(e) => setCouponOpen(e.currentTarget.open)}>
                <CheckoutOption icon={TicketPercent} title="Coupon Code" applied={Boolean(promoApplied)}
                  hint={promoApplied ? `${promoApplied.code} · Save ${formatInr(promoDiscount)}`
                    : promoValidating ? "Checking your coupon…" : promoError ? "Coupon not applied. View details." : "Enter a code for a discount"} />
                <div className={styles.checkoutOptionBody}>
                  {promoApplied ? (
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 break-words text-sm text-[#145448]">{promoApplied.label}</p>
                      <button
                        type="button"
                        className="min-h-11 text-sm font-semibold text-[#145448] underline underline-offset-2"
                        onClick={() => {
                          setPromoApplied(null);
                          setPromoCodeInput("");
                          setPromoError(null);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Input
                        value={promoCodeInput}
                        onChange={(e) => {
                          setPromoCodeInput(e.target.value.toUpperCase());
                          setPromoError(null);
                        }}
                        aria-label="Coupon Code"
                        placeholder="Enter code"
                        className={`min-w-0 flex-1 ${checkoutField}`}
                        disabled={promoValidating}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            if (!promoValidating && !loadingCart && !cartLoadError && activeTotals.subtotal > 0) void applyCheckoutPromo();
                          }
                        }}
                      />
                      <button type="button" className={checkoutCta}
                        onClick={() => void applyCheckoutPromo()}
                        disabled={promoValidating || !promoCodeInput.trim() || loadingCart || cartLoadError || activeTotals.subtotal <= 0}>
                        {promoValidating ? "Checking…" : "Apply"}
                      </button>
                    </div>
                  )}
                  {promoError && <p role="alert" className="text-sm text-red-700">{promoError}</p>}
                </div>
              </details>
              <div className="space-y-2.5 text-sm text-slate-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-semibold text-[#2c342f]">{formatInr(activeTotals.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Shipping</span>
                  <span className="font-semibold text-[#2c342f]">
                    {activeTotals.shipping === 0 ? "Free" : formatInr(activeTotals.shipping)}
                  </span>
                </div>
                {oweg10Discount > 0 && (
                  <div className="flex justify-between text-[var(--oweg-green-dark)]">
                    <span>{OWEG10_CODE} discount</span>
                    <span className="font-semibold">-{formatInr(oweg10Discount)}</span>
                  </div>
                )}
                {promoDiscount > 0 && (
                  <div className="flex justify-between text-[var(--oweg-green-dark)]">
                    <span>{promoApplied?.code || "Promo"} discount</span>
                    <span className="font-semibold">-{formatInr(promoDiscount)}</span>
                  </div>
                )}
                {/* Coin Discount Line */}
                {useCoins && coinDiscount > 0 && (
                  <div className="flex justify-between text-[var(--oweg-green-dark)]">
                    <span><img src="/uploads/coin/coin.png" alt="Coin" className="w-5 h-5 inline-block object-contain mr-1" /> Coin Discount</span>
                    <span className="font-semibold">-{formatInr(coinDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-[#2c342f] pt-3 mt-1 border-t border-slate-200/80">
                  <span>Total</span>
                  <span className="text-lg">{formatInr(payableTotal)}</span>
                </div>
                {totalsLoading && (
                  <div className="space-y-2">
                    <p className="text-xs text-slate-600">Updating order totals…</p>
                    <div className={styles.pendingTrack} role="progressbar" aria-label="Updating order totals">
                      <span aria-hidden="true" />
                    </div>
                  </div>
                )}
                {totalWarning && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-xl p-2.5">
                    {totalWarning}
                  </div>
                )}
              </div>

              {customer && <p className="text-[11px] text-center text-amber-700/90 font-medium">
                {paymentMethod === "cod"
                  ? "Review before you place your order"
                  : "Review before you pay"}
              </p>}
              <div aria-live="polite" aria-atomic="true" className="hidden text-sm md:block">
                {customer && formError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{formError}{reviewCart}</p>}
                {checkoutSlow && <p className="text-slate-600">Checkout is taking longer than usual. Keep this page open.</p>}
              </div>
              {customer && <Button
                type="submit"
                className={`w-full py-3.5 text-base ${checkoutCta} ${styles.checkoutInlineAction}`}
                disabled={payDisabled}
                loading={processing}
                loadingText={payButtonLabel}
              >
                {payButtonLabel}
              </Button>}
            </section>
          </div>
        </form>

        <div className={styles.mobilePayBar}>
          <div aria-live="polite" aria-atomic="true" className="px-4 text-xs">
            {customer && formError && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{formError}{reviewCart}</p>}
            {checkoutSlow && <p className="pt-2 text-slate-600">Checkout is taking longer than usual.</p>}
          </div>
          <div className={styles.checkoutPayContent}>
            <div className={styles.checkoutPayTotal}>
              <a href="#checkout-review" aria-label="View order summary">
                <span>Total payable <ArrowDown size={13} aria-hidden="true" /></span>
                <strong>{formatInr(payableTotal)}</strong>
              </a>
              {totalsLoading ? (
                <p className="text-[11px] text-slate-400">Updating totals…</p>
              ) : null}
            </div>
            <Button
              type={customer ? "submit" : "button"}
              form={customer ? "checkout-form" : undefined}
              className={`${styles.checkoutMobileAction} ${checkoutCta}`}
              onClick={customer ? undefined : openCheckoutLogin}
              disabled={customer ? payDisabled : false}
              loading={processing}
              loadingText={
                paymentMethod === "cod" ? "Placing order…" : "Processing…"
              }
            >
              {!customer
                ? (expiredCustomerId ? "Sign in again" : "Sign in to continue")
                : processing
                  ? paymentMethod === "cod"
                  ? "Placing order…"
                  : "Processing…"
                : paymentMethod === "cod"
                  ? "Place COD order"
                  : "Pay securely"}
            </Button>
          </div>
        </div>
      </div>
      <CustomerLoginModal
        open={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        signupRedirectPath={`/checkout${searchParams?.toString() ? `?${searchParams.toString()}` : ""}`}
        onSuccess={() => setLoginModalOpen(false)}
      />
      {paymentReceivedOverlay ? (
        <div
          className="fixed inset-0 z-[2000] flex items-center justify-center bg-white/95 backdrop-blur-sm px-6"
        >
          <div className="w-full max-w-sm text-center">
            <BrandLoader compact label="Confirming your order…" />
            <p className="text-lg font-semibold text-[#2c342f]">Payment received</p>
            <p className="mt-2 text-sm text-slate-600">Keep this page open while we verify your order.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <BrandLoader label="Getting checkout ready…" />
      }
    >
      <CheckoutPageInner />
    </Suspense>
  );
}




