"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, LoaderCircle, Mail, MapPin, ShieldCheck, Store } from "lucide-react";
import type { AuthUser } from "@/lib/auth-types";
import { apiRequest, Notice, readableError } from "@/components/business/shared";
import { authPageHref } from "./navigation";
import { useAuth } from "./session-provider";

export type AuthView = "sign-in" | "sign-up" | "forgot-password" | "reset-password" | "email-verification" | "account" | "error";
type Completed = "verification" | "reset-email" | "password" | null;

// Restore the email entry points by enabling this flag. Existing email accounts,
// recovery links, and server authentication remain available.
const EMAIL_AUTH_UI_ENABLED = false;

const titles: Record<AuthView, string> = {
  "sign-in": "Good to see you again.",
  "sign-up": "A little closer to local.",
  "forgot-password": "Let’s get you back in.",
  "reset-password": "A fresh start.",
  "email-verification": "Check your inbox.",
  account: "Your Openbookly account.",
  error: "That link needs a fresh start.",
};

export function AuthForm({ view: requestedView, returnTo }: { view: AuthView; returnTo: string }) {
  const { user, googleEnabled, error: sessionError, refresh, signOut } = useAuth();
  const view = requestedView === "account" && !user ? "sign-in" : requestedView;
  const [email, setEmail] = useState(user?.email || "");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [passwordAgain, setPasswordAgain] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [completed, setCompleted] = useState<Completed>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const consumer = !returnTo.startsWith("/dashboard");
  const primaryAuth = view === "sign-in" || view === "sign-up";
  const pending = busy || googleBusy;
  const href = (page: string) => authPageHref(page, returnTo);

  useEffect(() => {
    if (!resendCooldown) return;
    const timer = window.setTimeout(() => setResendCooldown(current => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(""); setNotice("");
    if (view === "reset-password" && password !== passwordAgain) { setError("Your passwords don’t match. Please try again."); return; }
    setBusy(true);
    try {
      if (view === "sign-in") {
        await apiRequest("/api/auth/sign-in", { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
        window.location.assign(returnTo);
        return;
      }
      if (view === "sign-up") {
        const result = await apiRequest<{ user?: AuthUser; requiresEmailConfirmation: boolean }>("/api/auth/sign-up", { method: "POST", body: JSON.stringify({ email: email.trim(), password, displayName: displayName.trim(), returnTo }) });
        setPassword("");
        if (result.user && !result.requiresEmailConfirmation) { window.location.assign(returnTo); return; }
        setCompleted("verification");
        setResendCooldown(60);
      } else if (view === "forgot-password") {
        await apiRequest("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: email.trim(), returnTo }) });
        setCompleted("reset-email");
      } else if (view === "reset-password") {
        await apiRequest("/api/auth/update-password", { method: "POST", body: JSON.stringify({ password }) });
        setPassword(""); setPasswordAgain(""); setCompleted("password");
      } else if (view === "email-verification") {
        await apiRequest("/api/auth/resend-verification", { method: "POST", body: JSON.stringify({ email: email.trim(), returnTo }) });
        setCompleted("verification");
        setResendCooldown(60);
      }
    } catch (cause) { setError(readableError(cause)); }
    finally { setBusy(false); }
  }

  async function continueWithGoogle() {
    if (pending) return;
    setGoogleBusy(true); setError("");
    try {
      const { url } = await apiRequest<{ url: string }>("/api/auth/google", { method: "POST", body: JSON.stringify({ returnTo }) });
      if (new URL(url).protocol !== "https:") throw new Error("We couldn’t open Google sign-in. Please try again.");
      window.location.assign(url);
    } catch (cause) { setError(readableError(cause)); setGoogleBusy(false); }
  }

  async function resend() {
    if (pending || resendCooldown) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest("/api/auth/resend-verification", { method: "POST", body: JSON.stringify({ email: email.trim(), returnTo }) });
      setNotice("If your email needs confirmation, a new link is on its way. Please check your inbox and spam folder.");
      setResendCooldown(60);
    } catch (cause) { setError(readableError(cause)); }
    finally { setBusy(false); }
  }

  async function switchAccount() {
    setBusy(true); setError("");
    try { await signOut(); setEmail(""); setPassword(""); setDisplayName(""); setNotice("You’re signed out."); }
    catch (cause) { setError(readableError(cause)); }
    finally { setBusy(false); }
  }

  const verifiedEmail = view === "email-verification" && user?.emailVerified;
  const signedIn = user && (primaryAuth || verifiedEmail || view === "account") && !completed;
  const recoveryMissing = view === "reset-password" && !user && !completed;
  const heading = completed === "verification" ? "One small step to get started."
    : completed === "reset-email" ? "Your inbox is the next stop."
    : completed === "password" ? "Your new password is saved."
    : signedIn ? verifiedEmail ? "Your email is confirmed." : view === "account" ? "Make yourself at home." : "You’re already signed in."
    : recoveryMissing ? "Open your reset link first."
    : titles[view];

  return <div className="ob-auth-layout">
    <aside className="ob-auth-story" aria-label="About Openbookly">
      <span className="ob-eyebrow"><span className="ob-live-dot" /> A LITTLE LOCAL KNOWLEDGE</span>
      <h1>{consumer ? <>Every place has<br />a story.<br /><span>Get to know it.</span></> : <>Your place.<br />Your knowledge.<br /><span>Always open.</span></>}</h1>
      <p>{consumer ? "Find the places that make a neighborhood. Get helpful answers from the people who know them best." : "Give your business a welcoming voice, even when you’re busy. Your next customer already has a question."}</p>
      <div className="ob-auth-story-detail"><span>{consumer ? <MapPin size={22} /> : <Store size={22} />}</span><div><strong>{consumer ? "A map made for getting to know places." : "Your business profile starts free."}</strong><p>{consumer ? "You can explore and ask questions without an account." : "Claim your place. Share your knowledge. Let people in."}</p></div></div>
    </aside>
    <section className="ob-auth-card" aria-labelledby="auth-heading">
      {(completed || view === "error" || recoveryMissing) && <span className="ob-auth-card-icon">{completed === "password" ? <ShieldCheck size={25} /> : view === "error" || recoveryMissing ? <KeyRound size={25} /> : <Mail size={25} />}</span>}
      <span className="ob-eyebrow">{consumer ? "WELCOME TO THE NEIGHBORHOOD" : "YOUR OPENBOOKLY ACCOUNT"}</span>
      <h2 id="auth-heading">{heading}</h2>
      <p className="ob-auth-card-description">{completed === "verification" ? <>If this email is new to Openbookly, a confirmation link is on its way to <strong>{email}</strong>. Open it to finish creating your account. If you already have an account, sign in below.</>
        : completed === "reset-email" ? <>If there’s an account for <strong>{email}</strong>, you’ll receive a link to choose a new password.</>
        : completed === "password" ? "All set. You can use your new password the next time you sign in."
        : signedIn ? <>You’re signed in as <strong>{user.email}</strong>.</>
        : view === "error" ? EMAIL_AUTH_UI_ENABLED ? "This sign-in link may have expired or already been used. You can sign in again or request a fresh email." : "This sign-in link may have expired or already been used. Please sign in again with Google."
        : recoveryMissing ? "Use the most recent password reset email to open this page. Need another link? We can send one."
        : view === "sign-in" ? consumer ? "Sign in to your Openbookly account." : "Sign in to manage your business and its shared knowledge."
        : view === "sign-up" ? consumer ? "Create your free account and make yourself at home." : "Start free. No credit card or complicated onboarding."
        : view === "forgot-password" ? "Enter your account email. We’ll send a link to reset your password."
        : view === "reset-password" ? "Choose a new password that’s just for your Openbookly account."
        : "Enter your account email and we’ll send a fresh confirmation link if one is needed."}</p>

      <Notice message={error || sessionError || ""} />
      <Notice message={notice} kind="success" />
      {sessionError && <button className="ob-text-link" onClick={() => { void refresh().catch(() => {}); }}>Check sign-in again</button>}

      {completed ? <>
        {(completed === "verification" || completed === "reset-email") && <p className="ob-auth-email-note">Check your spam folder, too. For the smoothest experience, open the link in this browser.</p>}
        <div className="ob-auth-success-actions">
          {completed === "password" ? <Link className="ob-button ob-button-primary" href={returnTo}>{consumer ? "Back to the map" : "Go to your business space"} <ArrowRight size={16} /></Link>
            : completed === "verification" ? <button className="ob-button ob-button-outline" onClick={resend} disabled={pending || resendCooldown > 0}>{busy ? <LoaderCircle className="ob-spin" size={16} /> : <Mail size={16} />}{resendCooldown ? `Resend in ${resendCooldown}s` : "Resend confirmation email"}</button>
            : <button className="ob-button ob-button-outline" onClick={() => { setCompleted(null); setNotice(""); }}>Try another email</button>}
          <Link className="ob-text-link" href={href("sign-in")}><ArrowLeft size={14} /> Back to sign in</Link>
        </div>
      </> : signedIn ? <div className="ob-auth-success-actions"><Link href={returnTo} className="ob-button ob-button-primary">{consumer ? "Back to the map" : "Open your business space"} <ArrowRight size={16} /></Link>{view === "account" && consumer && <Link className="ob-text-link" href="/dashboard">Manage a business <Store size={14} /></Link>}<button className="ob-text-link" onClick={switchAccount} disabled={pending}>{busy ? "Signing out…" : view === "account" ? "Sign out" : "Use a different account"}</button></div>
        : view === "error" || recoveryMissing ? <div className="ob-auth-success-actions"><Link className="ob-button ob-button-primary" href={href(recoveryMissing ? "forgot-password" : "sign-in")}>{recoveryMissing ? "Send a new reset link" : "Back to sign in"} <ArrowRight size={16} /></Link>{EMAIL_AUTH_UI_ENABLED && !recoveryMissing && <><Link className="ob-text-link" href={href("email-verification")}>Resend confirmation email</Link><Link className="ob-text-link" href={href("forgot-password")}>Reset your password</Link></>}</div>
        : <>
          {primaryAuth && <><button className="ob-auth-google" onClick={continueWithGoogle} disabled={pending || !googleEnabled}>{googleBusy ? <LoaderCircle size={18} className="ob-spin" /> : <span className="ob-auth-google-icon" aria-hidden="true">G</span>} Continue with Google</button>{!googleEnabled && <p className="ob-auth-google-note">Google sign-in is temporarily unavailable. Please try again later.</p>}{EMAIL_AUTH_UI_ENABLED && <div className="ob-auth-divider">or continue with email</div>}</>}
          {(!primaryAuth || EMAIL_AUTH_UI_ENABLED) && <form className="ob-auth-form" onSubmit={submit}>
            {view === "sign-up" && <label htmlFor="auth-name">Your name<input id="auth-name" name="name" type="text" autoComplete="name" placeholder="How should we call you?" value={displayName} onChange={event => setDisplayName(event.target.value)} maxLength={100} required disabled={pending} /></label>}
            {view !== "reset-password" && <label htmlFor="auth-email">Email address<input id="auth-email" name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required disabled={pending || (view === "email-verification" && !!user)} /></label>}
            {(primaryAuth || view === "reset-password") && <label htmlFor="auth-password"><span className="ob-auth-field-label"><span>{view === "reset-password" ? "New password" : "Password"}</span>{view === "sign-in" && <Link href={href("forgot-password")}>Forgot password?</Link>}</span><span className="ob-auth-password-field"><input id="auth-password" name="password" type={showPassword ? "text" : "password"} autoComplete={view === "sign-in" ? "current-password" : "new-password"} value={password} onChange={event => setPassword(event.target.value)} required minLength={view === "sign-in" ? undefined : 8} maxLength={128} disabled={pending} /><button type="button" className="ob-auth-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(current => !current)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></span>{view !== "sign-in" && <small>Use at least 8 characters.</small>}</label>}
            {view === "reset-password" && <label htmlFor="auth-password-confirm">Confirm new password<input id="auth-password-confirm" name="passwordConfirmation" type={showPassword ? "text" : "password"} autoComplete="new-password" value={passwordAgain} onChange={event => setPasswordAgain(event.target.value)} required minLength={8} maxLength={128} disabled={pending} /></label>}
            <button className="ob-button ob-button-primary ob-button-full" type="submit" disabled={pending}>{busy ? <LoaderCircle size={16} className="ob-spin" /> : null}{busy ? "One moment…" : view === "sign-in" ? "Sign in" : view === "sign-up" ? "Create your free account" : view === "reset-password" ? "Save new password" : view === "forgot-password" ? "Send reset link" : "Send confirmation email"}{!busy && (view === "reset-password" ? <Check size={16} /> : <ArrowRight size={16} />)}</button>
          </form>}
          {primaryAuth ? <><p className="ob-auth-legal">By continuing, you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.</p>{EMAIL_AUTH_UI_ENABLED && <><div className="ob-auth-switch">{view === "sign-in" ? <>New around here? <Link href={href("sign-up")}>Create an account</Link></> : <>Already have an account? <Link href={href("sign-in")}>Sign in</Link></>}</div>{view === "sign-in" && <p className="ob-auth-legal"><Link href={href("email-verification")}>Waiting on your confirmation email?</Link></p>}</>}</>
            : <div className="ob-auth-switch"><Link href={href("sign-in")}>Back to sign in</Link></div>}
        </>}
    </section>
  </div>;
}
