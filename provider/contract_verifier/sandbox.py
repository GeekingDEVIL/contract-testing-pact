"""Start the provider under test: the payments sandbox, from its pinned checkout, on a free port."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import httpx

SANDBOX_REPO = "https://github.com/GeekingDEVIL/fintech-payments-sandbox"
SANDBOX_REF = "cb6c0af7891bccb89b54e33a5543f5ff8625565b"
PROVIDER_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CHECKOUT = PROVIDER_DIR / ".sandbox"
ADMIN_KEY = "admin-contract-key"


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@dataclass
class RunningSandbox:
    base_url: str
    database_url: str
    process: subprocess.Popen[bytes]
    log_path: Path

    def stop(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.process.kill()


def checkout_dir() -> Path:
    """Where the sandbox source lives: SANDBOX_DIR, or provider/.sandbox (cloned by `make sandbox`)."""
    path = Path(os.environ.get("SANDBOX_DIR", DEFAULT_CHECKOUT))
    if not (path / "app" / "main.py").exists():
        raise FileNotFoundError(
            f"No sandbox checkout at {path}. Run `make sandbox` (clones {SANDBOX_REPO} at {SANDBOX_REF[:12]})."
        )
    return path


def start(database_path: Path, log_dir: Path, python: str = sys.executable, timeout: float = 60.0) -> RunningSandbox:
    """Run `uvicorn app.main:app` from the checkout against a private SQLite file and wait for /health."""
    port = free_port()
    database_url = f"sqlite:///{database_path}"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "sandbox.log"
    env = {
        **os.environ,
        "SANDBOX_DATABASE_URL": database_url,
        "SANDBOX_ADMIN_API_KEY": ADMIN_KEY,
        "SANDBOX_RATE_LIMIT_PER_MINUTE": "100000",
        "NO_PROXY": "127.0.0.1,localhost",
        "no_proxy": "127.0.0.1,localhost",
    }
    with log_path.open("wb") as log:
        process = subprocess.Popen(
            [
                python,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--log-level",
                "warning",
            ],
            cwd=checkout_dir(),
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
    base_url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"sandbox exited with {process.returncode}; see {log_path}")
        try:
            if httpx.get(f"{base_url}/health", timeout=2.0).status_code == 200:
                return RunningSandbox(base_url, database_url, process, log_path)
        except httpx.HTTPError:
            pass
        time.sleep(0.2)
    process.kill()
    raise TimeoutError(f"sandbox did not answer /health within {timeout}s; see {log_path}")
