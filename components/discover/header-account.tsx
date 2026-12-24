"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/** Account status is optional and never delays the public map or its searches. */
export function HeaderAccount() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      controller?.abort();
      clearTimeout(timeout);
      const request = new AbortController();
      controller = request;
      timeout = setTimeout(() => request.abort(), 12_000);
      void fetch("/api/auth/session", { signal: request.signal, cache: "no-store", credentials: "same-origin" })
        .then(async response => response.ok ? response.json() : null)
        .then(data => { if (!request.signal.aborted && data) setSignedIn(typeof data.user?.id === "string"); })
        .catch(() => { /* An auth outage must not affect map discovery. */ })
        .finally(() => { if (controller === request) clearTimeout(timeout); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { controller?.abort(); clearTimeout(timeout); window.removeEventListener("focus", refresh); };
  }, []);
  return <Link href={signedIn ? "/handler/account?returnTo=%2F" : "/handler/sign-in?after_auth_return_to=%2F"} className="ob-sign-in">{signedIn ? "Your account" : "Sign in"}</Link>;
}
