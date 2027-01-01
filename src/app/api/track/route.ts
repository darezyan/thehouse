import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { ADMIN_SESSION_COOKIE, verifySessionToken } from "@/lib/admin-session";

const bodySchema = z.object({
  type: z.enum(["view", "ping"]),
  visitor: z.string().min(8).max(64),
  session: z.string().min(8).max(64),
  path: z.string().startsWith("/").max(300),
  referrer: z.string().max(200).optional(),
});

const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse/i;

function deviceFrom(ua: string): string {
  if (/ipad|tablet/i.test(ua)) return "Tablet";
  if (/mobi|iphone|android/i.test(ua)) return "Mobile";
  return "Desktop";
}

export async function POST(request: NextRequest) {
  const ok = new NextResponse(null, { status: 204 });
  const ua = request.headers.get("user-agent") ?? "";

  // Don't count bots, or the shop owner browsing while logged in to /nimda.
  if (BOT_UA.test(ua) || verifySessionToken(request.cookies.get(ADMIN_SESSION_COOKIE)?.value)) {
    return ok;
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(JSON.parse(await request.text()));
  } catch {
    return ok;
  }
  if (body.path.startsWith("/nimda")) return ok;

  const path = body.path.split("?")[0];
  const country = request.headers.get("cf-ipcountry") ?? null;
  const device = deviceFrom(ua);
  const now = new Date().toISOString();

  const live = supabaseAdmin
    .from("live_visitors")
    .upsert({ visitor_id: body.visitor, path, country, device, last_seen: now });

  if (body.type === "ping") {
    await live;
    return ok;
  }

  await Promise.all([
    live,
    supabaseAdmin.from("site_visits").insert({
      visitor_id: body.visitor,
      session_id: body.session,
      path,
      referrer: body.referrer || null,
      country,
      device,
    }),
  ]);
  return ok;
}
