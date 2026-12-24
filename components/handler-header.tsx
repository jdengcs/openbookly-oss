import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BusinessBrand } from "@/components/business/shared";

export default function HandlerHeader() {
  return <header className="ob-auth-header"><BusinessBrand /><Link className="ob-text-link" href="/"><ArrowLeft size={16} /> Back to the map</Link></header>;
}
