import type { AuthUser } from "@/lib/auth-types";
import type { FollowUp } from "@/lib/types";
import { followUpDetailsError, normalizeFollowUpDetails } from "@/lib/follow-up";

export type FollowUpContact = {
  source: "manual" | "profile";
  name: string;
  email: string;
  phone: string;
  details: string;
  consent: boolean;
};

/** Previously shared details can be edited, but never count as fresh consent.
 * Profile contact must be explicitly selected and reverified on each submission. */
export function initialFollowUpContact(followUp?: FollowUp | null): FollowUpContact {
  return { source: "manual", name: followUp?.name || "", email: followUp?.email || "", phone: followUp?.phone || "", details: followUp?.details || "", consent: false };
}

/** Account details are only a convenience after an explicit visitor choice.
 * The follow-up endpoint independently verifies any profile email. */
export function confirmedProfile(user: AuthUser | null | undefined): AuthUser | null {
  return user?.emailVerified === true && typeof user.email === "string" && user.email.trim() ? user : null;
}

export function contactError(contact: FollowUpContact): string {
  if (!contact.consent) return "Please confirm that this business may use these details to follow up.";
  const detailsError = followUpDetailsError(normalizeFollowUpDetails(contact.details));
  if (detailsError) return detailsError;
  if (contact.name.trim().length > 120) return "Keep your name to 120 characters or fewer.";
  const email = contact.email.trim();
  const phone = contact.phone.trim();
  if (!email && !phone) return "Add an email address or phone number so the business can reach you.";
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return "Enter a valid email address.";
  if (phone && (phone.length > 50 || !/^[+\d\s().-]+$/.test(phone) || phone.replace(/\D/g, "").length < 7)) return "Enter a phone number, including its area or country code.";
  return "";
}

export function followUpPayload(contact: FollowUpContact) {
  const error = contactError(contact);
  if (error) throw new Error(error);
  if (contact.source === "profile" && !contact.email.trim()) throw new Error("Choose your account email again, or enter contact details yourself.");
  return {
    source: contact.source,
    // An explicit empty value clears an earlier request; omission is reserved
    // for older clients that cannot display or edit follow-up details.
    details: normalizeFollowUpDetails(contact.details),
    ...(contact.name.trim() ? { name: contact.name.trim() } : {}),
    ...(contact.phone.trim() ? { phone: contact.phone.trim() } : {}),
    ...(contact.source === "profile" ? { expectedEmail: contact.email.trim() } : contact.email.trim() ? { email: contact.email.trim() } : {}),
    consent: true as const,
    consentVersion: "2026-09-13" as const,
  };
}
