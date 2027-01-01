import Link from "next/link";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { formatPrice } from "@/lib/format";
import AutoRefresh from "./auto-refresh";

export const revalidate = 0;

const RANGES = [
  { key: "today", label: "Today", days: 1 },
  { key: "7d", label: "7 days", days: 7 },
  { key: "30d", label: "30 days", days: 30 },
  { key: "90d", label: "90 days", days: 90 },
] as const;

type Summary = {
  live: number;
  live_pages: { path: string; n: number }[];
  visitors: number;
  sessions: number;
  views: number;
  checkout_sessions: number;
  orders: number;
  revenue: number;
  bounce_sessions: number;
  prev: { visitors: number; views: number; orders: number; revenue: number };
  series: { bucket: string; views: number; visitors: number }[];
  top_pages: { path: string; views: number; visitors: number }[];
  top_products: { id: string; name: string; views: number; visitors: number }[];
  referrers: { source: string; sessions: number }[];
  devices: { device: string; visitors: number }[];
  countries: { country: string; visitors: number }[];
};

const PAGE_NAMES: Record<string, string> = {
  "/": "Home",
  "/shop": "Shop",
  "/cart": "Cart",
  "/checkout": "Checkout",
  "/checkout/callback": "Payment result",
  "/contact": "Contact",
  "/size-chart": "Size chart",
  "/terms": "Terms",
  "/privacy-policy": "Privacy policy",
  "/refund-policy": "Refund policy",
};

function pageName(path: string, products: Map<string, string>) {
  if (PAGE_NAMES[path]) return PAGE_NAMES[path];
  const m = path.match(/^\/product\/(.+)$/);
  if (m) return products.get(m[1]) ?? "Product";
  return path;
}

