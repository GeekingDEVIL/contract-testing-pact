import fs from "node:fs";
import path from "node:path";
import { MatchersV3, PactV4, SpecificationVersion } from "@pact-foundation/pact";
import { describe, expect, it } from "vitest";
import { PaymentsApiError, PaymentsClient } from "../../src/paymentsClient.js";
import {
  API_KEY,
  CONSUMER,
  ID,
  MISSING_WALLET_ID,
  MONEY,
  PAYOUT_REQUEST,
  PROCESSING_PAYOUT_ID,
  PROVIDER,
  REPLAY_KEY,
  STATES,
  TIMESTAMP,
  WALLET_ID,
} from "./fixtures.js";

const { like, eachLike, regex, integer, boolean, nullValue, string } = MatchersV3;

const pact = new PactV4({
  consumer: CONSUMER,
  provider: PROVIDER,
  dir: path.resolve(process.cwd(), "pacts"),
  spec: SpecificationVersion.SPECIFICATION_VERSION_V4,
  logLevel: "warn",
});

const authHeaders = { "X-API-Key": API_KEY, Accept: "application/json" };
const jsonHeaders = { ...authHeaders, "Content-Type": "application/json" };

const wallet = {
  id: regex(ID("wal"), WALLET_ID),
  currency: "USDT",
  available_balance: regex(MONEY, "1000"),
  pending_balance: regex(MONEY, "0"),
  created_at: regex(TIMESTAMP, "2026-12-22T10:15:30.123456"),
};

const payout = (status: string) => ({
  id: regex(ID("po"), "po_c0ntract00000000created01"),
  wallet_id: WALLET_ID,
  amount: regex(MONEY, "25"),
  fee: regex(MONEY, "0.125"),
  currency: "USDT",
  status,
  destination_type: "crypto",
  reference: like("dashboard-contract"),
  created_at: regex(TIMESTAMP, "2026-12-22T10:15:30.123456"),
});

const errorBody = (code: string) => ({
  error: {
    code,
    message: string("human readable"),
    request_id: regex(/^req_[0-9a-f]+$/, "req_0123456789abcdef"),
  },
});

function client(mockServerUrl: string, apiKey = API_KEY): PaymentsClient {
  return new PaymentsClient({ baseUrl: mockServerUrl, apiKey });
}

