"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { AuthSession } from "@/lib/auth-types";
import { apiRequest, readableError } from "@/components/business/shared";
import { safeAuthReturnTo } from "./navigation";

type SessionContext = AuthSession & {
  refresh: () => Promise<AuthSession>;
  signOut: () => Promise<void>;
  resendVerification: (returnTo?: string) => Promise<void>;
};

const AuthContext = createContext<SessionContext | null>(null);

export function SessionProvider({ initialState, children }: { initialState: AuthSession; children: React.ReactNode }) {
  const [session, setSession] = useState(initialState);
  const refresh = useCallback(async () => {
    try {
      const next = await apiRequest<AuthSession>("/api/auth/session", { cache: "no-store" });
      setSession(next);
      return next;
    } catch (cause) {
      setSession(current => ({ ...current, error: readableError(cause) }));
      throw cause;
    }
  }, []);

  useEffect(() => {
    if (!initialState.configured) return;
    const onFocus = () => { void refresh().catch(() => {}); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [initialState.configured, refresh]);

  const signOut = useCallback(async () => {
    await apiRequest("/api/auth/sign-out", { method: "POST", body: "{}" });
    setSession(current => ({ ...current, user: null, error: undefined }));
  }, []);

  const resendVerification = useCallback(async (returnTo = "/dashboard") => {
    await apiRequest("/api/auth/resend-verification", { method: "POST", body: JSON.stringify({ returnTo: safeAuthReturnTo(returnTo) }) });
  }, []);

  const value = useMemo(() => ({ ...session, refresh, signOut, resendVerification }), [session, refresh, signOut, resendVerification]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("The sign-in provider is missing.");
  return value;
}
