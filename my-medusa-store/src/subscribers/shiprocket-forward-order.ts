import { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import ShiprocketService from "../services/shiprocket"
import { isShiprocketEligibleOrder } from "../lib/vendor-order-visibility"
import { courierFacingOrderId } from "../lib/vendor-order-workflow"

export default async function shiprocketForwardOrderSubscriber({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  if (process.env.SHIPROCKET_AUTO_FORWARD !== "true") {
    console.log(`[Shiprocket] Auto-forward disabled for order ${data.id}`)
    return
  }

  try {
    console.log(`[Shiprocket] Auto-forward enabled for order ${data.id}`)
    const shiprocket = new ShiprocketService()
    const orderModuleService = container.resolve(Modules.ORDER)

    const order = await orderModuleService.retrieveOrder(data.id, {
      relations: ["items", "shipping_address", "billing_address"],
    })

    if (!isShiprocketEligibleOrder(order as any)) {
      console.log(
        `[Shiprocket] Skipping auto-forward for ineligible order ${order.id} (draft/unpaid/failed/unconfirmed)`
      )
      return
    }

    const productIds = Array.from(
      new Set((order.items || []).map((item: any) => item.product_id).filter(Boolean))
    )
    if (productIds.length) {
      try {
        const pgConnection = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
        const vendorProducts = await pgConnection.raw(
          `SELECT id FROM product WHERE id = ANY(?) AND metadata->>'vendor_id' IS NOT NULL LIMIT 1`,
          [productIds]
        )
        if (vendorProducts?.rows?.length) {
          console.log(`[Shiprocket] Skipping auto-forward for vendor order ${order.id}`)
          return
        }
      } catch (vendorCheckError: any) {
        console.warn(`[Shiprocket] Vendor product check failed for ${order.id}:`, vendorCheckError?.message)
      }
    }

    console.log(`[Shiprocket] Building forward shipment for order ${order.id}`)

    const pickupLocation = process.env.SHIPROCKET_PICKUP_LOCATION
    if (!pickupLocation) {
      throw new Error("SHIPROCKET_PICKUP_LOCATION is required for forward shipments.")
    }

    const defaultLength = Number(process.env.SHIPROCKET_DEFAULT_LENGTH || 10)
    const defaultBreadth = Number(process.env.SHIPROCKET_DEFAULT_BREADTH || 10)
    const defaultHeight = Number(process.env.SHIPROCKET_DEFAULT_HEIGHT || 10)
    const defaultWeight = Number(process.env.SHIPROCKET_DEFAULT_WEIGHT || 0.5)
    const firstName = order.shipping_address?.first_name || "Customer"
    const lastName = order.shipping_address?.last_name || "Customer"
    const phoneDigits = String(order.shipping_address?.phone || "").replace(/\\D/g, "")
    const billingPhone = phoneDigits.length > 10 ? phoneDigits.slice(-10) : phoneDigits

    const metadata = order.metadata || {}
    const paymentMethodRaw = String((metadata as any).payment_method || "").toLowerCase()
    const paymentMethod = paymentMethodRaw === "cod" ? "COD" : "Prepaid"

    const payload = {
      order_id: courierFacingOrderId(order as any, ""),
      order_date: new Date(order.created_at || Date.now()).toISOString(),
      pickup_location: pickupLocation,
      billing_customer_name: `${firstName} ${lastName}`.trim(),
      billing_first_name: firstName,
      billing_last_name: lastName,
      billing_address: order.shipping_address?.address_1 || "",
      billing_address_2: order.shipping_address?.address_2 || "",
      billing_city: order.shipping_address?.city || "",
      billing_pincode: order.shipping_address?.postal_code || "",
      billing_state: order.shipping_address?.province || "",
      billing_country: order.shipping_address?.country_code || "IN",
      billing_email: order.email || "",
      billing_phone: billingPhone,
      shipping_is_billing: true,
      length: defaultLength,
      breadth: defaultBreadth,
      height: defaultHeight,
      weight: defaultWeight,
      order_items: (order.items || []).map((item: any) => {
        const unitsRaw =
          item?.quantity?.value ?? item?.raw_quantity?.value ?? item?.quantity
        const unitsNum =
          typeof unitsRaw === "string" ? parseFloat(unitsRaw) : Number(unitsRaw)
        const units =
          Number.isFinite(unitsNum) && unitsNum > 0 ? Math.max(1, Math.round(unitsNum)) : 1
        const priceRaw = item?.unit_price?.value ?? item?.unit_price
        const priceNum =
          typeof priceRaw === "string" ? parseFloat(priceRaw) : Number(priceRaw)
        return {
          name: item.title || "Item",
          sku: item.variant_sku || item.id || "SKU",
          units,
          selling_price: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0,
        }
      }),
      payment_method: paymentMethod,
      sub_total: (order.items || []).reduce((sum: number, item: any) => {
        const unitsRaw =
          item?.quantity?.value ?? item?.raw_quantity?.value ?? item?.quantity
        const unitsNum =
          typeof unitsRaw === "string" ? parseFloat(unitsRaw) : Number(unitsRaw)
        const units =
          Number.isFinite(unitsNum) && unitsNum > 0 ? Math.max(1, Math.round(unitsNum)) : 1
        const priceRaw = item?.unit_price?.value ?? item?.unit_price
        const priceNum =
          typeof priceRaw === "string" ? parseFloat(priceRaw) : Number(priceRaw)
        const price = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0
        return sum + price * units
      }, 0),
    }

    const response = await shiprocket.createForwardShipment(payload as any)
    console.log(`[Shiprocket] Forward shipment created for order ${order.id}`)

    await orderModuleService.updateOrders(order.id, {
      metadata: {
        ...metadata,
        shiprocket_order_id: (response as any)?.order_id || (response as any)?.data?.order_id || null,
        shiprocket_awb: (response as any)?.awb || (response as any)?.data?.awb || null,
        shiprocket_status: "created",
      },
    })
    console.log(`[Shiprocket] Stored Shiprocket IDs for order ${order.id}`)
  } catch (error) {
    console.error("Shiprocket forward shipment failed:", error)
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
