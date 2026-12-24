import { Discover } from "@/components/discover/discover";
import { GoogleDiscover } from "@/components/discover/google-discover";
import { resolveInitialArea } from "@/components/discover/initial-area";
import { headers } from "next/headers";
import { JsonLd } from "@/components/seo/json-ld";
import { publicMetadata, PUBLIC_PAGES, websiteJsonLd } from "@/lib/seo";

export const metadata = publicMetadata(PUBLIC_PAGES[0]);

// Visitor-specific city hints must never become a shared CDN/static page.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function IndexPage() {
  const initialArea = resolveInitialArea(await headers(), process.env.VERCEL === "1" && process.env.NODE_ENV === "production");
  const googleEnabled = process.env.NEXT_PUBLIC_GOOGLE_MAPS_ENABLED === "true" && process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  return <><JsonLd data={websiteJsonLd()} />{googleEnabled ? <GoogleDiscover initialArea={initialArea} /> : <Discover initialArea={initialArea} />}</>;
}
