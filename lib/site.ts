/**
 * Public identity of this deployment.
 *
 * Both values are safe to show to visitors. They come from `NEXT_PUBLIC_`
 * variables so server rendering and browser bundles agree, and so a deployment
 * never inherits another operator's domain or inbox. Changing either value
 * requires a rebuild.
 */
const LOCAL_ORIGIN = "http://localhost:3000";
const PLACEHOLDER_EMAIL = "support@example.com";

function configuredOrigin(value: string | undefined): string {
  try {
    const url = new URL(value?.trim() || LOCAL_ORIGIN);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.origin;
  } catch { /* An unusable value falls back to the local origin below. */ }
  return LOCAL_ORIGIN;
}

function configuredEmail(value: string | undefined): string {
  const email = value?.trim() || "";
  // The address is placed in mailto links and visible text, never in markup.
  return /^[^\s@<>"'`?&]+@[^\s@<>"'`?&]+\.[^\s@<>"'`?&]+$/.test(email) && email.length <= 254 ? email : PLACEHOLDER_EMAIL;
}

/** Canonical origin without a trailing slash. Set `NEXT_PUBLIC_APP_URL` in every deployed environment. */
export const SITE_URL = configuredOrigin(process.env.NEXT_PUBLIC_APP_URL);

/** Host shown where the interface names the website, for example on the share image. */
export const SITE_HOST = new URL(SITE_URL).host;

/** Address offered wherever the interface points people to help. Set `NEXT_PUBLIC_SUPPORT_EMAIL`. */
export const SUPPORT_EMAIL = configuredEmail(process.env.NEXT_PUBLIC_SUPPORT_EMAIL);
