"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { BusinessDashboard, BusinessWelcome } from "@/components/business/dashboard";
import { useAuth } from "@/components/auth/session-provider";
import { canonicalClaimId } from "@/components/auth/navigation";

export function PageClient() {
  const { user, error, refresh } = useAuth();
  const searchParams = useSearchParams();
  const claim = canonicalClaimId(searchParams.get("claim"));

  useEffect(() => {
    if (claim) sessionStorage.setItem("openbookly-pending-claim", claim);
  }, [claim]);

  return <>{error && <div className="ob-auth-session-error" role="alert"><span>{error}</span><button onClick={() => { void refresh().catch(() => {}); }}>Try again</button></div>}{user
    ? <BusinessDashboard user={user} initialClaim={claim} initialBusinessId={searchParams.get("business")} paymentReturn={searchParams.get("checkout") || searchParams.get("billing")} checkoutSessionId={searchParams.get("session_id")} />
    : <BusinessWelcome claimId={claim} />}</>;
}
