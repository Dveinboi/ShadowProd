# Shadow Production

> *"Before a release touches a single user, it has already served a copy of yesterday's real traffic, and an automated judge has decided whether it is safe."*

**Shadow Production** is a release-assurance platform that mirrors live production traffic to a candidate version (`v2`), diffs responses, runs statistical canary analysis, and returns an automated `APPROVE`, `BLOCK`, or `NEEDS_REVIEW` verdict through a CI Release Gate.

## Architecture
`Client -> Mirror Proxy (async tee + PII redaction) -> Redis Streams -> Replayer (YAML policies + circuit breaker) -> Diff Engine (normalize + structural diff + cluster) -> Verdict Engine (stats + hard gates) -> Release Gate API & Dashboard`

## Measured Benchmark Results
Run `python tests/e2e/benchmark_seeded.py`:
- **Seeded-Regression Recall:** `100.0%` (6/6 seeded regressions caught: `field_removed`, `rounding_bug`, `rare_500`, `enum_changed`, `n_plus_one_perf`, `type_changed`)
- **Precision:** `100.0%` (0 false positives across harmless refactors, added optional fields, UUIDs, and timestamps)
- **Unit & Property-Based Tests:** `19/19` passing across `demo-app`, `proxy`, `replayer`, `diff-engine`, `verdict`, `gate-api`, `ml`, and `agents`

## Quick Start (Local)
```bash
docker compose up --build
```
- **Mirror Proxy:** `http://localhost:8000`
- **Demo App v1 (prod):** `http://localhost:8001`
- **Demo App v2 (shadow):** `http://localhost:8002`
