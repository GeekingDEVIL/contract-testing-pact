from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import render_report as rr  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def test_renders_every_interaction_with_its_verdict(tmp_path: Path) -> None:
    pact_dir = ROOT / "consumer" / "pacts"
    verification = tmp_path / "verification.json"
    interactions = [
        {"description": i["description"], "result": "OK", "duration": "10ms"}
        for i in json.loads(next(pact_dir.glob("*.json")).read_text())["interactions"]
    ]
    verification.write_text(json.dumps({"success": True, "provider_ref": "cb6c0af7891b", "interactions": interactions, "output": ["ok"]}))
    out = rr.render(pact_dir, verification, ROOT / "consumer" / "wiremock" / "mappings", tmp_path, {"generated": "x", "run": ""})
    assert out.count("passed</span>") == len(interactions)
    assert "Idempotency-Key" in out
    assert "scenario btc-vendor-blip" in out
    assert "No broker output" in out


def test_render_without_verification_or_broker_is_still_valid(tmp_path: Path) -> None:
    out = rr.render(
        ROOT / "consumer" / "pacts",
        tmp_path / "missing.json",
        ROOT / "consumer" / "wiremock" / "mappings",
        tmp_path,
        {"generated": "x", "run": ""},
    )
    assert "not run" in out and "not verified" in out


def test_can_i_deploy_table(tmp_path: Path) -> None:
    (tmp_path / "can-i-deploy-payments-sandbox.json").write_text(
        json.dumps({"summary": {"deployable": True, "reason": "All required verification results are published and successful"}})
    )
    (tmp_path / "can-i-deploy-merchant-dashboard.json").write_text(
        json.dumps({"summary": {"deployable": False}, "notices": [{"text": "no verified version"}]})
    )
    rows = rr.deploy_rows(tmp_path)
    assert "merchant-dashboard" in rows and "payments-sandbox" in rows
    assert rows.count("<span class=ok>yes</span>") == 1 and rows.count("<span class=bad>no</span>") == 1
