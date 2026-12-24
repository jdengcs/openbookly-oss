import { AuthProvider } from "@/components/auth-provider";
import { SUPPORT_EMAIL } from "@/lib/site";
import HandlerHeader from "@/components/handler-header";
import { AccountPageVisit } from "@/components/auth/page-visit";
import "@/components/business/business.css";
import { PRIVATE_METADATA } from "@/lib/seo";

export const metadata = PRIVATE_METADATA;

export default function Layout(props: { children: React.ReactNode }) {
  return <div className="ob-auth-shell">
    <AccountPageVisit />
    <HandlerHeader />
    <div className="ob-auth-content"><AuthProvider>{props.children}</AuthProvider></div>
    <footer className="ob-auth-footer">A little local knowledge goes a long way. <a href={`mailto:${SUPPORT_EMAIL}`}>Need a hand?</a></footer>
  </div>;
}
