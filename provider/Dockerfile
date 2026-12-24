# Verifies the payments sandbox (cloned at its pinned commit) against the pacts mounted or copied into /work/pacts.
FROM python:3.12-slim
ARG SANDBOX_REPO=https://github.com/GeekingDEVIL/fintech-payments-sandbox
ARG SANDBOX_REF=cb6c0af7891bccb89b54e33a5543f5ff8625565b
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
WORKDIR /work/provider
RUN git clone -q "$SANDBOX_REPO" .sandbox && git -C .sandbox checkout -q "$SANDBOX_REF" \
 && pip install --no-cache-dir -e ./.sandbox
COPY pyproject.toml ./
COPY contract_verifier ./contract_verifier
RUN pip install --no-cache-dir -e .
ENV NO_PROXY=127.0.0.1,localhost
# Pact files: `docker run -v $PWD/consumer/pacts:/work/consumer/pacts`, or set PACT_BROKER_BASE_URL to verify from a broker.
CMD ["python", "-m", "contract_verifier.verify", "--report", "/work/provider/reports/verification.json"]
