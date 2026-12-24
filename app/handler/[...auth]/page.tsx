import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthForm, type AuthView } from "@/components/auth/auth-form";
import { safeAuthReturnTo } from "@/components/auth/navigation";

export const metadata: Metadata = { title: "Your account | Openbookly", robots: { index: false, follow: false } };

const views = new Set<AuthView>(["sign-in", "sign-up", "forgot-password", "reset-password", "email-verification", "account", "error"]);

export default async function Handler({ params, searchParams }: {
  params: Promise<{ auth: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { auth } = await params;
  const query = await searchParams;
  const view = auth[0] as AuthView;
  if (auth.length !== 1 || !views.has(view)) notFound();
  const requestedReturn = query.returnTo || query.after_auth_return_to;
  const returnTo = safeAuthReturnTo(typeof requestedReturn === "string" ? requestedReturn : null);
  return <AuthForm key={`${view}:${returnTo}`} view={view} returnTo={returnTo} />;
}
