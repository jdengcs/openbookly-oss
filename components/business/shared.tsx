import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react";
import { OpenbooklyBrand } from "@/components/brand";

export function BusinessBrand() {
  return <OpenbooklyBrand className="ob-business-brand" />;
}

export function DashboardLoading() {
  return <div className="ob-loading-page"><BusinessBrand /><div className="ob-loading" role="status"><LoaderCircle className="ob-spin" size={22} /> Getting your space ready…</div></div>;
}

export function Notice({ message, kind = "error" }: { message: string; kind?: "error" | "success" | "info" }) {
  if (!message) return null;
  return <div className={`ob-notice ob-notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{kind === "success" ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}<span>{message}</span></div>;
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || "We couldn’t complete that request. Please try again.");
  return body as T;
}

export function readableError(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
