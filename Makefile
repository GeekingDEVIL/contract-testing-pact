# One entry point for the whole contract-testing loop. `make all` runs what CI runs, minus the broker.
SHELL := /bin/bash
PY ?= provider/.venv/bin/python
PIP ?= provider/.venv/bin/pip
SANDBOX_REF ?= e29765818a258740a367feba20e1cdbd1b070f25
SANDBOX_REPO ?= https://github.com/GeekingDEVIL/fintech-payments-sandbox
VERSION ?= $(shell git rev-parse --short=12 HEAD 2>/dev/null || echo local)
BRANCH ?= $(shell git rev-parse --abbrev-ref HEAD 2>/dev/null || echo local)
export NO_PROXY := 127.0.0.1,localhost

.PHONY: all consumer consumer-install provider-install sandbox provider verify report lint test clean \
        broker-up broker-down publish can-i-deploy record-deployment

all: consumer verify report

## consumer: lint, typecheck and run the pact + WireMock tests; writes consumer/pacts/*.json
consumer-install:
	cd consumer && npm ci --no-audit --no-fund
consumer:
	cd consumer && npm run check

## provider: a venv with pact-python and the sandbox installed from its pinned checkout
provider-install: sandbox
	python3 -m venv provider/.venv
	$(PIP) install -q --upgrade pip
	$(PIP) install -q -e "provider[dev]" -e provider/.sandbox shellcheck-py
sandbox:
	@if [ ! -d provider/.sandbox/.git ]; then git clone -q $(SANDBOX_REPO) provider/.sandbox; fi
	git -C provider/.sandbox fetch -q origin $(SANDBOX_REF) && git -C provider/.sandbox checkout -q $(SANDBOX_REF)
provider: lint
	cd provider && .venv/bin/pytest -q tests/test_states.py
## verify: start the sandbox and replay the pact against it (from the broker when PACT_BROKER_BASE_URL is set)
verify:
	cd provider && .venv/bin/python -m contract_verifier.verify

## report: the static report GitHub Pages serves
report:
	$(PY) scripts/render_report.py --run-url "$(RUN_URL)"

lint:
	cd provider && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/mypy
	provider/.venv/bin/ruff check scripts tests && provider/.venv/bin/ruff format --check scripts tests
	provider/.venv/bin/shellcheck scripts/*.sh
test: provider
	provider/.venv/bin/pytest -q tests

## broker: a local Pact Broker (needs Docker) and the CLI steps CI runs against it
broker-up:
	docker compose -f broker/docker-compose.yml up -d --wait
broker-down:
	docker compose -f broker/docker-compose.yml down -v
publish:
	PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact scripts/broker.sh publish $(VERSION) $(BRANCH)
can-i-deploy:
	PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact scripts/broker.sh can-i-deploy payments-sandbox $(VERSION) production
	PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact scripts/broker.sh can-i-deploy merchant-dashboard $(VERSION) production
record-deployment:
	PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact scripts/broker.sh record-deployment payments-sandbox $(VERSION) production
	PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact scripts/broker.sh record-deployment merchant-dashboard $(VERSION) production

clean:
	rm -rf consumer/reports provider/reports site broker/output
