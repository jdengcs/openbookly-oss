import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Business } from "@/lib/types";
import { BillingConfirmationNotice, BillingPanel } from "./billing-panel";
import type { BillingConfirmation, BillingConfirmationState } from "./billing-confirmation";
beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());
const business: Business = { id: "business", placeId: "google:one", name: "Owner business", address: "Owner address", category: "Cafe", latitude: null, longitude: null, source: "openbookly", contactName: "Owner", claimStatus: "self-attested", subscriptionStatus: "free", createdAt: "2026-09-13", premium: true, premiumSource: "complimentary", complimentaryUntil: "2027-01-01" };

it("labels complimentary access honestly and does not claim payment or request a subscription", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business, paymentReturn: "success", onBusinessUpdated: () => {} }));
  expect(html).toContain("Complimentary Premium");
  expect(html).toContain("No subscription required.");
  expect(html).toContain("No payment is collected for complimentary access");
  expect(html).not.toContain("Your Premium subscription is active");
  expect(html).not.toContain("$20 / month for this business");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Complimentary access is active/);
});
it("preserves paid-plan presentation and billing management when Stripe is the entitlement source", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business: { ...business, subscriptionStatus: "active", premiumSource: "stripe" }, paymentReturn: null, onBusinessUpdated: () => {} }));
  expect(html).toContain("$20 / month for this business");
  expect(html).toContain("Manage your subscription");
  expect(html).toContain("Open billing portal");
});

it("does not claim checkout succeeded based on stored Stripe Premium and a return URL", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business: { ...business, subscriptionStatus: "active", premiumSource: "stripe" }, paymentReturn: "success", checkoutSessionId: "cs_live_example", onBusinessUpdated: () => {} }));
  expect(html).toContain("Checking your subscription with Stripe");
  expect(html).not.toContain("Your Premium subscription is active");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Checking your subscription/);
});

it("blocks checkout immediately when returning before a subscription is confirmed", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business: { ...business, premium: false, premiumSource: null }, paymentReturn: "success", checkoutSessionId: "cs_live_example", onBusinessUpdated: () => {} }));
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Checking your subscription/);
  expect(html).not.toContain("Your Premium subscription is active");
});

it("provides provider refresh even without a checkout return", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business: { ...business, premium: false, premiumSource: null }, paymentReturn: null, onBusinessUpdated: () => {} }));
  expect(html).toContain("Refresh subscription status");
  expect(html).toContain("Give your business a gold star");
});

const notice = (state: BillingConfirmationState) => renderToStaticMarkup(React.createElement(BillingConfirmationNotice, { state }));
const settled = (status: BillingConfirmation["status"], changes: Partial<Business> = {}): BillingConfirmationState => ({ phase: "settled", result: { status, business: { ...business, ...changes } } });

it("shows a success notice only for a fresh Stripe-confirmed result", () => {
  expect(notice(settled("active", { premiumSource: "stripe", subscriptionStatus: "active" }))).toContain("Your Premium subscription is active");
  expect(notice(settled("active"))).not.toContain("Your Premium subscription is active");
  expect(notice(settled("active", { premiumSource: "stripe", premium: false }))).not.toContain("Your Premium subscription is active");
});

it("shows useful distinct pending, incomplete, expired and updated states", () => {
  expect(notice(settled("pending"))).toContain("before starting another checkout");
  expect(notice(settled("incomplete"))).toContain("Checkout hasn’t been completed");
  expect(notice(settled("expired"))).toContain("That checkout has expired");
  expect(notice(settled("updated"))).toContain("Your subscription status is up to date");
  for (const status of ["pending", "incomplete", "expired", "updated"] as const) expect(notice(settled(status))).not.toContain("ob-notice-success");
});

it("announces a failed check accessibly without implying payment succeeded", () => {
  const html = notice({ phase: "failed", error: "Checking your subscription took too long. Please try again." });
  expect(html).toContain('role="alert"');
  expect(html).toContain("Please try again.");
  expect(html).not.toContain("ob-notice-success");
});

it("shows scheduled cancellation in the paid plan", () => {
  const html = renderToStaticMarkup(React.createElement(BillingPanel, { business: { ...business, premiumSource: "stripe", subscriptionStatus: "active", subscriptionPeriodEnd: "2026-10-14T00:00:00Z", cancelAtPeriodEnd: true }, paymentReturn: null, onBusinessUpdated: () => {} }));
  expect(html).toContain("Premium access ends October 14, 2026");
  expect(html).toContain("Your subscription won’t renew.");
});
