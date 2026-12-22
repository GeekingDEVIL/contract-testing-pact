"""The state handlers must leave the database in exactly the shape each interaction assumes."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from contract_verifier import states as s


@pytest.fixture
def db_url(tmp_path: Path) -> str:
    from app.database import Base

    url = f"sqlite:///{tmp_path / 'states.db'}"
    Base.metadata.create_all(create_engine(url))
    return url


@pytest.fixture
def provider_states(db_url: str) -> s.ProviderStates:
    return s.ProviderStates(db_url, base_url="http://sandbox.invalid")


def _session(db_url: str) -> Session:
    return Session(create_engine(db_url))


def test_every_contract_state_has_a_handler(provider_states: s.ProviderStates) -> None:
    import json

    pact_file = Path(__file__).resolve().parents[2] / "consumer" / "pacts" / "merchant-dashboard-payments-sandbox.json"
    pact = json.loads(pact_file.read_text())
    wanted = {state["name"] for i in pact["interactions"] for state in i.get("providerStates", [])}
    assert wanted <= set(provider_states.handlers()), wanted - set(provider_states.handlers())


def test_funded_wallet_state(provider_states: s.ProviderStates, db_url: str) -> None:
    provider_states.handlers()[s.STATE_FUNDED](action="setup")
    from app import models

    with _session(db_url) as db:
        merchant = db.get(models.Merchant, s.MERCHANT_ID)
        wallet = db.get(models.Wallet, s.WALLET_ID)
    assert merchant is not None and merchant.api_key_hash == s.hash_key(s.API_KEY)
    assert wallet is not None and wallet.available_balance == Decimal("1000.00") and wallet.currency == "USDT"


def test_poor_wallet_cannot_cover_the_contract_payout(provider_states: s.ProviderStates, db_url: str) -> None:
    provider_states.handlers()[s.STATE_POOR](action="setup")
    from app import models

    with _session(db_url) as db:
        wallet = db.get(models.Wallet, s.WALLET_ID)
    assert wallet is not None
    assert wallet.available_balance < Decimal("25.00") + Decimal("0.125")


def test_processing_payout_state_is_consistent_with_the_ledger(provider_states: s.ProviderStates, db_url: str) -> None:
    provider_states.handlers()[s.STATE_PROCESSING](action="setup")
    from app import models

    with _session(db_url) as db:
        payout = db.get(models.Payout, s.PROCESSING_PAYOUT_ID)
        wallet = db.get(models.Wallet, s.WALLET_ID)
    assert payout is not None and payout.status == "processing"
    assert wallet is not None and wallet.pending_balance == payout.amount + payout.fee


def test_setup_is_idempotent_and_teardown_clears(provider_states: s.ProviderStates, db_url: str) -> None:
    handler = provider_states.handlers()[s.STATE_FUNDED]
    handler(action="setup")
    handler(action="setup")  # a second setup must not raise on the unique merchant email / ids
    from app import models

    with _session(db_url) as db:
        assert len(db.scalars(select(models.Wallet)).all()) == 1
    handler(action="teardown")
    with _session(db_url) as db:
        assert db.scalars(select(models.Wallet)).all() == []
        assert db.scalars(select(models.Merchant)).all() == []
