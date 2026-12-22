/**
 * Client for the FX-rate vendor the dashboard converts balances with. The vendor is not ours and has no
 * Pact Broker, so its behaviour is pinned with WireMock stubs (wiremock/mappings) rather than a contract.
 */
export class FxRateError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "FxRateError";
  }
}

export interface FxClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

export class FxClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FxClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 1500;
    this.retries = options.retries ?? 1;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Mid-market rate for one unit of `base` in `quote`. Retries once on a 5xx; never retries a timeout. */
  async getRate(base: string, quote: string): Promise<number> {
    const url = `${this.baseUrl}/v1/rates?base=${encodeURIComponent(base)}&quote=${encodeURIComponent(quote)}`;
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (response.status >= 500) {
          lastError = new FxRateError(`FX vendor returned ${response.status}`);
          continue;
        }
        if (!response.ok) throw new FxRateError(`FX vendor rejected the request with ${response.status}`);
        const body = (await response.json()) as { rate?: unknown };
        const rate = typeof body.rate === "string" ? Number(body.rate) : body.rate;
        if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
          throw new FxRateError(`FX vendor returned an unusable rate: ${JSON.stringify(body)}`);
        }
        return rate;
      } catch (error) {
        if (error instanceof FxRateError) throw error;
        if ((error as Error).name === "AbortError")
          throw new FxRateError(`FX vendor timed out after ${this.timeoutMs} ms`, error);
        throw new FxRateError("FX vendor request failed", error);
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new FxRateError("FX vendor unavailable");
  }
}
