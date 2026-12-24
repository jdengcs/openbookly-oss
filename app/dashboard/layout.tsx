import { AuthProvider } from "@/components/auth-provider";
import { AccountPageVisit } from "@/components/auth/page-visit";
import { PRIVATE_METADATA } from "@/lib/seo";

export const metadata = PRIVATE_METADATA;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <><AccountPageVisit /><AuthProvider businessWelcome>{children}</AuthProvider></>;
}
