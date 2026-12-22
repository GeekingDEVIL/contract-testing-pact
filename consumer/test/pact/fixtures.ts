/**
 * Values shared between the consumer's interactions and the provider's state handlers. The provider state
 * names below are the contract's vocabulary: provider/states/handlers.py implements each one.
 */
export const CONSUMER = "merchant-dashboard";
export const PROVIDER = "payments-sandbox";

export const API_KEY = "sk_test_contract_dashboard";
export const WALLET_ID = "wal_c0ntract0000000000usdt";
export const MISSING_WALLET_ID = "wal_c0ntract00000000missing";
export const PROCESSING_PAYOUT_ID = "po_c0ntract000000processing";
export const REPLAY_KEY = "idem-contract-replay";

export const STATES = {
  merchant: "a merchant exists with the contract API key",
  fundedWallet: "the merchant has a USDT wallet wal_c0ntract0000000000usdt with 1000.00 available",
  poorWallet: "the merchant has a USDT wallet wal_c0ntract0000000000usdt with 10.00 available",
  noSuchWallet: "no wallet with id wal_c0ntract00000000missing exists",
  processingPayout: "a processing payout po_c0ntract000000processing exists on the merchant's wallet",
  replayedPayout: "a payout was already created with Idempotency-Key idem-contract-replay",
} as const;

export const PAYOUT_REQUEST = {
  wallet_id: WALLET_ID,
  amount: "25.00",
  destination: { type: "crypto" as const, address: "TContractDashboardPayout1111111111", network: "TRC20" },
  reference: "dashboard-contract",
};

export const MONEY = /^-?\d+(\.\d{1,8})?$/;
/** Naive or zoned ISO-8601; the sandbox emits naive UTC timestamps with optional microseconds. */
export const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})?$/;
export const ID = (prefix: string) => new RegExp(`^${prefix}_[0-9a-z]+$`);
