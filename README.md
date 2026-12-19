# Shadow Production

> *"Before a release touches a single user, it has already served a copy of yesterday's real traffic, and an automated judge has decided whether it is safe."*

**Live Console:** https://shadow-prod-coral.vercel.app

**Shadow Production** is a release-assurance platform that mirrors live production traffic to a candidate version (`v2`), computes normalized structural JSON diffs, runs statistical canary analysis, scores clusters with ML, explains regressions with **Gemini AI (`gemini-3.5-flash-lite`)**, and returns an automated `APPROVE`, `BLOCK`, or `NEEDS_REVIEW` verdict through a CI Release Gate.

## Architecture
```text
Client -> Mirror Proxy (async tee + PII redaction) -> Production v1
                |
                v (fire-and-forget, bounded queue, drop on pressure)
          Capture Queue (Upstash Redis Streams)
                |
                v
            Replayer (YAML route policies + token bucket + circuit breaker) -> Shadow v2 (+ Shadow DB)
                |
                v
           Diff Engine (normalize + structural JSON diff + classify + signature cluster)
                |
                v
          Results Store (Supabase Postgres) ---> AI Triage Agents (Gemini 3.5 Flash Lite)
                |
                v
          Verdict Engine (hard gates + stats + ML/PELT) ---> Release Gate API (GitHub Check + Audit)
                |
                v
      Next.js Release Assurance Console (Vercel) + Prometheus Config
```

## Live Verified Stack (Zero Cost)
| Layer | Service | Status |
|---|---|---|
| **Dashboard (Next.js 15.5)** | [shadow-prod-coral.vercel.app](https://shadow-prod-coral.vercel.app) | Live (`Vercel`) |
| **Release Gate API & Orchestrator** | `shadowprod-gate-api.onrender.com` | Live (`Render`) |
| **Mirror Proxy** | `shadowprod-proxy.onrender.com` | Live (`Render`) |
| **Demo App v1 (baseline) / v2 (shadow)** | `shadowprod-demo-v1` / `v2` | Live (`Render`) |
| **Results & App Database** | PostgreSQL (`Supabase`) | Connected |
| **Capture Queue** | Redis Streams (`Upstash`) | Connected |
| **LLM Triage** | `gemini-3.5-flash-lite` (`Google AI Studio`) | Connected |

## Measured Results
- **Seeded-Regression Benchmark** (`python tests/e2e/benchmark_seeded.py`):
  - **Recall:** `100.0%` (`6/6` regressions caught: `field_removed`, `rounding_bug`, `rare_500`, `enum_changed`, `n_plus_one_perf`, `type_changed`)
  - **Precision:** `100.0%` (`0/4` false positives on harmless refactors, added optional fields, UUIDs, and timestamps)
- **Live End-to-End Verification (Render + Supabase + Gemini):**
  - `v2-good` → **`APPROVE`** (`100%` match rate, `95%` confidence, GitHub Check: `success`)
  - `v2-bad-money` (`field_removed`, `rounding_bug`) → **`BLOCK`** (`75%` match rate, `97%` confidence, GitHub Check: `failure`, live Gemini identified exact `1038` vs `1040` cents rounding bug and missing `total_cents` field)
- **Automated Test Suite:** `22` unit, integration, and Hypothesis property-based tests passing across `demo-app`, `proxy`, `replayer`, `diff-engine`, `verdict`, `gate-api`, `ml`, and `agents`.

## Design Principles
- **Deterministic verdicts, AI explanations:** Only hard gates and statistical tests (Fisher's exact / two-proportion z-test, Mann-Whitney U, bootstrap p95 CIs, Benjamini-Hochberg FDR, SPRT) can `BLOCK`. ML (`RandomForestClassifier` + `ruptures` PELT) can only escalate `APPROVE` → `NEEDS_REVIEW`. Gemini explains clusters and suggests rules requiring human approval.
- **Zero production impact:** Async bounded `asyncio.Queue` with `put_nowait` drop policy, edge PII/secret redaction (JWTs, emails, cards, `Authorization`, `Cookie`), and circuit breakers.
- **Prompt-injection defense:** Untrusted shadow responses are sanitized before reaching the LLM, with per-release cost caps and signature caching.

## Quick Start (Local)
```bash
docker compose up --build
```
- **Mirror Proxy:** `http://localhost:8000`
- **Demo App v1 (prod):** `http://localhost:8001`
- **Demo App v2 (shadow):** `http://localhost:8002`
- **Benchmark:** `python tests/e2e/benchmark_seeded.py`

## Documentation
- [STRIDE Threat Model](docs/threat-model.md)
- [ADR 001: Deterministic Verdicts Over LLM Decisions](docs/adr/001-deterministic-verdict.md)
- [Helm Chart](deploy/helm/Chart.yaml) & [Terraform IaC](deploy/terraform/main.tf)
- [k6 Load Test](tests/load/proxy_load.js)
