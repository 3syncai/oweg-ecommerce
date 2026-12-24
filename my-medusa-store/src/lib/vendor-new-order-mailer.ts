import { hasPasswordResetMailerConfig } from "./password-reset/config"
import { sendTransactionalEmail } from "./password-reset/mailer"

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function formatVendorNewOrderId(orderId: string) {
  const value = String(orderId || "").trim()
  if (!value) return ""
  return value.startsWith("#") ? value : `#${value}`
}

export function vendorNewOrderEmailContent(orderId: string) {
  const label = formatVendorNewOrderId(orderId)
  const text = [
    "Dear Vendor,",
    "",
    "We would like to inform you that a new order has been received.",
    "",
    `Order ID: ${label}`,
    "",
    "Kindly review the order details and proceed with the necessary processing.",
    "",
    "Thank you for your support.",
    "",
    "Best regards,",
    "OWEG",
  ].join("\n")

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>New order received</title></head>
<body style="margin:0;padding:0;background:#f5f7f4;color:#17322b;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f5f7f4"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;border:1px solid #dce5dc;border-top:4px solid #145448;text-align:left">
      <tr><td style="padding:26px 24px 24px;font-size:15px;line-height:1.7;color:#17322b">
        <p style="margin:0 0 16px">Dear Vendor,</p>
        <p style="margin:0 0 16px">We would like to inform you that a new order has been received.</p>
        <p style="margin:0 0 16px"><strong>Order ID:</strong> ${escapeHtml(label)}</p>
        <p style="margin:0 0 16px">Kindly review the order details and proceed with the necessary processing.</p>
        <p style="margin:0 0 16px">Thank you for your support.</p>
        <p style="margin:0">Best regards,<br>OWEG</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`

  return {
    subject: `New order received: ${label}`,
    heading: "New order received",
    intro: "Dear Vendor,",
    text,
    html,
    orderId: label,
  }
}

export async function sendVendorNewOrderEmail(input: {
  to?: string | null
  orderId: string
}) {
  if (!input.to || !hasPasswordResetMailerConfig()) return { sent: false as const }
  const content = vendorNewOrderEmailContent(input.orderId)
  if (!content.orderId) return { sent: false as const }
  await sendTransactionalEmail({
    to: input.to,
    subject: content.subject,
    heading: content.heading,
    intro: content.intro,
    paragraphs: [
      "We would like to inform you that a new order has been received.",
      `Order ID: ${content.orderId}`,
      "Kindly review the order details and proceed with the necessary processing.",
      "Thank you for your support.",
      "Best regards,",
      "OWEG",
    ],
    previewText: `New order received. Order ID: ${content.orderId}`,
    htmlBody: content.html,
    textBody: content.text,
  })
  return { sent: true as const }
}
