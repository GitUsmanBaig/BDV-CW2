"use client";

import dynamic from "next/dynamic";
import { useInView, useReducedMotion } from "@/lib/hooks";
import { cx } from "@/components/ui";

// three.js is large: load it in its own chunk, only in the browser.
const Globe = dynamic(() => import("./Globe"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center">
      <div className="h-[62%] w-[62%] animate-pulse rounded-full bg-[radial-gradient(circle_at_40%_35%,#14254a,#050a18_70%)] opacity-60" />
    </div>
  ),
});

export default function GlobeView({
  kp,
  ovation,
  ring,
  dim,
  label,
  facingLon,
  className,
}: {
  kp: number | null;
  ovation?: Uint8Array | null;
  ring?: boolean;
  dim?: boolean;
  label?: string;
  facingLon?: number;
  className?: string;
}) {
  // Pause the render loop while the globe is off-screen.
  const [ref, inView] = useInView<HTMLDivElement>({ rootMargin: "120px" });
  const reduced = useReducedMotion();
  return (
    <div ref={ref} className={cx("relative", className)}>
      <Globe kp={kp} ovation={ovation} ring={ring} dim={dim} label={label} active={inView} reducedMotion={reduced} facingLon={facingLon} />
    </div>
  );
}
