"""Replays the consumer's pact against a real sandbox process. This is the provider-side contract test."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from contract_verifier import verify


@pytest.mark.contract
def test_sandbox_honours_the_merchant_dashboard_pact(tmp_path: Path) -> None:
    report_path = tmp_path / "verification.json"
    ok = verify.run(report_path=report_path, workdir=tmp_path)
    report = json.loads(report_path.read_text())
    assert report["interactions"], "the verifier replayed no interactions"
    assert ok, f"verification failed: {report['errors']}\n" + "\n".join(report["output"])
