# Contract testing with Pact: a dashboard, a payments API, and a vendor nobody controls

> **Consumer-driven contracts on a real API: the dashboard says what it needs, the provider proves it, a broker decides whether either side may deploy.**

[![CI](https://github.com/GeekingDEVIL/contract-testing-pact/actions/workflows/ci.yml/badge.svg)](https://github.com/GeekingDEVIL/contract-testing-pact/actions/workflows/ci.yml)
[![Contract report](https://img.shields.io/badge/report-GitHub%20Pages-0f172a?logo=githubpages)](https://geekingdevil.github.io/contract-testing-pact/)
[![Pact JS 17](https://img.shields.io/badge/Pact%20JS-17-6c3fb5)](consumer/)
[![pact-python 4](https://img.shields.io/badge/pact--python-4-3776AB?logo=python&logoColor=white)](provider/)
[![WireMock 3](https://img.shields.io/badge/WireMock-3.13-ff5722)](consumer/wiremock/)
[![Pact Broker](https://img.shields.io/badge/Pact%20Broker-2.125-1F6FEB)](broker/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

<p align="center">
  <img src="docs/images/contract-report.png" alt="Contract testing report: 1 pact file, 10 interactions, 10 of 10 verified by the provider, 6 WireMock stubs, interaction table with verdicts" width="920">
</p>
<p align="center"><em>Contract report from a local run: 10/10 interactions verified by the real provider, every verdict with its latency</em></p>

Consumer-driven contract testing, end to end, on a real API: a TypeScript merchant dashboard says what it
needs from the [fintech-payments-sandbox](https://github.com/GeekingDEVIL/fintech-payments-sandbox) as a
Pact; the sandbox proves it honours that contract by replaying it against a running instance with seeded
provider states; a Pact Broker records who verified what, and `can-i-deploy` decides whether either side may
ship. The one dependency the dashboard does not own, an FX-rate vendor, is pinned with WireMock instead, and
the README says why the two tools are not interchangeable.

Every pull request runs the whole loop, including the broker. The report of the last run is on
[GitHub Pages](https://geekingdevil.github.io/contract-testing-pact/).

## At a glance

| | |
| --- | --- |
| **What** | Pact between a TypeScript merchant dashboard and the fintech-payments-sandbox, a Pact Broker with can-i-deploy in CI, WireMock for the FX vendor nobody controls |
| **Key numbers** | 10 interactions in 1 pact, 17 consumer tests, 5 provider-state tests, 6 WireMock stubs, 3 consumer assumptions caught before they shipped |
| **Stack** | Pact JS 17 · pact-python 4 · WireMock 3.13 · Pact Broker 2.125 · Docker Compose · GitHub Actions |
| **What it proves** | Provider states that set up real data, verification against the running provider at a commit SHA, deployment gated on the broker's matrix |
| **Run it** | `make consumer`, `make provider`, `make can-i-deploy` |

## Contents

- [Architecture](#architecture)
- [What the contract covers](#what-the-contract-covers)
- [What the contract caught while being written](#what-the-contract-caught-while-being-written)
- [Pact for services you own, WireMock for services you do not](#pact-for-services-you-own-wiremock-for-services-you-do-not)
- [How verification works](#how-verification-works)
- [The broker and `can-i-deploy`](#the-broker-and-can-i-deploy)
- [Running it](#running-it)
- [Evidence from a local run](#evidence-from-a-local-run)
- [Layout](#layout)
- [Design decisions](#design-decisions)
- [Runbook](#runbook)
- [Author](#author)
- [Part of the QA engineering portfolio](#part-of-the-qa-engineering-portfolio)

## Architecture

```mermaid
flowchart LR
  subgraph consumer["consumer/ (TypeScript, vitest)"]
    C[PaymentsClient] -->|pact-js V4<br/>10 interactions| M[(Pact mock server)]
    F[FxClient] -->|retry · timeout · validation| W[WireMock<br/>FX vendor stubs]
  end
  M -->|writes| P[pacts/merchant-dashboard-payments-sandbox.json]
  P -->|publish · version = git sha · branch| B[(Pact Broker<br/>+ Postgres)]
  subgraph provider["provider/ (Python, pact-python)"]
    V[Verifier] -->|replays each interaction| S[payments sandbox<br/>pinned commit · SQLite]
    H[state handlers] -->|seed through the sandbox's own models| S
  end
  B -->|pacts for main · deployed · matching branch| V
  V -->|verification results| B
  B -->|can-i-deploy provider → record → can-i-deploy consumer| D{ship?}
  V --> R[report → GitHub Pages]
```

## What the contract covers

| Interaction | Provider state | Expected |
| --- | --- | --- |
| `GET /v1/me` | a merchant exists with the contract API key | 200, merchant envelope |
| `GET /v1/me` without a key | none | 401 `unauthorized` error envelope |
| `GET /v1/wallets?limit=50&offset=0` | USDT wallet with 1000.00 available | 200, page with `meta` |
| `GET /v1/wallets/{missing}` | no such wallet | 404 `not_found` |
| `POST /v1/payouts` | USDT wallet with 1000.00 available | 201, `processing` payout with fee |
| `POST /v1/payouts`, same `Idempotency-Key` again | a payout already created with that key | **201** again, `Idempotent-Replayed: true` |
| `POST /v1/payouts` over the balance | USDT wallet with 10.00 available | 422 `insufficient_funds` with `available_balance` and `required` |
| `POST /v1/payouts` without `Idempotency-Key` | USDT wallet with 1000.00 available | 400 `idempotency_key_required` |
| `GET /v1/payouts/{id}` | a processing payout exists | 200 with `tx_hash: null`, `completed_at: null` |
| `POST /v1/payouts/{id}/cancel` | a processing payout exists | 200, status `cancelled` |

The matchers say what the dashboard relies on and no more: money is a decimal string matching
`^-?\d+(\.\d{1,8})?$`, ids match their prefix, timestamps match ISO-8601, and `message` is "any string".
The provider is free to add fields, change wording, or reorder keys without breaking the consumer.

## What the contract caught while being written

Three defects in the *consumer's assumptions* surfaced the first time the provider replayed the pact, which
is exactly the point of writing the contract from the consumer's side and verifying it against the real thing:

1. **Replay status.** The dashboard assumed an idempotent replay answers `200`. The sandbox, like Stripe,
   returns the *original* `201` and marks the replay with a header. The contract now says 201.
2. **Fixture ids.** `wal_contract_usdt` does not match the id format the dashboard itself asserted
   (`^wal_[0-9a-z]+$`). The fixtures were wrong, not the regex; the ids became `wal_c0ntract0000000000usdt`.
3. **Destination validation.** The sample crypto address was not a valid TRON address, so the provider
   answered `422 invalid_crypto_address` where the pact expected `201`. The provider's validation is right;
   the fixture now uses a syntactically valid address.

Nothing in the sandbox changed. A contract that only ever runs against a mock would have hidden all three.

## Pact for services you own, WireMock for services you do not

| | Pact | WireMock |
| --- | --- | --- |
| Who writes the expectation | the consumer, in its own tests | the consumer, as stubs |
| Who proves it | **the provider**, by replaying it against its real code | nobody; the stub is an assumption |
| Changes on the other side | caught in the provider's build before release | caught in production, or never |
| Fit | the payments API: ours, has a build, can run state handlers | the FX vendor: no build we can run, no broker, SLAs instead of contracts |
| What it is good for here | the ten interactions above, `can-i-deploy` gating | the vendor's ugly paths: 503 then recover, a 3 s answer, a garbled body, an unknown pair |

The vendor stubs live in [`consumer/wiremock/mappings`](consumer/wiremock/mappings) and are served by the
standalone WireMock jar from the `wiremock` npm package; the tests in
[`consumer/test/wiremock`](consumer/test/wiremock) prove the client retries once on a 5xx, gives up at its
timeout rather than waiting for a slow vendor, and refuses to convert a balance with a rate it cannot parse.

## How verification works

```mermaid
sequenceDiagram
  participant V as pact-python Verifier
  participant SH as state handlers (Python)
  participant DB as SQLite (sandbox's models)
  participant S as sandbox (uvicorn, pinned commit)
  V->>SH: setup "the merchant has a USDT wallet … with 10.00 available"
  SH->>DB: clear contract merchant, insert Merchant + Wallet(10.00)
  V->>S: POST /v1/payouts (X-API-Key, Idempotency-Key, body from the pact)
  S->>DB: reserve 25.125 → insufficient
  S-->>V: 422 {"error":{"code":"insufficient_funds","details":{…}}}
  V->>V: match status, headers, body against the pact's rules
  V->>SH: teardown
  SH->>DB: clear contract merchant
```

- The sandbox is started from its **pinned commit** on a free port with a **private SQLite file**, so the
  verification is hermetic and repeatable; `SANDBOX_REF` in the Makefile and the workflow is the only place
  that commit is named.
- **State handlers use the provider's own model layer** (`app.models` from the sandbox checkout). A schema
  change breaks them loudly instead of silently seeding stale shapes. The one exception is the replay state:
  an idempotency record is the outcome of a real request, so the handler makes the real request.
- Setup and teardown both start from `clear()`, so a crashed interaction cannot leak data into the next one
  and running setup twice is safe.
- Each consumer run starts from an empty `pacts/` directory: pact-js merges into an existing file, and a
  renamed interaction would otherwise leave its old twin behind for the provider to fail on.

## The broker and `can-i-deploy`

The CI `contract` job stands up a Pact Broker (`pactfoundation/pact-broker` on Postgres) as a service and
rehearses a release in the order production would use:

1. `pact-broker publish` the consumer's pact with `--consumer-app-version <git sha> --branch <branch>`.
2. The provider verifies **from the broker** with consumer-version selectors (`mainBranch`,
   `deployedOrReleased`, `matchingBranch`), pending and WIP pacts included, and **publishes results**.
3. `can-i-deploy --pacticipant payments-sandbox --to-environment production`, then `record-deployment`.
4. `can-i-deploy --pacticipant merchant-dashboard --to-environment production`, then `record-deployment`.

The broker in CI is ephemeral, so every run starts from an empty matrix; the steps and the script
([`scripts/broker.sh`](scripts/broker.sh)) are the same ones you would point at a persistent PactFlow or
self-hosted broker by setting `PACT_BROKER_BASE_URL` and a token. Pending and WIP pacts are what let a
consumer add a new expectation without turning the provider's main branch red before the provider has ever
seen it. `make broker-up` runs the same broker locally with Docker.

## Running it

```bash
# consumer: typecheck, lint, pact tests (writes consumer/pacts), WireMock tests  (Node 22 + Java)
make consumer-install && make consumer

# provider: clone the sandbox at its pinned commit, create the venv, run lint/types/state tests
make provider-install && make provider

# the real thing: start the sandbox and replay the committed pact against it
make verify

# the report GitHub Pages serves
make report && open site/index.html
```

With Docker: `make broker-up`, then `make publish`, `make verify` with `PACT_BROKER_BASE_URL=http://localhost:9292
PACT_BROKER_USERNAME=pact PACT_BROKER_PASSWORD=pact PACT_PUBLISH_VERIFICATION_RESULTS=true`, then
`make can-i-deploy`. The provider verifier also ships as an image:
`docker build -t verifier provider && docker run --rm -v $PWD/consumer/pacts:/work/consumer/pacts:ro verifier`.

## Evidence from a local run

The committed pact replayed against the sandbox at `e29765818a25`:

```text
Verifying a pact between merchant-dashboard and payments-sandbox
  a request for the current merchant .............................. OK   (17ms)
  a request for the current merchant without an API key ........... OK    (7ms)
  a repeat of a payout request with the same Idempotency-Key ...... OK  (107ms)
  a request to create a 25.00 USDT crypto payout .................. OK   (26ms)
  a request to create a payout larger than the available balance .. OK   (21ms)
  a request to create a payout without an Idempotency-Key ......... OK   (16ms)
  a request for a processing payout ............................... OK   (25ms)
  a request to cancel a processing payout ......................... OK   (27ms)
  a request for the first page of wallets ......................... OK   (21ms)
  a request for a wallet that does not exist ...................... OK   (23ms)
10/10 interactions verified · consumer: 17 tests passed · state tests: 5 passed
```

## Layout

```text
consumer/
  src/paymentsClient.ts        the dashboard's client for the sandbox (every method has an interaction)
  src/fxClient.ts              the FX vendor client (retry once on 5xx, hard timeout, validate the rate)
  src/dashboard.ts             composes both into the balance table
  test/pact/                   fixtures (the contract's vocabulary) + pact-js V4 tests
  test/wiremock/               WireMock launcher + vendor tests
  wiremock/mappings/           the vendor stubs: happy, flaky (scenario), slow, garbled, unknown
  pacts/                       the committed contract (regenerated by every run; CI fails on drift)
provider/
  contract_verifier/sandbox.py start the sandbox from its pinned checkout on a free port
  contract_verifier/states.py  one handler per provider state, through the sandbox's models
  contract_verifier/verify.py  pact files or broker → Verifier → reports/verification.json
  tests/                       state-handler tests + the contract verification test
broker/docker-compose.yml      Pact Broker + Postgres
scripts/broker.sh              publish · can-i-deploy · record-deployment (pact-cli image)
scripts/render_report.py       the Pages report
.github/workflows/ci.yml       consumer → provider-checks → contract (broker) → pages; docker build
```

## Design decisions

- **The consumer owns the contract, the provider owns the proof.** The pact is written in the consumer's
  tests from what the dashboard code actually sends and reads, and committed next to that code. The provider
  never edits it; it either passes or the two teams talk.
- **Loose matchers on purpose.** Type and regex matchers for everything the consumer reads, exact values
  only where the consumer branches on them (status codes, error `code`s, the `Idempotent-Replayed` header).
  Tight matchers turn a contract into a snapshot and make every harmless provider change a conversation.
- **The error envelope is part of the contract.** A client that handles `insufficient_funds` by showing the
  shortfall depends on `details.available_balance` and `details.required` existing. Three error interactions
  pin that, which is where most "the API changed and the UI broke" incidents actually come from.
- **Verification runs against the real provider at a pinned commit**, not a stub of it, in a hermetic
  process the test starts and stops. Bumping `SANDBOX_REF` is the only way the provider under test moves.
- **Real request for the replay state.** Faking an idempotency record would test the handler's idea of the
  record format, not the provider's. Seeding through the API tests the thing that matters.
- **Broker in CI, every run.** A broker that only exists in a diagram is a broker nobody has configured.
  Standing one up as a service costs 20 seconds and exercises publish, selectors, result publication and
  `can-i-deploy` exactly as a persistent one would.
- **Pact for owned services, WireMock for vendors.** Different problems: one needs the other side to prove
  the expectation, the other needs deterministic rehearsal of failure modes the vendor will never schedule.
- **Deterministic pact file, committed, checked in CI.** The file is the review artifact: a diff on
  `consumer/pacts` is a change to what the dashboard needs, and reviewers see it as such.

## Runbook

See [`docs/runbook.md`](docs/runbook.md): adding an interaction, handling a failing verification on either
side, the pending/WIP flow for a new consumer expectation, pointing at a persistent broker, and bumping the
sandbox commit.

## Author

**Akash Jadon** · SDET / QA Automation Engineer · Greater Noida (Delhi NCR), India

[![LinkedIn](https://img.shields.io/badge/LinkedIn-akash--jadon-0A66C2?logo=linkedin&logoColor=white)](https://www.linkedin.com/in/akash-jadon-708aa3144)
[![GitHub](https://img.shields.io/badge/GitHub-GeekingDEVIL-181717?logo=github&logoColor=white)](https://github.com/GeekingDEVIL)

Four-plus years owning end-to-end quality for fintech and crypto payment platforms (a self-hosted stablecoin payments
product, a crypto and NFT marketplace), five-plus in tech: UI, API, mobile and webhook automation with Playwright,
Selenium, Appium and Rest Assured, the CI pipelines and reports around them, and lately LLM safety evaluation. This
portfolio is how I work: every suite targets a real system, finds real defects, and ships with its pipeline and its report.

## Part of the QA engineering portfolio

Fifteen repositories, one system under test, one way of working. Each suite is built to find real defects and ships with its pipeline and its report.

| Area | Repository | What it shows |
| --- | --- | --- |
| UI & BDD | [hrm-hybrid-test-framework](https://github.com/GeekingDEVIL/hrm-hybrid-test-framework) | Selenium 4 + Rest Assured + Cucumber/TestNG hybrid suite on OrangeHRM, Allure with history in CI |
| UI & BDD | [hrm-playwright-bdd-framework](https://github.com/GeekingDEVIL/hrm-playwright-bdd-framework) | Playwright + TypeScript + Cucumber BDD suite: UI, API and hybrid flows, traces on failure |
| UI & BDD | [mobile-appium-framework](https://github.com/GeekingDEVIL/mobile-appium-framework) | One screen model, two drivers: Android emulator, iOS simulator and device farms from one suite |
| UI & BDD | [selenium-grid-k8s-pipeline](https://github.com/GeekingDEVIL/selenium-grid-k8s-pipeline) | Selenium Grid on Kubernetes, nodes from zero with KEDA, timing-balanced shards, merged Allure |
| UI & BDD | [accessibility-visual-regression](https://github.com/GeekingDEVIL/accessibility-visual-regression) | axe + keyboard + ARIA + visual baselines, every check paired with a broken twin that must fail |
| System under test | [fintech-payments-sandbox](https://github.com/GeekingDEVIL/fintech-payments-sandbox) | Payments backend built to be tested: ledger, idempotency keys, signed webhooks, fault injection |
| API & integration | [payments-api-automation](https://github.com/GeekingDEVIL/payments-api-automation) | 143 pytest tests, in-process webhook receiver, contract checks against the live OpenAPI document |
| API & integration | **contract-testing-pact** (this repo) | Consumer-driven contracts with Pact, a broker and can-i-deploy in CI, WireMock for the vendor |
| API & integration | [webhook-testing-toolkit](https://github.com/GeekingDEVIL/webhook-testing-toolkit) | TypeScript library + CLI that tests both sides of a webhook: Stripe, GitHub and Standard Webhooks signatures |
| API & integration | [api-security-testing](https://github.com/GeekingDEVIL/api-security-testing) | OWASP API Top 10 checks against a hardened target and a vulnerable twin, Schemathesis fuzzing |
| Performance & data | [k6-performance-testing](https://github.com/GeekingDEVIL/k6-performance-testing) | Seven workload models, SLOs as thresholds, baseline regression gate, Grafana dashboard |
| Performance & data | [database-testing-testcontainers](https://github.com/GeekingDEVIL/database-testing-testcontainers) | PostgreSQL ledger tests on three majors: migrations, constraints, races, query plans, reconciliation |
| AI quality | [llm-eval-harness](https://github.com/GeekingDEVIL/llm-eval-harness) | 61-case safety and accuracy eval with a regression gate, run offline in CI with fake personas |
| Process & tooling | [qa-engineering-playbook](https://github.com/GeekingDEVIL/qa-engineering-playbook) | Strategy, risk-based plan, traceability, bug reports and metrics, generated from one CSV source |
| Process & tooling | [test-automation-toolkit](https://github.com/GeekingDEVIL/test-automation-toolkit) | The same test helpers in TypeScript and Python, held equal by a golden parity file |

All repositories: <https://github.com/GeekingDEVIL?tab=repositories>
