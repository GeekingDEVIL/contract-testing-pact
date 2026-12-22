import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { balanceRows } from "../../src/dashboard.js";
import { FxClient, FxRateError } from "../../src/fxClient.js";
import { PaymentsClient } from "../../src/paymentsClient.js";
import { startWireMock, type WireMockHandle } from "./wiremock.js";

/**
 * The FX vendor is a third party: no broker, no provider verification. WireMock pins what the dashboard
 * assumes about it, including the ugly cases (an outage blip, a slow answer, a garbled body), so the client's
 * retry, timeout and validation paths are exercised deterministically.
 */
describe("FX vendor (WireMock stubs)", () => {
  let wiremock: WireMockHandle;
  let fx: FxClient;

  beforeAll(async () => {
    wiremock = await startWireMock();
    fx = new FxClient({ baseUrl: wiremock.baseUrl, timeoutMs: 800, retries: 1 });
  });
  afterAll(async () => wiremock.stop());
  beforeEach(async () => wiremock.resetScenarios());

  it("parses a rate given as a decimal string", async () => {
    expect(await fx.getRate("USDT", "EUR")).toBe(0.92);
  });

  it("retries once when the vendor answers 503 and then recovers", async () => {
    expect(await fx.getRate("BTC", "EUR")).toBe(61250.5);
  });

  it("does not wait longer than its timeout for a slow vendor", async () => {
    const started = Date.now();
    await expect(fx.getRate("ETH", "EUR")).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("refuses an unusable rate instead of converting with NaN", async () => {
    await expect(fx.getRate("XRP", "EUR")).rejects.toBeInstanceOf(FxRateError);
  });

  it("surfaces an unknown pair as a vendor rejection", async () => {
    await expect(fx.getRate("DOGE", "EUR")).rejects.toThrow(/rejected the request with 404/);
  });

  it("builds the balance table from both dependencies", async () => {
    const payments = new PaymentsClient({
      baseUrl: "http://payments.invalid",
      apiKey: "unused",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "wal_1",
                currency: "USDT",
                available_balance: "1000",
                pending_balance: "0",
                created_at: "2026-12-22T10:00:00",
              },
              {
                id: "wal_2",
                currency: "EUR",
                available_balance: "12.5",
                pending_balance: "0",
                created_at: "2026-12-22T10:00:00",
              },
            ],
            meta: { limit: 50, offset: 0, total: 2, has_more: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });
    const rows = await balanceRows(payments, fx);
    expect(rows).toEqual([
      { walletId: "wal_1", currency: "USDT", available: "1000", availableInEur: "920.00" },
      { walletId: "wal_2", currency: "EUR", available: "12.5", availableInEur: "12.50" },
    ]);
  });
});
