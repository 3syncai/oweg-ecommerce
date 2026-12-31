import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import axios from 'axios'
import { cartFlashSale, priceCartPayload } from '@/lib/cart-flash-prices'
import { CART_COOKIE, cartCookieOptions } from '@/lib/cart-cookie'
const GUEST_CART_HEADER = "x-guest-cart-id"
const SALES_CHANNEL_ID =
  process.env.NEXT_PUBLIC_MEDUSA_SALES_CHANNEL_ID || process.env.MEDUSA_SALES_CHANNEL_ID
const REGION_ID =
  process.env.NEXT_PUBLIC_MEDUSA_REGION_ID || process.env.MEDUSA_REGION_ID
const MAX_QUANTITY_PER_ITEM = 10

async function backend(path: string, init?: RequestInit) {
  const base = (process.env.MEDUSA_BACKEND_URL || process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "http://localhost:9000").replace(/\/$/, "")
  const headers: Record<string, string> = {
    "content-type": "application/json",
  }
  const pk = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || process.env.MEDUSA_PUBLISHABLE_KEY || process.env.MEDUSA_PUBLISHABLE_API_KEY
  const sc = process.env.NEXT_PUBLIC_MEDUSA_SALES_CHANNEL_ID || process.env.MEDUSA_SALES_CHANNEL_ID
  if (pk) headers["x-publishable-api-key"] = pk
  if (sc) headers["x-sales-channel-id"] = sc
  
  const method = init?.method || 'GET'
  const url = `${base}${path}`
  
  try {
    const response = await axios({
      method: method.toLowerCase() as 'get' | 'post' | 'put' | 'delete' | 'patch',
      url,
      headers: { ...headers, ...(init?.headers as Record<string, string>) },
      data: init?.body ? (typeof init.body === 'string' ? (() => {
        try {
          return JSON.parse(init.body)
        } catch {
          return init.body
        }
      })() : init.body) : undefined,
      timeout: 15_000,
      validateStatus: () => true, // Don't throw on any status
    })
    
    // Convert axios response to fetch-like response
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      statusText: response.statusText,
      json: async () => response.data,
      text: async () => typeof response.data === 'string' ? response.data : JSON.stringify(response.data),
    } as Response
  } catch (error) {
    // Return error response
    return {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      json: async () => ({ error: error instanceof Error ? error.message : 'Unknown error' }),
      text: async () => error instanceof Error ? error.message : 'Unknown error',
    } as Response
  }
}

export const dynamic = "force-dynamic"

async function getFlashSaleData() {
  try { return await cartFlashSale() } catch { return null }
}

async function getExistingCartId(req: NextRequest) {
  const c = await cookies()
  return c.get(CART_COOKIE)?.value || req.headers.get(GUEST_CART_HEADER) || undefined
}

type CartItem = { variant_id: string; quantity: number; metadata?: Record<string, unknown> }

function createCartWithItem(item: CartItem) {
  return backend("/store/carts", {
    method: "POST",
    body: JSON.stringify({
      ...(SALES_CHANNEL_ID ? { sales_channel_id: SALES_CHANNEL_ID } : {}),
      ...(REGION_ID ? { region_id: REGION_ID } : {}),
      items: [item],
    }),
  })
}

