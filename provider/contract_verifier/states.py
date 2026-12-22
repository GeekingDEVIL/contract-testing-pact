"""
Provider states: one function per `given(...)` in the consumer's pact.

Each state puts the sandbox's database into exactly the shape the interaction assumes, through the sandbox's
own SQLAlchemy models (so a schema change breaks these loudly), and tears it down afterwards so interactions
never see each other's data. The replay state goes through HTTP on purpose: an idempotency record is the
outcome of a real request, so the real request is the only honest way to create one.
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import httpx
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session, sessionmaker

log = logging.getLogger(__name__)

# The contract's fixed vocabulary. These literals appear in consumer/test/pact/fixtures.ts too.
API_KEY = "sk_test_contract_dashboard"
MERCHANT_ID = "mch_c0ntract0000000000001"
WALLET_ID = "wal_c0ntract0000000000usdt"
MISSING_WALLET_ID = "wal_c0ntract00000000missing"
PROCESSING_PAYOUT_ID = "po_c0ntract000000processing"
REPLAY_KEY = "idem-contract-replay"
REPLAY_BODY = {
    "wallet_id": WALLET_ID,
    "amount": "25.00",
    "destination": {"type": "crypto", "address": "TContractDashboardPayout1111111111", "network": "TRC20"},
    "reference": "dashboard-contract",
}

STATE_MERCHANT = "a merchant exists with the contract API key"
STATE_FUNDED = "the merchant has a USDT wallet wal_c0ntract0000000000usdt with 1000.00 available"
STATE_POOR = "the merchant has a USDT wallet wal_c0ntract0000000000usdt with 10.00 available"
STATE_NO_WALLET = "no wallet with id wal_c0ntract00000000missing exists"
STATE_PROCESSING = "a processing payout po_c0ntract000000processing exists on the merchant's wallet"
STATE_REPLAY = "a payout was already created with Idempotency-Key idem-contract-replay"

StateFn = Callable[..., Mapping[str, Any] | None]


def hash_key(raw: str) -> str:
    # Mirrors app.auth.hash_key; kept local so this module reads without the sandbox installed.
    return hashlib.sha256(raw.encode()).hexdigest()


@dataclass
class ProviderStates:
    """Builds the state-name -> handler mapping that pact-python's Verifier.state_handler consumes."""

    database_url: str
    base_url: str

    def __post_init__(self) -> None:
        from app import models  # the sandbox's own models, installed from its checkout

        self.models = models
        engine = create_engine(self.database_url, connect_args={"check_same_thread": False})
        self._session = sessionmaker(bind=engine, expire_on_commit=False)

    # ---- public mapping -------------------------------------------------------------------------

    def handlers(self) -> dict[str, StateFn]:
        return {
            STATE_MERCHANT: self._wrap(self.merchant_exists),
            STATE_FUNDED: self._wrap(lambda db: self.wallet_with(db, Decimal("1000.00"))),
            STATE_POOR: self._wrap(lambda db: self.wallet_with(db, Decimal("10.00"))),
            STATE_NO_WALLET: self._wrap(self.no_such_wallet),
            STATE_PROCESSING: self._wrap(self.processing_payout),
            STATE_REPLAY: self._wrap(self.replayed_payout),
        }

    def _wrap(self, setup: Callable[[Session], None]) -> StateFn:
        def handler(action: str = "setup", **_: Any) -> None:
            with self._session() as db:
                if action == "teardown":
                    self.clear(db)
                else:
                    self.clear(db)
                    setup(db)
                    db.commit()

        return handler

    # ---- state builders -------------------------------------------------------------------------

    def clear(self, db: Session) -> None:
        """Remove everything the contract merchant owns. Idempotent, so setup and teardown both call it."""
        m = self.models
        for table in (m.IdempotencyRecord, m.LedgerEntry, m.Payout, m.Deposit, m.Wallet):
            db.execute(delete(table).where(table.merchant_id == MERCHANT_ID))
        db.execute(delete(m.Merchant).where(m.Merchant.id == MERCHANT_ID))
        db.commit()

    def merchant_exists(self, db: Session) -> None:
        db.add(
            self.models.Merchant(
                id=MERCHANT_ID,
                name="Contract Dashboard Ltd",
                email="dashboard@contract.example",
                api_key_hash=hash_key(API_KEY),
            )
        )

    def wallet_with(self, db: Session, available: Decimal) -> None:
        self.merchant_exists(db)
        db.add(
            self.models.Wallet(
                id=WALLET_ID,
                merchant_id=MERCHANT_ID,
                currency="USDT",
                available_balance=available,
                pending_balance=Decimal("0"),
            )
        )

    def no_such_wallet(self, db: Session) -> None:
        self.merchant_exists(db)
        db.flush()
        assert db.get(self.models.Wallet, MISSING_WALLET_ID) is None

    def processing_payout(self, db: Session) -> None:
        self.wallet_with(db, Decimal("974.875"))
        db.add(
            self.models.Payout(
                id=PROCESSING_PAYOUT_ID,
                merchant_id=MERCHANT_ID,
                wallet_id=WALLET_ID,
                amount=Decimal("25.00"),
                fee=Decimal("0.125"),
                currency="USDT",
                status="processing",
                destination_type="crypto",
                destination=REPLAY_BODY["destination"],
                reference="dashboard-contract",
            )
        )
        wallet = db.get(self.models.Wallet, WALLET_ID)
        assert wallet is not None
        wallet.pending_balance = Decimal("25.125")

    def replayed_payout(self, db: Session) -> None:
        self.wallet_with(db, Decimal("1000.00"))
        db.commit()
        response = httpx.post(
            f"{self.base_url}/v1/payouts",
            json=REPLAY_BODY,
            headers={"X-API-Key": API_KEY, "Idempotency-Key": REPLAY_KEY},
            timeout=10.0,
        )
        if response.status_code != 201:
            raise RuntimeError(f"seeding the replay state failed: {response.status_code} {response.text}")
        log.info("seeded payout %s for the replay state", response.json()["data"]["id"])
