"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const SESSION_IDLE_MS = 30 * 60 * 1000;
const PING_MS = 30 * 1000;

function randomId() {
  return crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function visitorId() {
  let id = localStorage.getItem("th_vid");
  if (!id) {
    id = randomId();
    localStorage.setItem("th_vid", id);
  }
  return id;
}

// A session ends after 30 minutes with no page views, like most analytics tools.
function sessionId(): { id: string; isNew: boolean } {
  const raw = localStorage.getItem("th_sid");
  const now = Date.now();
  let saved: { id: string; at: number } | null = null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {}
  const isNew = !saved || now - saved.at > SESSION_IDLE_MS;
  const id = isNew ? randomId() : saved!.id;
  localStorage.setItem("th_sid", JSON.stringify({ id, at: now }));
  return { id, isNew };
}

// Where the visit came from: ?utm_source=, else the other site's hostname.
function referrerSource(): string {
  const utm = new URLSearchParams(location.search).get("utm_source");
  if (utm) return utm.toLowerCase().slice(0, 60);
  if (!document.referrer) return "";
  try {
    const host = new URL(document.referrer).hostname.replace(/^www\./, "");
    return host === location.hostname.replace(/^www\./, "") ? "" : host;
  } catch {
    return "";
  }
}

function send(payload: object) {
  const body = JSON.stringify(payload);
  if (navigator.sendBeacon?.("/api/track", new Blob([body], { type: "application/json" }))) return;
  fetch("/api/track", { method: "POST", body, keepalive: true }).catch(() => {});
}

export default function SiteTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || pathname.startsWith("/nimda")) return;

    const visitor = visitorId();
    const session = sessionId();
    send({
      type: "view",
      visitor,
      session: session.id,
      path: pathname,
      referrer: session.isNew ? referrerSource() : "",
    });

    // Keep "online now" fresh while the tab is actually being looked at.
    const ping = () => {
      if (document.visibilityState === "visible") {
        send({ type: "ping", visitor, session: session.id, path: pathname });
      }
    };
    const timer = setInterval(ping, PING_MS);
    document.addEventListener("visibilitychange", ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
    };
  }, [pathname]);

  return null;
}
