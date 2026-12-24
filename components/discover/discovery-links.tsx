import Link from "next/link";

export function DiscoveryLinks() {
  return <nav className="ob-discovery-links" aria-label="About Openbookly">
    <Link href="/how-it-works">How it works</Link>
    <Link href="/for-businesses">For businesses</Link>
    <Link href="/faq">FAQ</Link>
  </nav>;
}
