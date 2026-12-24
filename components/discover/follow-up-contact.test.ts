import { describe, expect, it } from "vitest";
import { confirmedProfile, contactError, followUpPayload, initialFollowUpContact, type FollowUpContact } from "./follow-up-contact";
import type { FollowUp } from "@/lib/types";

const contact: FollowUpContact = { source: "manual", name: " Visitor ", email: "visitor@example.com", phone: "", details: "", consent: true };

describe("optional business follow-up consent", () => {
  it("refuses contact submission without fresh explicit consent", () => {
    expect(() => followUpPayload({ ...contact, consent: false })).toThrow(/confirm/);
  });
  it("requires a useful email or phone while accepting phone-only visitors", () => {
    expect(contactError({ ...contact, email: "", phone: "" })).toMatch(/email address or phone/);
    expect(contactError({ ...contact, email: "", phone: "+1 (212) 555-0101" })).toBe("");
    expect(contactError({ ...contact, phone: "call me" })).toMatch(/phone number/);
    expect(contactError({ ...contact, email: "not email" })).toMatch(/valid email/);
  });
  it("does not offer an unverified account email", () => {
    const user = { id: "id", email: "owner@example.com", displayName: "Owner", emailVerified: false };
    expect(confirmedProfile(user)).toBeNull();
    expect(confirmedProfile({ ...user, emailVerified: true })).toMatchObject({ email: user.email });
  });
  it("binds an explicitly selected profile to the displayed email without submitting it as manual data", () => {
    expect(followUpPayload({ ...contact, source: "profile" })).toEqual({ source: "profile", name: "Visitor", expectedEmail: "visitor@example.com", details: "", consent: true, consentVersion: "2026-09-13" });
  });
  it("omits empty fields and never includes conversation text in the contact payload", () => {
    expect(followUpPayload({ ...contact, name: "", email: "", phone: "+12125550101" })).toEqual({ source: "manual", phone: "+12125550101", details: "", consent: true, consentVersion: "2026-09-13" });
  });
  it("sends multiline details as plain text and sends explicit blank to clear earlier details", () => {
    expect(followUpPayload({ ...contact, details: "  Call after 5.\r\n<script>plain text</script>  " }).details).toBe("Call after 5.\n<script>plain text</script>");
    expect(followUpPayload({ ...contact, details: " \n " }).details).toBe("");
    expect(contactError({ ...contact, details: "x".repeat(2000) })).toBe("");
    expect(contactError({ ...contact, details: "x".repeat(2001) })).toMatch(/2,000/);
    expect(contactError({ ...contact, details: "hidden\u0007" })).toMatch(/unsupported/);
  });
  it("prefills saved contact and request details for editing without reusing old consent or profile authorization", () => {
    const saved: FollowUp = { id: "follow-up", conversationId: "conversation", status: "requested", name: "Visitor", email: "visitor@example.com", phone: null, details: "Call after 5.", source: "profile", consentVersion: "2026-09-13", consentAt: "2026-09-13T18:00:00Z", createdAt: "2026-09-13T18:00:00Z", updatedAt: "2026-09-13T18:00:00Z" };
    expect(initialFollowUpContact(saved)).toEqual({ source: "manual", name: "Visitor", email: "visitor@example.com", phone: "", details: "Call after 5.", consent: false });
    expect(() => followUpPayload(initialFollowUpContact(saved))).toThrow(/confirm/);
    expect(initialFollowUpContact(null)).toMatchObject({ details: "", consent: false });
  });
});
