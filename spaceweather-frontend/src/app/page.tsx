import { Suspense } from "react";
import Dashboard from "@/components/Dashboard";
import BootScreen from "@/components/BootScreen";

// The dashboard is a live, browser-driven view (WebGL globe, a ticking clock and
// polling). It renders only in the browser; the boot screen is the static shell.
export default function Home() {
  return (
    <Suspense fallback={<BootScreen />}>
      <Dashboard />
    </Suspense>
  );
}
