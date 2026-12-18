# Threat Model (STRIDE) — Shadow Production

| Threat | Vector | Mitigation |
|---|---|---|
| **Spoofing** | Fake `X-Shadow-Request` headers from external clients | Strip/overwrite `X-Shadow-*` headers at the edge Mirror Proxy |
| **Tampering** | Shadow v2 modifying production database | Network isolation: `shadow-db` is separate from `prod-db`; `replay_isolated` & `skip` policies |
| **Repudiation** | Unaudited manual overrides of `BLOCK` verdicts | `overrides` table logs `actor`, `decision`, `reason`, `created_at` |
| **Information Disclosure** | PII/secrets (JWTs, emails, cards) in mirrored payloads | Edge redaction in `services/proxy/app/redaction.py` before queueing |
| **Denial of Service** | Slow Redis/shadow hurting production latency | Bounded `asyncio.Queue` with `put_nowait` drop policy + Circuit Breaker |
| **Elevation of Privilege** | Prompt injection in shadow responses to AI triage | `sanitize_untrusted()` filtering + LLM never makes the final `BLOCK`/`APPROVE` decision |
