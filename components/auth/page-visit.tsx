"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { trackAction } from "@/lib/analytics";

export function AccountPageVisit() {
  const pathname = usePathname();
  const trackedPath = useRef("");
  useEffect(() => {
    if (trackedPath.current === pathname) return;
    trackedPath.current = pathname;
    if (pathname === "/dashboard") trackAction("page_view_dashboard");
    if (pathname === "/handler/sign-in") trackAction("page_view_sign_in");
  }, [pathname]);
  return null;
}