describe(`${CONSUMER} -> ${PROVIDER}`, () => {
  it("identifies the merchant behind the API key", async () => {
    await pact
      .addInteraction()
      .given(STATES.merchant)
      .uponReceiving("a request for the current merchant")
      .withRequest("GET", "/v1/me", (b) => b.headers(authHeaders))
      .willRespondWith(200, (b) =>
        b.jsonBody({
          data: {
            id: regex(ID("mch"), "mch_c0ntract0000000000001"),
            name: string("Contract Dashboard Ltd"),
            email: regex(/^[^@\s]+@[^@\s]+$/, "dashboard@example.com"),
            created_at: regex(TIMESTAMP, "2026-12-22T10:15:30.123456"),
          },
        }),
      )
      .executeTest(async (mock) => {
        const me = await client(mock.url).me();
        expect(me.id).toMatch(ID("mch"));
        expect(me.email).toContain("@");
      });
  });

  it("rejects a missing API key with the standard error envelope", async () => {
    await pact
      .addInteraction()
      .uponReceiving("a request for the current merchant without an API key")
      .withRequest("GET", "/v1/me", (b) => b.headers({ Accept: "application/json" }))
      .willRespondWith(401, (b) => b.jsonBody(errorBody("unauthorized")))
      .executeTest(async (mock) => {
        const anonymous = new PaymentsClient({
          baseUrl: mock.url,
          apiKey: "",
          fetchImpl: (url, init) => {
            const headers = new Headers(init?.headers);
            headers.delete("X-API-Key");
            return fetch(url, { ...init, headers });
          },
        });
        await expect(anonymous.me()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
      });
  });

  it("lists the merchant's wallets as a page", async () => {
    await pact
      .addInteraction()
      .given(STATES.fundedWallet)
      .uponReceiving("a request for the first page of wallets")
      .withRequest("GET", "/v1/wallets", (b) => b.query({ limit: "50", offset: "0" }).headers(authHeaders))
      .willRespondWith(200, (b) =>
        b.jsonBody({
          data: eachLike(wallet),
          meta: { limit: integer(50), offset: integer(0), total: integer(1), has_more: boolean(false) },
        }),
      )
      .executeTest(async (mock) => {
        const page = await client(mock.url).listWallets();
        expect(page.data.length).toBeGreaterThan(0);
        expect(page.data[0]?.available_balance).toMatch(MONEY);
        expect(page.meta.has_more).toBe(false);
      });
  });

  it("reports an unknown wallet as not_found", async () => {
    await pact
      .addInteraction()
      .given(STATES.noSuchWallet)
      .uponReceiving("a request for a wallet that does not exist")
      .withRequest("GET", `/v1/wallets/${MISSING_WALLET_ID}`, (b) => b.headers(authHeaders))
      .willRespondWith(404, (b) => b.jsonBody(errorBody("not_found")))
      .executeTest(async (mock) => {
        const error = await client(mock.url)
          .getWallet(MISSING_WALLET_ID)
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(PaymentsApiError);
        expect(error).toMatchObject({ status: 404, code: "not_found" });
      });
  });

  it("creates a payout with an idempotency key", async () => {
    await pact
      .addInteraction()
      .given(STATES.fundedWallet)
      .uponReceiving("a request to create a 25.00 USDT crypto payout")
      .withRequest("POST", "/v1/payouts", (b) =>
        b.headers({ ...jsonHeaders, "Idempotency-Key": "idem-contract-create" }).jsonBody(PAYOUT_REQUEST),
      )
      .willRespondWith(201, (b) => b.jsonBody({ data: payout("processing") }))
      .executeTest(async (mock) => {
        const { payout: created, replayed } = await client(mock.url).createPayout(
          PAYOUT_REQUEST,
          "idem-contract-create",
        );
        expect(created.status).toBe("processing");
        expect(created.fee).toMatch(MONEY);
        expect(replayed).toBe(false);
      });
  });

  it("returns the original payout when the idempotency key is reused with the same body", async () => {
    await pact
      .addInteraction()
      .given(STATES.replayedPayout)
      .uponReceiving("a repeat of a payout request with the same Idempotency-Key")
      .withRequest("POST", "/v1/payouts", (b) =>
        b.headers({ ...jsonHeaders, "Idempotency-Key": REPLAY_KEY }).jsonBody(PAYOUT_REQUEST),
      )
      // A replay answers with the ORIGINAL status (201), like Stripe; the header is what marks it as a replay.
      .willRespondWith(201, (b) =>
        b.headers({ "Idempotent-Replayed": "true" }).jsonBody({ data: payout("processing") }),
      )
      .executeTest(async (mock) => {
        const { replayed } = await client(mock.url).createPayout(PAYOUT_REQUEST, REPLAY_KEY);
        expect(replayed).toBe(true);
      });
  });

  it("refuses a payout the wallet cannot cover, naming the shortfall", async () => {
    await pact
      .addInteraction()
      .given(STATES.poorWallet)
      .uponReceiving("a request to create a payout larger than the available balance")
      .withRequest("POST", "/v1/payouts", (b) =>
        b
          .headers({ ...jsonHeaders, "Idempotency-Key": "idem-contract-insufficient" })
          .jsonBody(PAYOUT_REQUEST),
      )
      .willRespondWith(422, (b) =>
        b.jsonBody({
          error: {
            code: "insufficient_funds",
            message: string("not enough available balance"),
            details: { available_balance: regex(MONEY, "10.00"), required: regex(MONEY, "25.125") },
            request_id: regex(/^req_[0-9a-f]+$/, "req_0123456789abcdef"),
          },
        }),
      )
      .executeTest(async (mock) => {
        const error = (await client(mock.url)
          .createPayout(PAYOUT_REQUEST, "idem-contract-insufficient")
          .catch((e: unknown) => e)) as PaymentsApiError;
        expect(error.code).toBe("insufficient_funds");
        expect((error.details as { required: string }).required).toMatch(MONEY);
      });
  });

  it("requires an idempotency key on payout creation", async () => {
    await pact
      .addInteraction()
      .given(STATES.fundedWallet)
      .uponReceiving("a request to create a payout without an Idempotency-Key")
      .withRequest("POST", "/v1/payouts", (b) => b.headers(jsonHeaders).jsonBody(PAYOUT_REQUEST))
      .willRespondWith(400, (b) => b.jsonBody(errorBody("idempotency_key_required")))
      .executeTest(async (mock) => {
        const bare = new PaymentsClient({
          baseUrl: mock.url,
          apiKey: API_KEY,
          fetchImpl: (url, init) => {
            const headers = new Headers(init?.headers);
            headers.delete("Idempotency-Key");
            return fetch(url, { ...init, headers });
          },
        });
        await expect(bare.createPayout(PAYOUT_REQUEST, "ignored")).rejects.toMatchObject({
          status: 400,
          code: "idempotency_key_required",
        });
      });
  });

  it("reads a payout that is still processing", async () => {
    await pact
      .addInteraction()
      .given(STATES.processingPayout)
      .uponReceiving("a request for a processing payout")
      .withRequest("GET", `/v1/payouts/${PROCESSING_PAYOUT_ID}`, (b) => b.headers(authHeaders))
      .willRespondWith(200, (b) =>
        b.jsonBody({
          data: {
            ...payout("processing"),
            id: PROCESSING_PAYOUT_ID,
            tx_hash: nullValue(),
            completed_at: nullValue(),
          },
        }),
      )
      .executeTest(async (mock) => {
        const p = await client(mock.url).getPayout(PROCESSING_PAYOUT_ID);
        expect(p.id).toBe(PROCESSING_PAYOUT_ID);
        expect(p.status).toBe("processing");
      });
  });

  it("cancels a processing payout", async () => {
    await pact
      .addInteraction()
      .given(STATES.processingPayout)
      .uponReceiving("a request to cancel a processing payout")
      .withRequest("POST", `/v1/payouts/${PROCESSING_PAYOUT_ID}/cancel`, (b) => b.headers(authHeaders))
      .willRespondWith(200, (b) => b.jsonBody({ data: { ...payout("cancelled"), id: PROCESSING_PAYOUT_ID } }))
      .executeTest(async (mock) => {
        const p = await client(mock.url).cancelPayout(PROCESSING_PAYOUT_ID);
        expect(p.status).toBe("cancelled");
      });
  });
});

describe("the written pact file", () => {
  it("is V4 and covers every provider state the fixtures declare", () => {
    const file = path.resolve(process.cwd(), "pacts", `${CONSUMER}-${PROVIDER}.json`);
    expect(fs.existsSync(file)).toBe(true);
    const written = JSON.parse(fs.readFileSync(file, "utf8")) as {
      metadata: { pactSpecification: { version: string } };
      interactions: { description: string; providerStates?: { name: string }[] }[];
    };
    expect(written.metadata.pactSpecification.version).toBe("4.0");
    expect(written.interactions.length).toBe(10);
    const used = new Set(written.interactions.flatMap((i) => (i.providerStates ?? []).map((s) => s.name)));
    for (const state of Object.values(STATES)) expect(used).toContain(state);
  });
});
