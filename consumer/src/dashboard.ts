import type { FxClient } from "./fxClient.js";
import type { PaymentsClient } from "./paymentsClient.js";

export interface BalanceRow {
  walletId: string;
  currency: string;
  available: string;
  availableInEur: string;
}

/** The home screen's balance table: every wallet's available balance, converted to EUR with the vendor's rate. */
export async function balanceRows(payments: PaymentsClient, fx: FxClient): Promise<BalanceRow[]> {
  const wallets = await payments.listWallets();
  const rows: BalanceRow[] = [];
  for (const wallet of wallets.data) {
    const rate = wallet.currency === "EUR" ? 1 : await fx.getRate(wallet.currency, "EUR");
    rows.push({
      walletId: wallet.id,
      currency: wallet.currency,
      available: wallet.available_balance,
      availableInEur: (Number(wallet.available_balance) * rate).toFixed(2),
    });
  }
  return rows;
}
