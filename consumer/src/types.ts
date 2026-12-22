/** Wire types of the payments sandbox API, as the dashboard understands them. Money is always a decimal string. */

export interface Merchant {
  id: string;
  name: string;
  email: string;
  created_at: string;
}

export interface Wallet {
  id: string;
  currency: string;
  available_balance: string;
  pending_balance: string;
  created_at: string;
}

export type PayoutStatus = "processing" | "completed" | "failed" | "cancelled";

export interface CryptoDestination {
  type: "crypto";
  address: string;
  network?: string;
}

export interface BankDestination {
  type: "bank";
  account_holder: string;
  iban: string;
  bic: string;
  bank_country?: string;
}

export interface PayoutRequest {
  wallet_id: string;
  amount: string;
  destination: CryptoDestination | BankDestination;
  reference?: string;
}

export interface Payout {
  id: string;
  wallet_id: string;
  amount: string;
  fee: string;
  currency: string;
  status: PayoutStatus;
  destination_type: string;
  reference: string | null;
  created_at: string;
}

export interface PageMeta {
  limit: number;
  offset: number;
  total: number;
  has_more: boolean;
}

export interface Page<T> {
  data: T[];
  meta: PageMeta;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; request_id?: string };
}
