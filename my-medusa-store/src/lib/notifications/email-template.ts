import { storefrontOrigin } from "../../services/order-email/template"

function esc(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** Generic branded notification email, matching the order-email look. All dynamic values are escaped. */
export function renderNotificationEmail(input: {
  title: string
  body: string
  path?: string | null
  actionLabel?: string
  recipientType: "customer" | "vendor" | "admin"
  origin: string
}) {
  const origin = storefrontOrigin(input.origin)
  const actionUrl = input.path ? new URL(input.path, origin).href : null
  const settingsUrl = new URL(input.recipientType === "customer" ? "/account/notifications" : "/", origin).href
  const logoUrl = new URL("/oweg_logo.png", origin).href
  const subject = input.title
  const action = input.actionLabel || "View details"
  const text = [
    "OWEG Online Shopping", input.title, input.body,
    ...(actionUrl ? [`${action}: ${actionUrl}`] : []),
    ...(input.recipientType === "customer" ? [`Manage notification preferences: ${settingsUrl}`] : []),
  ].join("\n\n")
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f7f4;color:#17322b;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f5f7f4"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;border:1px solid #dce5dc;border-top:4px solid #145448;text-align:left">
      <tr><td style="padding:20px 24px;border-bottom:1px solid #e6ebe5"><img src="${esc(logoUrl)}" width="121" height="32" alt="OWEG Online Shopping" style="display:block;border:0"></td></tr>
      <tr><td style="padding:26px 24px 24px">
        <h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:#17322b">${esc(input.title)}</h1>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#43554e;white-space:pre-line">${esc(input.body)}</p>
        ${actionUrl ? `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#145448" style="border-radius:6px"><a href="${esc(actionUrl)}" style="display:inline-block;padding:14px 18px;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none">${esc(action)}</a></td></tr></table>` : ""}
      </td></tr>
      ${input.recipientType === "customer" ? `<tr><td bgcolor="#fafbf9" style="padding:16px 24px;border-top:1px solid #e6ebe5;color:#43554e;font-size:12px;line-height:1.5">You can choose which emails you receive in <a href="${esc(settingsUrl)}" style="color:#145448;font-weight:bold">notification preferences</a>.</td></tr>` : ""}
    </table>
  </td></tr></table>
</body></html>`
  return { subject, text, html }
}
