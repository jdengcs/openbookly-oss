import { afterEach, beforeEach, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
import { consumeLimit } from "../../lib/server/db";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("SUPABASE_URL", "https://example.invalid"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-key"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("logs only safe status/code/timeout classifications for unavailable durable limits", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockResolvedValue({ data: null, status: 504, error: { code: "PGRST000", message: "TimeoutError private-provider-message user@example.invalid" } });
  await expect(consumeLimit("private-fingerprint", 5, 60)).rejects.toMatchObject({ status: 503 });
  expect(log).toHaveBeenCalledWith("Secure request limit check failed", { status: 504, code: "PGRST000", timeout: true });
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|user@example/);
});
it("distinguishes a normal exhausted allowance without logging it as a provider failure", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockResolvedValue({ data: false, status: 200, error: null });
  await expect(consumeLimit("key", 5, 60)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
  expect(log).not.toHaveBeenCalled();
});
