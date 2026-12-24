import Link from "next/link";
import { OpenbooklyBrand } from "@/components/brand";
import type { Metadata } from "next";
import { getDeveloperSettings } from "@/lib/server/developer-access";
import { ApiError } from "@/lib/server/security";
import type { DeveloperSettings } from "@/lib/platform-types";
import { TestingPanel } from "./testing-panel";
import "../platform.css";
import "./testing.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = { title: "Private testing controls", robots: { index: false, follow: false } };

export default async function TestingPage() {
  let settings: DeveloperSettings;
  try {
    settings = await getDeveloperSettings();
  } catch (error) {
    const auth = error instanceof ApiError && [401, 403].includes(error.status);
    return <main className="op-platform op-access"><div className="op-access-card"><h1>Private testing controls.</h1><p>{auth ? "Sign in with a verified platform administrator account to manage testing access." : "Testing controls could not be loaded. Please try again."}</p><Link className="op-button" href={auth ? "/handler/sign-in?returnTo=%2Fplatform%2Ftesting" : "/platform/testing"}>{auth ? "Sign in" : "Try again"}</Link></div></main>;
  }
  return <main className="op-platform"><header className="op-header"><OpenbooklyBrand className="op-wordmark" /><Link href="/platform" className="op-header-link">Platform reports</Link></header><div className="op-content"><TestingPanel initialSettings={settings} /></div></main>;
}
