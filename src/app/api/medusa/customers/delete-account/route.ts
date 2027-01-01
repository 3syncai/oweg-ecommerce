import { NextRequest, NextResponse } from "next/server";
import {
  appendUpstreamCookies,
  extractErrorPayload,
  medusaStoreFetch,
  STORE_SESSION_COOKIE,
} from "@/lib/medusa-auth";

export const dynamic = "force-dynamic";

function toErrorMessage(errorPayload: unknown, fallback: string) {
  if (typeof errorPayload === "string" && errorPayload) return errorPayload;
  if (typeof errorPayload === "object" && errorPayload) {
    const payload = errorPayload as Record<string, unknown>;
    if (typeof payload.error === "string" && payload.error) return payload.error;
    if (typeof payload.message === "string" && payload.message) return payload.message;
  }
  return fallback;
}

export async function POST(req: NextRequest) {
  try {
    const forwardedCookie = req.headers.get("cookie") || undefined;
    if (!forwardedCookie) {
      return NextResponse.json({ error: "Please sign in to delete your account." }, { status: 401 });
    }
    const body = ((await req.json().catch(() => ({}))) || {}) as { confirm?: string };
    const upstream = await medusaStoreFetch("/store/customers/delete-account", {
      method: "POST",
      forwardedCookie,
      forwardedHeaders: {
        origin: req.headers.get("origin") ?? undefined,
        referer: req.headers.get("referer") ?? undefined,
        "user-agent": req.headers.get("user-agent") ?? undefined,
      },
      body: JSON.stringify({ confirm: body.confirm ?? "" }),
    });

    if (upstream.ok) {
      const response = NextResponse.json({ success: true }, { status: 200 });
      appendUpstreamCookies(response, upstream);
      response.cookies.delete(STORE_SESSION_COOKIE);
      return response;
    }
    const payload = await extractErrorPayload(upstream);
    return NextResponse.json(
      { error: toErrorMessage(payload, "Unable to delete your account."), code: (payload as { code?: string } | null)?.code },
      { status: upstream.status },
    );
  } catch {
    return NextResponse.json({ error: "Unable to delete your account. Please try again." }, { status: 503 });
  }
}
