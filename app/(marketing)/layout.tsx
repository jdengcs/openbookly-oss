import type { ReactNode } from "react";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import "@/components/marketing/marketing.css";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return <MarketingShell>{children}</MarketingShell>;
}
