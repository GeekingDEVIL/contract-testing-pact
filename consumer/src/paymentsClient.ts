import type { ApiErrorBody, Merchant, Page, Payout, PayoutRequest, Wallet } from "./types.js";

/** A non-2xx answer from the payments API, with the fields the error envelope guarantees. */
export class PaymentsApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "PaymentsApiError";
  }
}

export interface PaymentsClientOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

/**
 * The dashboard's only way of talking to the payments sandbox. Every method here has a matching
 * interaction in the Pact contract (test/pact), which is what the provider is verified against.
 */
export class PaymentsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: PaymentsClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  me(): Promise<Merchant> {
    return this.request<Merchant>("GET", "/v1/me");
  }

  async listWallets(limit = 50): Promise<Page<Wallet>> {
    return this.requestPage<Wallet>("GET", `/v1/wallets?limit=${limit}&offset=0`);
  }

  getWallet(walletId: string): Promise<Wallet> {
    return this.request<Wallet>("GET", `/v1/wallets/${encodeURIComponent(walletId)}`);
  }

  /** Creates a payout; the same idempotency key with the same body returns the original payout. */
  async createPayout(
    input: PayoutRequest,
    idempotencyKey: string,
  ): Promise<{ payout: Payout; replayed: boolean }> {
    const response = await this.send("POST", "/v1/payouts", {
      body: input,
      headers: { "Idempotency-Key": idempotencyKey },
    });
    const body = (await response.json()) as { data: Payout };
    return { payout: body.data, replayed: response.headers.get("Idempotent-Replayed") === "true" };
  }

  getPayout(payoutId: string): Promise<Payout> {
    return this.request<Payout>("GET", `/v1/payouts/${encodeURIComponent(payoutId)}`);
  }

  cancelPayout(payoutId: string): Promise<Payout> {
    return this.request<Payout>("POST", `/v1/payouts/${encodeURIComponent(payoutId)}/cancel`);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.send(method, path, { body });
    const json = (await response.json()) as { data: T };
    return json.data;
  }

  private async requestPage<T>(method: string, path: string): Promise<Page<T>> {
    const response = await this.send(method, path, {});
    return (await response.json()) as Page<T>;
  }

  private async send(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> },
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-API-Key": this.apiKey,
      ...options.headers,
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    if (!response.ok) {
      let parsed: ApiErrorBody | undefined;
      try {
        parsed = (await response.json()) as ApiErrorBody;
      } catch {
        parsed = undefined;
      }
      const err = parsed?.error;
      throw new PaymentsApiError(
        response.status,
        err?.code ?? "http_error",
        err?.message ?? `HTTP ${response.status}`,
        err?.details,
        err?.request_id,
      );
    }
    return response;
  }
}
