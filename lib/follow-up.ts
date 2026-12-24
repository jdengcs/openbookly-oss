export const FOLLOW_UP_DETAILS_MAX_LENGTH = 2000;

export function normalizeFollowUpDetails(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

/** Multiline plain text: line breaks and tabs are useful; other controls are not. */
export function followUpDetailsError(value: string): string {
  if (value.length > FOLLOW_UP_DETAILS_MAX_LENGTH) return "Keep follow-up details to 2,000 characters or fewer.";
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return "Remove unsupported characters from your follow-up details.";
  return "";
}
