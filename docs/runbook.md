# Runbook

## Adding an interaction

1. Add or change the client method in `consumer/src/paymentsClient.ts`.
2. In `consumer/test/pact/paymentsSandbox.pact.test.ts`, add an interaction: a `given(...)` from
   `fixtures.ts` (add a new state there if needed), the request as the client sends it, the response with
   matchers for what the client reads. Call the real client inside `executeTest`.
3. `make consumer` regenerates `consumer/pacts/*.json`. Commit the pact with the code; CI fails if they drift.
4. If you added a state, implement it in `provider/contract_verifier/states.py` and add a case to
   `provider/tests/test_states.py`. The test `test_every_contract_state_has_a_handler` fails until you do.
5. `make verify` replays the pact against the sandbox.

## The provider verification fails

Read the verifier output (also in `provider/reports/verification.json` and the step summary in CI). Then:

| Symptom | Meaning | Who fixes it |
| --- | --- | --- |
| `One or more of the setup state change handlers has failed` | the state could not be seeded (schema changed, request in the handler rejected) | provider repo: fix `states.py` |
| body mismatch on a field the consumer reads | the provider changed shape or the consumer assumed wrong (see README, "what the contract caught") | talk first; whoever was wrong |
| status mismatch | same | same |
| missing header | the provider dropped something the consumer branches on | provider, or renegotiate |

Do not loosen a matcher to make a verification pass unless the consumer genuinely stopped relying on the
value. The pact file diff in the pull request is the record of that decision.

## A new consumer expectation the provider does not meet yet

With the broker, publish the consumer's pact from a feature branch. The provider verifies it as
**pending** (selected by `matchingBranch` or as WIP): a failure is reported but does not fail the provider's
build. The provider implements the change, the verification goes green, and only then does the consumer's
`can-i-deploy` to an environment pass. Without a broker (pull requests verifying from files), a new
expectation fails the provider test until it is implemented, which is the correct answer for a repository
that holds both sides.

## Pointing at a persistent broker

Set `PACT_BROKER_BASE_URL` and either `PACT_BROKER_TOKEN` (PactFlow) or `PACT_BROKER_USERNAME` /
`PACT_BROKER_PASSWORD`. `scripts/broker.sh` and `make verify` read the same variables; the CI env block is
the only place to change for the workflow. Then drop the `record-deployment` steps from pull requests and
keep them for the real deploy job: a persistent broker should only learn about deployments that happened.

## Bumping the sandbox commit

Change `SANDBOX_REF` in `Makefile`, `.github/workflows/ci.yml`, `provider/Dockerfile` and
`provider/contract_verifier/sandbox.py`, then `make sandbox verify`. If the verification fails, the sandbox
made a change the dashboard depends on: that is the finding, not a flaky test.

## Local troubleshooting

* `No sandbox checkout`: run `make sandbox` (needs network to GitHub).
* WireMock tests fail with `exited early`: Java is missing or the port was taken; the error prints
  WireMock's own output.
* Behind an HTTP proxy, make sure `NO_PROXY` includes `127.0.0.1,localhost` (the Makefile exports it).