async function addLineItemRequest(cartId: string, body: CartItem) {
  return backend(`/store/carts/${encodeURIComponent(cartId)}/line-items`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

type SellerOffer = {
  variant_id: string
  available: number
  price: number
  flash_sale?: { flash_sale_price: number }
}

function cheapestAvailableVariant(offers: SellerOffer[], variantId: string, quantity: number, flash: Awaited<ReturnType<typeof getFlashSaleData>>) {
  const products = flash?.active && Array.isArray(flash.products)
    ? flash.products as Array<{ variant_id: string; flash_sale_price: number }>
    : []
  const flashPrices = new Map(products.map(product => [product.variant_id, product.flash_sale_price] as const))
  const effectivePrice = (offer: SellerOffer) => Math.min(flashPrices.get(offer.variant_id) ?? offer.price, offer.price)
  return offers.filter(offer => offer.available >= quantity)
    .sort((a, b) => effectivePrice(a) - effectivePrice(b) || b.available - a.available)[0]?.variant_id || variantId
}

async function readErrorPayload(res: Response) {
  try {
    return await res.json()
  } catch {
    try {
      return await res.text()
    } catch {
      return null
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const variant_id: string = body.variant_id
    const quantity: number = Number(body.quantity ?? 1)
    if (typeof variant_id !== "string" || !variant_id.trim()) return NextResponse.json({ error: "variant_id required" }, { status: 400 })
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_ITEM) {
      return NextResponse.json({ error: `Maximum ${MAX_QUANTITY_PER_ITEM} units per item` }, { status: 400 })
    }
    const hasExpectedFlashPrice = body.expected_flash_price !== undefined
    const sellerPinned = body.seller_selected === true || hasExpectedFlashPrice
    const offerQuery = new URLSearchParams({ variant_id })
    if (hasExpectedFlashPrice) {
      offerQuery.set("deals", "1")
      offerQuery.set("quantity", String(quantity))
      offerQuery.set("pincode", String(body.delivery_pincode ?? ""))
    }
    const offersPath = `/store/catalog-offers?${offerQuery}`
    const flashPrices = sellerPinned ? Promise.resolve(null) : getFlashSaleData()
    const cartIdPromise = getExistingCartId(req)
    const existingCartPromise = cartIdPromise.then((id) =>
      id ? backend(`/store/carts/${encodeURIComponent(id)}`) : null
    )
    const offersPromise = backend(offersPath)
    let offersRes = await offersPromise
    // Preserve the fallback to the requested seller if automatic selection fails.
    const canSelectSeller = !sellerPinned && offersRes.ok
    if (!sellerPinned && !offersRes.ok) offersRes = await backend(offersPath)
    if (!offersRes.ok) {
      return NextResponse.json({ error: "Unable to verify seller stock. Please try again." }, { status: 503 })
    }
    const offerData = await offersRes.json() as { offers?: SellerOffer[] } | null
    const offers = offerData?.offers ?? []
    const selectedVariantId = canSelectSeller
      ? cheapestAvailableVariant(offers, variant_id, quantity, await flashPrices)
      : variant_id
    const selectedOffer = offers.find(offer => offer.variant_id === selectedVariantId)
    if (!selectedOffer || !Number.isFinite(Number(selectedOffer.available)) || Number(selectedOffer.available) < quantity) {
      return NextResponse.json({ error: "This item is out of stock or has insufficient stock from this seller" }, { status: 409 })
    }
    if (hasExpectedFlashPrice && selectedOffer.flash_sale?.flash_sale_price !== body.expected_flash_price) {
      return NextResponse.json({ error: "This deal has changed. Open the product to review current seller prices." }, { status: 409 })
    }
    const itemBody = { variant_id: selectedVariantId, quantity, ...(sellerPinned ? { metadata: { seller_selected: true } } : {}) }
    let cartId = await cartIdPromise
    let existingQuantity = 0
    if (cartId) {
      const existingCartRes = await existingCartPromise
      if (existingCartRes?.ok) {
        const existingCart = await existingCartRes.json() as { cart?: { items?: Array<{ variant_id?: string; quantity?: number }> } }
        existingQuantity = existingCart.cart?.items
          ?.filter(item => item.variant_id === selectedVariantId)
          .reduce((total, item) => total + (Number(item.quantity) || 0), 0) || 0
        if (existingQuantity + quantity > MAX_QUANTITY_PER_ITEM) {
          return NextResponse.json({ error: `Maximum ${MAX_QUANTITY_PER_ITEM} units per item` }, { status: 400 })
        }
      } else if (existingCartRes && existingCartRes.status !== 404 && existingCartRes.status !== 410) {
        return NextResponse.json({ error: "Unable to verify your current cart. Please try again." }, { status: 503 })
      }
    }
    if (Number(selectedOffer.available) < existingQuantity + quantity) {
      return NextResponse.json({ error: `Only ${selectedOffer.available} units are available from this seller` }, { status: 409 })
    }
    if (hasExpectedFlashPrice && existingQuantity > 0) {
      offerQuery.set("quantity", String(existingQuantity + quantity))
      const response = await backend(`/store/catalog-offers?${offerQuery}`)
      if (!response.ok) return NextResponse.json({ error: "Unable to verify the deal for this quantity." }, { status: 503 })
      const { offers } = await response.json() as { offers: Array<{ variant_id: string; flash_sale?: {flash_sale_price: number} }> }
      if (!offers.some(offer => offer.variant_id === selectedVariantId && offer.flash_sale?.flash_sale_price === body.expected_flash_price)) {
        return NextResponse.json({ error: "This quantity no longer qualifies. Review the current seller offer." }, { status: 409 })
      }
    }
    let res = cartId ? await addLineItemRequest(cartId, itemBody) : await createCartWithItem(itemBody)
    // Recover a deleted cart on an explicit 404. Never replay an ambiguous write.
    if (cartId && res.status === 404) {
      res = await createCartWithItem(itemBody)
      cartId = undefined
    }

    if (!res.ok) {
      const errorPayload = await readErrorPayload(res)
      const message =
        (errorPayload && (errorPayload.error || errorPayload.message)) ||
        `add failed: ${res.status}`
      return NextResponse.json({ error: message, details: errorPayload }, { status: res.status })
    }

    const data = await res.json()
    cartId ??= data.cart?.id
    if (!cartId) throw new Error("cart id missing from backend")
    
    const pricedData = await priceCartPayload(data, hasExpectedFlashPrice)

    // Always persist cart identity after a successful add. Previously we only set
    // the cookie when one already existed, so logged-in users (and cleared-cookie
    // sessions) got guestCartId in JSON but never a cookie — preview stayed empty
    // and quantity PATCH failed with "cart_id not found".
    const payloadWithId = { ...pricedData, guestCartId: cartId, addedVariantId: selectedVariantId }
    const next = NextResponse.json(payloadWithId)
    next.cookies.set(CART_COOKIE, cartId, cartCookieOptions())
    return next
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "failed"
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
