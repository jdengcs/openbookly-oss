import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Business } from "@/lib/types";
import { billingNeedsConfirmation, confirmSubscription, subscriptionCheckUncertain, subscriptionPeriodLabel, type BillingConfirmation, type BillingConfirmationState } from "./billing-confirmation";

const business: Business = {
  id: "business-one", placeId: "google:one", name: "Owner business", address: "Owner address", category: "Cafe",
  latitude: null, longitude: null, source: "openbookly", contactName: "Owner", claimStatus: "self-attested",
  subscriptionStatus: "active", premium: true, premiumSource: "stripe", createdAt: "2026-09-13",
};
const result = (status: BillingConfirmation["status"] = "active", changes: Partial<Business> = {}) => ({ status, business: { ...business, ...changes } });
const response = (status: BillingConfirmation["status"] = "active", changes: Partial<Business> = {}) => Response.json(result(status, changes));
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => { vi.useFakeTimers(); fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("subscription reconciliation", () => {
  it("checks the returned session for this business using an uncached authenticated mutation", async () => {
    fetchMock.mockResolvedValue(response());
    const confirmed = await confirmSubscription(business.id, "cs_live_example", new AbortController().signal);
    expect(confirmed.status).toBe("active");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/confirm", expect.objectContaining({
      method: "POST", cache: "no-store", body: JSON.stringify({ businessId: business.id, sessionId: "cs_live_example" }), signal: expect.any(AbortSignal),
    }));
  });

  it("asks the provider reconciliation endpoint to refresh portal, manual and legacy returns without a session", async () => {
    fetchMock.mockResolvedValue(response("updated", { premium: false, premiumSource: null, subscriptionStatus: "canceled" }));
    await confirmSubscription(business.id, null, new AbortController().signal);
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ businessId: business.id });
  });

  it("retries pending payment only until the first freshly confirmed subscription", async () => {
    fetchMock.mockResolvedValueOnce(response("pending", { premium: false, premiumSource: null })).mockResolvedValueOnce(response());
    const promise = confirmSubscription(business.id, "cs_live_example", new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await promise).status).toBe("active");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops polling an unsettled payment after four attempts", async () => {
    fetchMock.mockImplementation(async () => response("pending", { premium: false, premiumSource: null }));
    const promise = confirmSubscription(business.id, null, new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await promise).status).toBe("pending");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a recognized competing billing update and stops when it settles", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Please retry.", code: "billing_update_busy" }, { status: 409 })).mockResolvedValueOnce(response());
    const promise = confirmSubscription(business.id, null, new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await promise).status).toBe("active");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("limits busy responses to four attempts and exposes the failure for manual retry", async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: "Please retry.", code: "billing_update_busy" }, { status: 409 }));
    const assertion = expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("Please retry.");
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([401, 403, 404, 409, 429, 503])("does not automatically retry other HTTP %s failures", async status => {
    fetchMock.mockResolvedValue(Response.json({ error: "Unable to confirm.", code: "other_error" }, { status }));
    await expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("Unable to confirm.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not silently loop on a network error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network unavailable"));
    await expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("Network unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("times out a hanging request and aborts its fetch", async () => {
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))));
    const assertion = expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("Checking your subscription took too long. Please try again.");
    await vi.advanceTimersByTimeAsync(65_000);
    await assertion;
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not start an already canceled business check", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(confirmSubscription(business.id, null, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels pending retry timers when the owner switches business or leaves", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => response("pending"));
    const assertion = expect(confirmSubscription(business.id, null, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a late response from a canceled request even if the transport ignored abort", async () => {
    const controller = new AbortController();
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const assertion = expect(confirmSubscription(business.id, null, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    controller.abort(); finish(response());
    await assertion;
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("never accepts another business in the response", async () => {
    fetchMock.mockResolvedValue(response("active", { id: "another-business" }));
    await expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("We couldn’t check your subscription.");
  });

  it.each([{ premium: true, premiumSource: "complimentary" as const }, { premium: false, premiumSource: "stripe" as const }, { premium: true, premiumSource: null }])("does not accept an active result without fresh Stripe entitlement: %j", async changes => {
    fetchMock.mockResolvedValue(response("active", changes));
    await expect(confirmSubscription(business.id, null, new AbortController().signal)).rejects.toThrow("We couldn’t check your subscription.");
  });

  it.each(["incomplete", "expired", "updated"] as const)("does not poll a terminal %s result", async status => {
    fetchMock.mockResolvedValue(response(status));
    expect((await confirmSubscription(business.id, null, new AbortController().signal)).status).toBe(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("billing presentation", () => {
  it("refreshes checkout and portal returns but ignores arbitrary URL values", () => {
    for (const value of ["success", "portal", "cancel", "canceled", "cancelled"]) expect(billingNeedsConfirmation(value)).toBe(true);
    for (const value of [null, "active", "paid", ""]) expect(billingNeedsConfirmation(value)).toBe(false);
  });

  it("blocks another checkout while payment is checking, pending or uncertain", () => {
    const states: BillingConfirmationState[] = [{ phase: "checking" }, { phase: "failed", error: "Unavailable" }, { phase: "settled", result: result("pending") }];
    for (const state of states) expect(subscriptionCheckUncertain(state)).toBe(true);
    expect(subscriptionCheckUncertain({ phase: "idle" })).toBe(false);
    expect(subscriptionCheckUncertain({ phase: "settled", result: result("expired") })).toBe(false);
    expect(subscriptionCheckUncertain({ phase: "settled", result: result("incomplete") })).toBe(false);
  });

  it("shows renewal, trial and scheduled cancellation dates only for Stripe Premium", () => {
    const paid = { ...business, subscriptionPeriodEnd: "2026-10-14T00:00:00Z" };
    expect(subscriptionPeriodLabel(paid)).toBe("Next renewal: October 14, 2026.");
    expect(subscriptionPeriodLabel({ ...paid, cancelAtPeriodEnd: true })).toBe("Premium access ends October 14, 2026. Your subscription won’t renew.");
    expect(subscriptionPeriodLabel({ ...paid, subscriptionStatus: "trialing" })).toBe("Your trial ends October 14, 2026.");
    expect(subscriptionPeriodLabel({ ...paid, premiumSource: "complimentary" })).toBeNull();
    expect(subscriptionPeriodLabel({ ...paid, premium: false })).toBeNull();
    expect(subscriptionPeriodLabel({ ...paid, subscriptionPeriodEnd: "invalid" })).toBeNull();
  });
});
