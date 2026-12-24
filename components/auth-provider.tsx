import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/site";
import { ArrowLeft, Mail } from "lucide-react";
import { authConfigured, getAuthState } from "@/lib/server/auth";
import type { AuthSession } from "@/lib/auth-types";
import { BusinessWelcome } from "@/components/business/dashboard";
import { SessionProvider } from "@/components/auth/session-provider";
import "@/components/business/business.css";
import "@/components/auth/auth.css";

export async function AuthProvider({ children, businessWelcome = false }: { children: React.ReactNode; businessWelcome?: boolean }) {
  let state: AuthSession;
  try { state = await getAuthState(); }
  catch { state = { user: null, configured: authConfigured(), googleEnabled: false, error: "We couldn’t check your sign-in. Please try again." }; }
  if (!state.configured) {
    if (businessWelcome) return <><div role="status" style={{padding:"12px 24px",textAlign:"center",fontSize:13,background:"#fff0e8",color:"#913d24"}}>Business sign-in is being connected. <a href={`mailto:${SUPPORT_EMAIL}`} style={{textDecoration:"underline"}}>Contact us to get started.</a></div><BusinessWelcome /></>;
    return <section className="ob-auth-card ob-auth-setup"><span className="ob-auth-card-icon"><Mail size={25} /></span><span className="ob-eyebrow">YOU’RE IN THE RIGHT PLACE</span><h2>Sign-in is being connected.</h2><p className="ob-auth-card-description">We’re finishing account setup. Please try again soon, or get in touch and we’ll help you get started.</p><a href={`mailto:${SUPPORT_EMAIL}`} className="ob-button ob-button-primary">Contact Openbookly <Mail size={16} /></a><div className="ob-auth-switch"><Link href="/"><ArrowLeft size={13} style={{display:"inline",verticalAlign:"middle"}} /> Explore the map while we get ready</Link></div></section>;
  }
  return <SessionProvider initialState={state}>{children}</SessionProvider>;
}