function flag(code: string) {
  if (!/^[A-Z]{2}$/.test(code) || code === "XX" || code === "T1") return "🌐";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

function countryName(code: string) {
  if (code === "XX" || code === "T1") return "Unknown";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function pct(part: number, whole: number) {
  return whole > 0 ? (part / whole) * 100 : 0;
}

function fmtPct(n: number) {
  return `${n < 10 && n > 0 ? n.toFixed(1) : Math.round(n)}%`;
}

function Change({ now, before }: { now: number; before: number }) {
  if (before === 0) {
    return <span className="text-xs text-muted-foreground">{now > 0 ? "new" : "—"}</span>;
  }
  const change = ((now - before) / before) * 100;
  const up = change >= 0;
  return (
    <span className={`text-xs font-medium ${up ? "text-green-700" : "text-red-700"}`}>
      {up ? "▲" : "▼"} {Math.abs(Math.round(change))}%
    </span>
  );
}

function Stat({
  label,
  value,
  change,
  hint,
}: {
  label: string;
  value: string;
  change?: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="border border-black/10 bg-white px-5 py-5">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="mt-2 text-2xl font-semibold">{value}</p>
      <div className="mt-1 h-4">{change ?? <span className="text-xs text-muted-foreground">{hint}</span>}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border border-black/10 bg-white p-5">
      <h2 className="mb-4 text-sm font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

function BarList({ rows, unit }: { rows: { label: string; value: number }[]; unit: string }) {
  if (rows.length === 0) return <p className="py-4 text-center text-sm text-muted-foreground">No visits yet.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.label} className="relative flex items-center justify-between gap-3 px-2 py-1.5 text-sm">
          <span
            className="absolute inset-y-0 left-0 rounded-r-[4px] bg-(--brand-cream)"
            style={{ width: `${(r.value / max) * 100}%` }}
            aria-hidden
          />
          <span className="relative truncate">{r.label}</span>
          <span className="relative shrink-0 tabular-nums" title={`${r.value} ${unit}`}>
            {r.value.toLocaleString("en-NG")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function bucketLabel(bucket: string, hourly: boolean, long = false) {
  const d = new Date(bucket + "Z");
  if (hourly) {
    return d.toLocaleTimeString("en-NG", { hour: "numeric", timeZone: "UTC" });
  }
  return d.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    weekday: long ? "short" : undefined,
    timeZone: "UTC",
  });
}

function VisitorsChart({ series, hourly }: { series: Summary["series"]; hourly: boolean }) {
  const max = Math.max(...series.map((s) => s.visitors), 1);
  const top = Math.max(2, Math.ceil(max / 2) * 2);
  const labelEvery = Math.max(1, Math.ceil(series.length / 8));

  return (
    <div>
      <div className="relative h-52">
        {[1, 0.5, 0].map((f) => (
          <div key={f} className="absolute inset-x-0 border-t border-black/5" style={{ bottom: `${f * 100}%` }}>
            <span className="absolute -top-2.5 left-0 bg-white pr-1 text-[10px] text-muted-foreground tabular-nums">
              {Math.round(top * f)}
            </span>
          </div>
        ))}
        <div className="absolute inset-y-0 right-0 left-7 flex items-end gap-[2px]">
          {series.map((s) => (
            <div key={s.bucket} className="group relative flex h-full flex-1 items-end justify-center">
              <div
                className="w-full max-w-10 rounded-t-[4px] bg-(--brand-gold) transition-opacity group-hover:opacity-80"
                style={{ height: `${(s.visitors / top) * 100}%`, minHeight: s.visitors ? 2 : 0 }}
              />
              <div className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border border-black/10 bg-white px-3 py-2 text-xs shadow-sm group-hover:block">
                <p className="font-medium">{bucketLabel(s.bucket, hourly, true)}</p>
                <p>
                  {s.visitors} visitor{s.visitors === 1 ? "" : "s"} · {s.views} view{s.views === 1 ? "" : "s"}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 ml-7 flex gap-[2px] text-[10px] text-muted-foreground">
        {series.map((s, i) => (
          <span key={s.bucket} className="flex-1 truncate text-center">
            {i % labelEvery === 0 ? bucketLabel(s.bucket, hourly) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: rangeKey } = await searchParams;
  const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];

  const [{ data, error }, { data: products }] = await Promise.all([
    supabaseAdmin.rpc("analytics_summary", { p_days: range.days }),
    supabaseAdmin.from("products").select("id, name"),
  ]);

  if (error || !data) {
    return (
      <div>
        <h1 className="mb-4 text-2xl font-semibold tracking-wide uppercase">Analytics</h1>
        <p className="text-muted-foreground">Analytics couldn&apos;t load right now. Try again in a minute.</p>
      </div>
    );
  }

  const s = data as Summary;
  const productNames = new Map((products ?? []).map((p) => [p.id as string, p.name as string]));
  const conversion = pct(s.orders, s.sessions);
  const bounce = pct(s.bounce_sessions, s.sessions);

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={20} />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-wide uppercase">Analytics</h1>
        <div className="flex border border-black/10 bg-white text-sm">
          {RANGES.map((r) => (
            <Link
              key={r.key}
              href={`/nimda/analytics?range=${r.key}`}
              className={`px-3 py-1.5 ${r.key === range.key ? "bg-black text-white" : "hover:bg-(--brand-cream)"}`}
            >
              {r.label}
            </Link>
          ))}
        </div>
      </div>

      {/* Live */}
      <section className="flex flex-wrap items-center gap-x-8 gap-y-3 border border-black/10 bg-white p-5">
        <div className="flex items-center gap-3">
          <span className="relative flex size-3">
            {s.live > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-60" />}
            <span className={`relative inline-flex size-3 rounded-full ${s.live > 0 ? "bg-green-600" : "bg-black/20"}`} />
          </span>
          <p>
            <span className="text-3xl font-semibold">{s.live}</span>{" "}
            <span className="text-sm text-muted-foreground">on the site right now</span>
          </p>
        </div>
        {s.live_pages.length > 0 && (
          <ul className="flex flex-wrap gap-2 text-sm">
            {s.live_pages.map((p) => (
              <li key={p.path} className="bg-(--brand-cream) px-2.5 py-1">
                {pageName(p.path, productNames)} <span className="text-muted-foreground">· {p.n}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Visitors" value={s.visitors.toLocaleString("en-NG")} change={<Change now={s.visitors} before={s.prev.visitors} />} />
        <Stat label="Page views" value={s.views.toLocaleString("en-NG")} change={<Change now={s.views} before={s.prev.views} />} />
        <Stat label="Orders" value={s.orders.toLocaleString("en-NG")} change={<Change now={s.orders} before={s.prev.orders} />} />
        <Stat label="Sales" value={formatPrice(s.revenue)} change={<Change now={s.revenue} before={s.prev.revenue} />} />
        <Stat label="Conversion rate" value={fmtPct(conversion)} hint="visits that ended in an order" />
        <Stat label="Bounce rate" value={fmtPct(bounce)} hint="left after one page" />
      </div>

      <Panel title={range.days === 1 ? "Visitors by hour" : "Visitors by day"}>
        <VisitorsChart series={s.series} hourly={range.days === 1} />
      </Panel>

      {/* Funnel */}
      <Panel title="From visit to order">
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Visits", value: s.sessions, of: s.sessions },
            { label: "Reached checkout", value: s.checkout_sessions, of: s.sessions },
            { label: "Paid", value: s.orders, of: s.sessions },
          ].map((step) => (
            <div key={step.label}>
              <div className="flex items-baseline justify-between text-sm">
                <span>{step.label}</span>
                <span className="font-semibold tabular-nums">{step.value.toLocaleString("en-NG")}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-(--brand-cream)">
                <div className="h-full rounded-full bg-(--brand-gold)" style={{ width: `${Math.min(100, pct(step.value, step.of))}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{fmtPct(pct(step.value, step.of))} of visits</p>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Top pages">
          <BarList unit="views" rows={s.top_pages.map((p) => ({ label: pageName(p.path, productNames), value: p.views }))} />
        </Panel>
        <Panel title="Most viewed products">
          <BarList unit="views" rows={s.top_products.map((p) => ({ label: p.name, value: p.views }))} />
        </Panel>
        <Panel title="Where visitors came from">
          <BarList unit="visits" rows={s.referrers.map((r) => ({ label: r.source, value: r.sessions }))} />
        </Panel>
        <Panel title="Countries">
          <BarList
            unit="visitors"
            rows={s.countries.map((c) => ({ label: `${flag(c.country)} ${countryName(c.country)}`, value: c.visitors }))}
          />
        </Panel>
        <Panel title="Devices">
          <BarList unit="visitors" rows={s.devices.map((d) => ({ label: d.device, value: d.visitors }))} />
        </Panel>
      </div>
    </div>
  );
}
