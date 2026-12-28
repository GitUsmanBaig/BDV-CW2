import BrandMark from "@/components/BrandMark";

// Static shell shown while the browser-only dashboard loads (server component).
export default function BootScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-2 px-6 text-center">
      <BrandMark size={44} className="mb-2" />
      <p className="text-[15px] font-semibold text-ink">Space weather dashboard</p>
      <p className="text-[13px] text-ink-3 motion-safe:animate-pulse">Loading data…</p>
      <noscript>
        <p className="mt-2 max-w-sm text-[13px] text-ink-2">This dashboard needs JavaScript to fetch live and historical data.</p>
      </noscript>
    </div>
  );
}
