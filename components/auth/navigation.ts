/** Parsing base only. A returned path never leaves the current origin. */
const RELATIVE_BASE = "https://relative.invalid";

export function safeAuthReturnTo(value: string | null | undefined): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return "/dashboard";
  try {
    const url = new URL(value, RELATIVE_BASE);
    let path = url.pathname;
    for (let depth = 0; depth < 3; depth++) {
      const decodedPath = decodeURIComponent(path);
      if (decodedPath.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(decodedPath) || /^\/(?:api|handler)(?:\/|$)/.test(decodedPath)) return "/dashboard";
      if (decodedPath === path) break;
      path = decodedPath;
    }
    if (url.origin !== RELATIVE_BASE) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return "/dashboard"; }
}

export function authPageHref(page: string, returnTo: string) {
  return `/handler/${page}?returnTo=${encodeURIComponent(safeAuthReturnTo(returnTo))}`;
}

export function canonicalClaimId(value: string | null | undefined): string | null {
  return value && /^(?:osm:[NWR]:\d{1,16}|google:[A-Za-z0-9_-]{1,255})$/.test(value) ? value : null;
}

export function businessAuthReturnTo(claimId: string | null | undefined): string {
  const claim = canonicalClaimId(claimId);
  return claim ? `/dashboard?claim=${encodeURIComponent(claim)}` : "/dashboard";
}
