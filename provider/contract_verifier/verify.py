"""
Verify the payments sandbox against its consumers' pacts.

Sources, in order of preference:
  * PACT_BROKER_BASE_URL set  -> fetch pacts from the broker with consumer-version selectors and, when
    PACT_PUBLISH_VERIFICATION_RESULTS=true, publish the results back (that is what can-i-deploy reads).
  * otherwise                 -> the pact files in ../consumer/pacts (local runs and pull requests).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from pact import Verifier

from contract_verifier import sandbox
from contract_verifier.states import ProviderStates

PROVIDER_NAME = "payments-sandbox"
REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_PACT_DIR = REPO_ROOT / "consumer" / "pacts"
DEFAULT_REPORT = Path(__file__).resolve().parent.parent / "reports" / "verification.json"


def build_verifier(base_url: str, states: ProviderStates, pact_dir: Path | None) -> Verifier:
    host = urlparse(base_url).hostname or "127.0.0.1"
    verifier = Verifier(PROVIDER_NAME, host=host).add_transport(url=base_url)
    verifier.state_handler(states.handlers(), teardown=True)
    verifier.set_request_timeout(10_000)

    broker_url = os.environ.get("PACT_BROKER_BASE_URL")
    if broker_url:
        token = os.environ.get("PACT_BROKER_TOKEN")
        if token:
            selector = verifier.broker_source(broker_url, token=token, selector=True)
        else:
            selector = verifier.broker_source(
                broker_url,
                username=os.environ.get("PACT_BROKER_USERNAME"),
                password=os.environ.get("PACT_BROKER_PASSWORD"),
                selector=True,
            )
        # Verify what matters for a release: each consumer's main line, whatever is deployed, and this branch.
        branch = os.environ.get("PROVIDER_BRANCH") or os.environ.get("GITHUB_REF_NAME") or "local"
        (
            selector.consumer_version(main_branch=True)
            .consumer_version(deployed_or_released=True)
            .consumer_version(matching_branch=True)
            .provider_branch(branch)
            .include_pending()
            .include_wip_since("2026-01-01")
            .build()
        )
        if os.environ.get("PACT_PUBLISH_VERIFICATION_RESULTS", "").lower() == "true":
            verifier.set_publish_options(
                version=os.environ.get("PROVIDER_VERSION") or os.environ.get("GITHUB_SHA") or "local",
                branch=branch,
            )
    else:
        pact_dir = pact_dir or DEFAULT_PACT_DIR
        files = sorted(pact_dir.glob("*.json"))
        if not files:
            raise FileNotFoundError(f"no pact files in {pact_dir}; run the consumer tests first")
        for file in files:
            verifier.add_source(file)
    return verifier


def write_report(verifier: Verifier, path: Path, base_url: str, source: str) -> dict[str, Any]:
    results = verifier.results
    report = {
        "provider": PROVIDER_NAME,
        "provider_url": base_url,
        "provider_ref": sandbox.SANDBOX_REF,
        "source": source,
        "verified_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "success": bool(results.get("result")),
        "interactions": results.get("interactionResults", []),
        "errors": results.get("errors", []),
        "pending_errors": results.get("pendingErrors", []),
        "output": verifier.output(strip_ansi=True).splitlines(),
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, indent=2, default=str) + "\n")
    return report


def run(pact_dir: Path | None = None, report_path: Path = DEFAULT_REPORT, workdir: Path | None = None) -> bool:
    workdir = workdir or Path(tempfile.mkdtemp(prefix="contract-sandbox-"))
    running = sandbox.start(workdir / "contract.db", workdir)
    try:
        states = ProviderStates(running.database_url, running.base_url)
        verifier = build_verifier(running.base_url, states, pact_dir)
        source = os.environ.get("PACT_BROKER_BASE_URL") or str(pact_dir or DEFAULT_PACT_DIR)
        try:
            verifier.verify()
            ok = True
        except Exception as exc:  # pact-python raises on a failed verification
            print(f"verification failed: {exc}", file=sys.stderr)
            ok = False
        report = write_report(verifier, report_path, running.base_url, source)
        print(verifier.output(strip_ansi=True))
        print(f"report: {report_path} (success={report['success']})")
        return ok and bool(report["success"])
    finally:
        running.stop()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify the payments sandbox against its pacts.")
    parser.add_argument("--pact-dir", type=Path, default=None, help="pact files to verify (ignored with a broker)")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="where to write verification.json")
    args = parser.parse_args(argv)
    return 0 if run(args.pact_dir, args.report) else 1


if __name__ == "__main__":
    sys.exit(main())
