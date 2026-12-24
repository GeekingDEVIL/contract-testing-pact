#!/usr/bin/env bash
# Thin wrapper around the Pact CLI (run from its Docker image) so CI and a laptop use the same commands.
#
#   scripts/broker.sh publish <consumer-version> <branch>
#   scripts/broker.sh can-i-deploy <pacticipant> <version> <environment>
#   scripts/broker.sh record-deployment <pacticipant> <version> <environment>
#   scripts/broker.sh create-environment <name>
#   scripts/broker.sh describe-version <pacticipant> <version>
#
# Env: PACT_BROKER_BASE_URL (default http://localhost:9292), PACT_BROKER_USERNAME/PASSWORD or PACT_BROKER_TOKEN,
#      PACT_CLI_IMAGE (default pactfoundation/pact-cli:1.5.0.5), PACT_DIR (default consumer/pacts),
#      BROKER_OUTPUT_DIR (default broker/output) for the JSON copies the report renders.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BROKER_URL="${PACT_BROKER_BASE_URL:-http://localhost:9292}"
IMAGE="${PACT_CLI_IMAGE:-pactfoundation/pact-cli:1.5.0.5}"
PACT_DIR="${PACT_DIR:-consumer/pacts}"
OUT_DIR="${BROKER_OUTPUT_DIR:-$ROOT/broker/output}"
mkdir -p "$OUT_DIR"

# The CLI container reaches a broker on the host through the host network; a broker URL on another host works too.
# Only credentials that are actually set are passed in: an empty PACT_BROKER_TOKEN makes the client send
# "Authorization: Bearer " with nothing after it, and the broker's basic-auth layer answers every write with an
# empty 400 (reads still work when public read is on, which hides the problem until the first publish).
cli() {
  local -a auth=()
  if [ -n "${PACT_BROKER_TOKEN:-}" ]; then
    auth+=(-e "PACT_BROKER_TOKEN=$PACT_BROKER_TOKEN")
  elif [ -n "${PACT_BROKER_USERNAME:-}" ]; then
    auth+=(-e "PACT_BROKER_USERNAME=$PACT_BROKER_USERNAME" -e "PACT_BROKER_PASSWORD=${PACT_BROKER_PASSWORD:-}")
  fi
  docker run --rm --network host \
    -v "$ROOT:/work" -w /work \
    -e PACT_BROKER_BASE_URL="$BROKER_URL" \
    ${auth[@]+"${auth[@]}"} \
    "$IMAGE" "$@"
}

usage() { sed -n '2,13p' "${BASH_SOURCE[0]}"; exit 2; }

cmd="${1:-}"; shift || usage
case "$cmd" in
  publish)
    version="${1:?consumer version}"; branch="${2:?branch}"
    cli pact-broker publish "$PACT_DIR" --consumer-app-version "$version" --branch "$branch"
    ;;
  can-i-deploy)
    pacticipant="${1:?pacticipant}"; version="${2:?version}"; environment="${3:?environment}"
    # --retry-while-unknown waits for a verification that is still running; the JSON copy feeds the report.
    cli pact-broker can-i-deploy --pacticipant "$pacticipant" --version "$version" --to-environment "$environment" \
      --retry-while-unknown 12 --retry-interval 5 --output json | tee "$OUT_DIR/can-i-deploy-$pacticipant.json"
    cli pact-broker can-i-deploy --pacticipant "$pacticipant" --version "$version" --to-environment "$environment" \
      --retry-while-unknown 1 --retry-interval 1
    ;;
  record-deployment)
    pacticipant="${1:?pacticipant}"; version="${2:?version}"; environment="${3:?environment}"
    cli pact-broker record-deployment --pacticipant "$pacticipant" --version "$version" --environment "$environment"
    ;;
  create-environment)
    # Idempotent: a fresh broker already seeds "test" and "production", and creating a name twice is a 400.
    name="${1:?environment name}"
    existing="$(cli pact-broker list-environments --output json)"
    if grep -Eq "\"name\" *: *\"$name\"" <<<"$existing"; then
      echo "environment '$name' already exists"
    else
      cli pact-broker create-environment --name "$name" --display-name "$name" --production
    fi
    ;;
  describe-version)
    pacticipant="${1:?pacticipant}"; version="${2:?version}"
    cli pact-broker describe-version --pacticipant "$pacticipant" --version "$version" --output json \
      | tee "$OUT_DIR/version-$pacticipant.json"
    ;;
  *) usage ;;
esac
