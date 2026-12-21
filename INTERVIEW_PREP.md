# Shadow Production — Complete Interview Prep Guide

> **Use this file to prepare for tomorrow's interview.** Every detail, class name, threshold, endpoint, number, and debugging story below matches the actual code deployed in this repository — nothing invented.

---

## 1. The Pitch

### 10-second pitch
> *"Before a release touches a single user, it has already served a copy of real traffic, and an automated judge has decided whether it is safe."*

### 30-second pitch
> *"I built **Shadow Production**, a release-assurance platform that compares a new candidate version (`v2`) against the current baseline (`v1`) before real users see it. It mirrors requests asynchronously with edge PII redaction and bounded-queue backpressure, replays them safely under per-route policies, computes normalized structural JSON diffs grouped by signature, runs statistical canary analysis (Mann-Whitney U, bootstrap CIs, Fisher's exact/z-test, Benjamini-Hochberg FDR, SPRT) plus an ML classifier and PELT change-point detection, and returns an automated **Approve / Block / Needs review** verdict — while Gemini explains findings in plain English and suggests rules for human approval."*

### Why it fits enterprise & migration roles (e.g., Capgemini)
The hardest question in any legacy-to-new migration is: **"Does the new system behave identically to the old one?"** Shadow Production answers that with measurable evidence instead of guesswork — zero user risk.

---

## 2. The End Product (What Is Actually Live Right Now)

**Live Dashboard:** https://shadow-prod-coral.vercel.app

| Component | Live Host | Role |
|---|---|---|
| **Web Dashboard** (Next.js 15.5 + React 19 + TypeScript) | Vercel (`shadow-prod-coral.vercel.app`) | Restrained light-mode instrument panel (Linear/Vercel/Stripe aesthetic) |
| **Release Gate API & Orchestrator** (`services/gate-api`) | Render (`shadowprod-gate-api.onrender.com`) | Central control plane, Supabase persistence, live comparison runner, Gemini triage |
| **Mirror Proxy** (`services/proxy`) | Render (`shadowprod-proxy.onrender.com`) | Reverse proxy to `v1`, PII redaction, sampling, async publish to Upstash Redis |
| **Demo App `v1` & `v2`** (`demo-app`) | Render (`shadowprod-demo-v1` / `v2`) | Sample e-commerce API (`v1` clean baseline, `v2` candidate with toggleable bugs) |
| **Replayer** (`services/replayer`) | Render (`shadowprod-replayer.onrender.com`) | Redis Streams consumer with YAML policies, rate limiter, circuit breaker |
| **Database** (PostgreSQL) | Supabase | Stores `releases`, `comparisons`, `diffs`, `verdicts`, `overrides`, `rules` |
| **Capture Queue** (Redis Streams) | Upstash (`rediss://...` TLS) | Holds `shadow:capture` and `shadow:diff` streams |
| **Summary Helper** (LLM) | Google Gemini (`gemini-3.5-flash-lite`) | Plain-English triage explanations, rule suggestions, Markdown reports |
| **CI Pipeline** | GitHub Actions | Runs `ruff`, per-service `mypy`, and per-service `pytest` on every push to `main` |

### What any visitor can do in the live dashboard
1. **Release overview:** Verdict hero card (`Approve` / `Block` / `Needs review`), confidence, samples, match rate, 3-item evidence strip, 4 flat metric tiles with sparklines (Requests mirrored, Match rate, Error rate delta, p95 latency delta), Top diff clusters table, Latency line chart (`p50`/`p95`/`p99`), and release timeline (`Mirrored → Replayed → Compared → Verdict`).
2. **Run release modal** (2 modes):
   - **Demo store mode:** Enter any version tag and toggle any combination of 9 candidate regressions against live `v1` vs `v2`.
   - **Custom URLs mode:** Paste **any two publicly reachable `http://` or `https://` JSON API URLs** (hosted anywhere — AWS, Vercel, Railway, etc.), comma-separated `GET` paths, and sample count (`1–10`), protected by an SSRF guard.
3. **Diff explorer (master-detail):** Search, severity filter (`All / Critical / High / Medium / Low`), route filter, keyboard navigation (`↑ / ↓ / Enter`), and 4 detail tabs: `Diff` (side-by-side JSON with line numbers & semantic tinting), `Samples`, `Summary` (`Summary`, `Likely cause`, `Suggested rule` with Approve/Dismiss), and `Rule`.
4. **Latency and performance:** Per-route `p50`/`p95`/`p99` line chart with crosshair tooltip, deploy marker, change-point annotation, and route breakdown table.
5. **Rule manager:** Pending suggested rules (Approve / Dismiss), active rules table, right-side edit/create drawer (`--shadow-3`), delete rule.
6. **Verdict history:** Filterable release history table (`All / Approve / Block / Needs review`) with mono SHA, decision pill, confidence, samples, match rate, and relative timestamp.
7. **Release report:** Print-friendly 720px editorial layout with evidence table, summary section, Print, and Markdown `.md` export.
8. **Settings:** Audited manual verdict override form (`actor`, `decision`, `reason`) and keyboard shortcut guide (`Ctrl/Cmd+K` command palette, `↑/↓/Enter`, `Esc`).

---

## 3. System Architecture & End-to-End Flow

```text
Client ──► Mirror Proxy (data plane) ──► Production v1 (baseline)
              │   ◄───────────────────── response returned immediately
              │
              ▼ async, fire-and-forget (bounded asyncio.Queue, sampled, PII-redacted)
        Capture Queue (Upstash Redis Streams: shadow:capture)
              │
              ▼
          Replayer (YAML policy, semaphore, token bucket, circuit breaker)
              │  ──► Shadow v2 (X-Shadow-Request: true) ──► Shadow DB
              ▼
         Diff Engine (normalize → compare → classify → SHA-256 cluster)
              │
              ▼
        Results Store (Supabase Postgres) ──► AI Triage Agent (Gemini 3.5 Flash Lite)
              │
              ▼
        Verdict Engine (hard gates + stats + ML/PELT) ──► Release Gate API (GitHub Check)
              │
              ▼
        Next.js Console (Vercel) + Prometheus Config
```

**Golden Rule:** The mirroring path must **never** slow down or break production. Everything after enqueueing is asynchronous and failure-tolerant.

*(Honest architectural detail for interviews: the dashboard's interactive **`Run release`** button currently calls `gate-api`'s `POST /demo/run`, which runs paired requests directly against `v1` and `v2` (or custom URLs) so interactive latency measurements stay clean and don't wait on a free-tier worker waking up. Meanwhile, `proxy → Upstash Redis` is live and verified with `0` publish errors, and `replayer` is implemented with its own consumer group and HTTP `/health` server.)*

---

## 4. What We Compared Against

### 4.1 Release Strategies Compared
| Strategy | What happens | Real users affected? | What it catches |
|---|---|---|---|
| **Blue-green** | Switch all traffic from old to new at once | Yes | Nothing before switch; fast rollback after |
| **Canary** | Send 1–5% of real traffic to new version | Yes (small %) | Errors & latency regressions on a small slice |
| **A/B test** | Split users to compare business metrics | Yes | Product / conversion differences |
| **Feature flags** | Toggle code paths per user/segment | Yes | Gradual exposure, instant kill switch |
| **Shadow (mirroring)** | Copy traffic to new version, discard responses | **No** | Behavioral diffs, correctness, performance — zero user risk |

### 4.2 How Shadow Production Differs from Prior Art
| Tool / Approach | What it does | How ours differs |
|---|---|---|
| **Twitter Diffy** (closest prior art) | Compares candidate responses against primary/secondary baseline to filter noise | We add **statistical verdicts with confidence + SPRT sequential stopping**, **declarative route-level replay policies** (`replay` / `replay_isolated` / `skip`), **ML diff scoring + PELT change-point detection**, **LLM triage with human approval**, and a **CI Release Gate with audit trail**. |
| **GitHub Scientist** | Code-level library for running experiment vs control inside an app | Ours is **language-agnostic / HTTP-level** (proxy + queue + replayer), so you don't rewrite app internals to compare two services. |
| **Envoy / Istio mirroring** | Infrastructure-level traffic duplication (`request_mirror_policies`) | They mirror requests but **do not capture the baseline response** for comparison, diffing, or verdicting — which is why we built a capture + comparison + verdict layer. |
| **Netflix Kayenta** | Statistical canary analysis on metrics (error/latency) | Inspired our statistical layer (Mann-Whitney U, bootstrap CIs), and we combine it with **payload-level structural JSON diffing** and clustering. |

---

## 5. Minute-by-Minute Implementation Details (Every Service)

### 5.1 Demo Target App (`demo-app/`)
- **Stack:** FastAPI, SQLAlchemy 2.0, `psycopg` v3, Pydantic Settings (12-factor config via env vars).
- **Models (`demo-app/app/models.py`):** `Product`, `Order`, `OrderItem` (auto-seeded with 5 products on startup).
- **Endpoints:**
  - `GET /health` (returns `{status, version}`)
  - `GET /api/products` (`limit`, `offset`, `category`)
  - `GET /api/products/search` (`q`)
  - `GET /api/products/{product_id}`
  - `POST /api/orders` (calculates 8% tax; sets `outbound_dispatched = False` when `X-Shadow-Request: true`!)
  - `GET /api/orders/{order_id}` (UTC `Z` timestamp formatting)
  - `POST /api/payments` (exists specifically to verify the `skip` replay policy)
- **Seeded Regressions (`v2` only — never affects `v1`):**
  1. `field_removed` — omits `total_cents` from order responses
  2. `rounding_bug` — truncates tax (`int(subtotal * 0.08) - 1`) instead of `round(...)`
  3. `pagination_off_by_one` — shifts `offset` by `+1` when `offset > 0`
  4. `n_plus_one_latency` — sleeps `0.03s * len(products)` to mimic N+1 queries
  5. `rare_500` — HTTP `500` on `q=crash` or `quantity=99`
  6. `enum_changed` — `CONFIRMED` → `confirmed_v2`
  7. `timezone_bug` — adds `+05:30` and strips timezone info (`Z`)
  8. `case_sensitive_search` — removes `.lower()` matching
  9. `array_order_change` — reverses items array
  10. `added_field` — adds optional `promo_badge` / `loyalty_points`
- **Live demo flexibility:** Supports `X-Shadow-Seeded-Bugs` header *only* when `APP_VERSION == "v2"` and `X-Shadow-Request: true`.

### 5.2 Mirror Proxy (`services/proxy/`)
- **Connection pooling:** Shared `httpx.AsyncClient` (`max_connections=200`, `max_keepalive_connections=50`, timeout `10s`).
- **URL normalization:** `_normalize_base_url()` prepends `http://` when omitted (fixed Render's `hostport` bug!).
- **Hop-by-hop header filtering:** Strips `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `te`, `trailers`, `transfer-encoding`, `upgrade`, `host`, `content-length`.
- **Context propagation:** Generates/preserves `x-request-id` (UUID4) and forwards W3C `traceparent`.
- **Sampling (`redaction.py`):** Configurable `SAMPLE_RATE` plus per-request override header `x-shadow-sample: always | never`.
- **Edge PII & secret redaction (before enqueueing):**
  - Headers redacted to `[REDACTED]`: `authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `proxy-authorization`.
  - Body regexes:
    - JWT (`eyJ...`) → `[REDACTED_JWT]`
    - Email → `[REDACTED_EMAIL]`
    - Card numbers (13–19 digits with optional spaces/dashes) → `[REDACTED_CARD]`
  - Binary bodies replaced with `<binary:N bytes>`; bodies capped at `1 MiB` (`max_body_bytes`).
- **Backpressure & failure isolation:** Bounded `asyncio.Queue(maxsize=1000)` using `put_nowait()`. When full, increments `dropped_requests` and drops the mirrored copy — never blocks production. Background worker catches all exceptions and increments `publish_errors`.
- **Queue adapter (`queue.py`):** `QueuePublisher` protocol (Strategy/Factory pattern) with `RedisStreamPublisher` (`XADD shadow:capture`, `MAXLEN ~ 100,000`) and `InMemoryQueuePublisher` for unit tests. Versioned `CaptureRecord` schema (`schema_version="1.0"`).
- **Observability endpoints:** `/proxy-health` and `/proxy-stats` (`total_requests`, `mirrored_requests`, `dropped_requests`, `publish_errors`, `buffer_size`).

### 5.3 Replayer (`services/replayer/`)
- **Declarative route policy (`policies.yaml`):**
  - `GET /api/products*` → `replay`
  - `GET /api/orders/*` → `replay`
  - `POST /api/orders` → `replay_isolated` (adds `X-Shadow-Isolated: true`)
  - `POST /api/payments*` → `skip`
  - `default_policy: skip` (safe fail-closed default!)
- **Headers injected:** `X-Shadow-Request: true`, `X-Request-Id`, `traceparent`, and `X-Shadow-Isolated: true` on isolated writes.
- **Resilience (`resilience.py`):**
  - Concurrency control: `asyncio.Semaphore(20)`
  - Rate limiter: async `TokenBucket` (`100 req/s` default)
  - Retries: `max_retries=2` on transient `502 / 503 / 504` and `httpx.HTTPError` with **exponential backoff + jitter** (`0.05 * 2^attempt + uniform(0, 0.02)`)
  - `CircuitBreaker`: opens after `5` consecutive failures, stays open for `15s` (returns `error="circuit_breaker_open"`), then resets to half-open probe
- **Render compatibility:** Runs a lightweight FastAPI server on `$PORT` exposing `/health` and `/stats` alongside the `asyncio` Redis Streams `XREADGROUP` + `XACK` consumer loop.

### 5.4 Diff Engine (`services/diff-engine/`)
- **Pipeline:** `raw pair → parse → normalize → compare → classify → cluster`
- **Normalizer (`normalizer.py`):**
  - `ignore_paths` (replaced with `<IGNORED>` or omitted on dict keys)
  - Regex pattern masking (idempotent!): JWT → `<JWT>`, UUID → `<UUID>`, ISO-8601 timestamp → `<TIMESTAMP>`
  - `unordered_array_paths` sorted canonically
- **Comparator (`comparator.py`):**
  - Layer 1: Status code (`STATUS_CHANGED` → `$._status`)
  - Layer 2: Allowlisted headers only (`content-type`, `cache-control`, `access-control-allow-origin`)
  - Layer 3: Recursive JSON tree diff with JSONPath addresses (`$.items[2].price_cents`), reporting `added`, `removed`, `changed`, `type_changed`
  - **Money safety:** `_is_money_path()` disables `float_epsilon` for any path containing `cents`, `price`, `amount`, or `tax` — money is ALWAYS exact!
- **Classifier & Clustering (`classifier.py`):**
  - Classes & default severities:
    - `STATUS_REGRESSION` → `Critical` (rank 4, class rank 5)
    - `SCHEMA_BREAKING` (`removed`, `type_changed`) → `High` (rank 3, class rank 4)
    - `VALUE_CHANGE` (money → `High`, other → `Medium`)
    - `ADDITIVE_CHANGE` (`added`) → `Low`
    - `ORDERING_ONLY` → `Low`
    - `NOISE` → `Ignored`
  - Tie-breaker uses `(_SEVERITY_RANK, _CLASS_RANK)` so `SCHEMA_BREAKING` outranks `VALUE_CHANGE` at `High`.
  - **Signature clustering:** `normalize_json_path()` converts `[0]`, `[2]` → `[*]`, then `compute_signature()` takes the first 16 hex chars of `SHA-256(f"{route}|{norm_path}|{kind}|{prod_shape}->{shadow_shape}")`.

### 5.5 Results Store & Verdict Engine (`services/verdict/`)
- **PostgreSQL Schema (`models.py`):**
  - `releases(id, git_sha, version, started_at, status)`
  - `comparisons(id, release_id, request_id, route, method, prod_status, shadow_status, prod_latency_ms, shadow_latency_ms, identical, diff_class, severity, created_at)` with composite indexes on **`(release_id, route)`** and **`(release_id, diff_class)`**
  - `diffs(id, comparison_id, json_path, kind, signature[indexed], prod_value JSON, shadow_value JSON)`
  - `verdicts(id, release_id, decision, confidence, evidence JSON, created_at)`
  - `overrides(id, release_id, actor, decision, reason, created_at)` (audit trail!)
  - `rules(id, route_pattern, json_path, rule_type, reason, created_by, approved, created_at)`
- **Statistical Primitives (`stats.py`):**
  - **Error rates:** `compare_error_rates()` — uses **Fisher's exact test** when any cell count `< 5`, else one-sided **two-proportion z-test**.
  - **Latency:** `mann_whitney_latency()` — non-parametric one-sided **Mann-Whitney U** (because latency is skewed, NOT normally distributed!).
  - **Effect size + CI:** `bootstrap_percentile_diff_ci()` — `500` bootstrap resamples (`seed=42`) computing `(pct_change, ci_low_pct, ci_high_pct)` for `p95`/`p99`.
  - **Multiple comparisons:** `benjamini_hochberg()` — controls **False Discovery Rate (FDR)** across routes at `alpha=0.05`.
  - **Sequential testing:** `sprt_error_check()` — **Sequential Probability Ratio Test** (`p0=0.01`, `p1=0.05`, `alpha=0.05`, `beta=0.10`) returning `REJECT_H0`, `ACCEPT_H0`, or `CONTINUE`.
- **Decision Pipeline (`engine.py`):**
  1. **Hard gates (deterministic):** any `critical_diffs > 0` or `schema_breaking_diffs > 0` → `BLOCK` (confidence `0.97`).
  2. **Statistical checks:** BH-corrected error rate delta `> 2%` (`0.02`) OR BH-corrected latency with bootstrap `p95 >= +10%` → `BLOCK`.
  3. **Coverage check:** `samples < min_samples_per_route` (`20` default, `min(samples, 5)` in live demo) → `NEEDS_REVIEW` (confidence `0.60`).
  4. Otherwise → `APPROVE` (confidence `0.95`).

### 5.6 ML Intelligence Layer (`services/ml/`)
- **Interface:** Every model sits behind `score(cluster) -> (label, probability)` (`REGRESSION`, `HARMLESS`, `NOISE`).
- **Model:** `RandomForestClassifier(class_weight="balanced", random_state=42)`.
- **10 Engineered Features (`features.py`):** `path_depth`, `is_money_field`, `has_volatile_pattern`, `is_status_changed`, `is_removed`, `is_added`, `is_type_changed`, `cluster_size`, `share_affected`, `relative_numeric_delta`.
- **Leakage prevention:** `evaluate_release_split()` splits strictly by **`release_id`**, NEVER by random request (requests in the same release are near-duplicates and leak labels!).
- **Change-point detection (`changepoint.py`):** `ruptures.Pelt(model="rbf").predict(pen=3.0)` on the latency delta series (`shadow - prod`), returning breakpoints and whether a shift aligns with deploy within `±2` units.
- **Integration & authority rule:** ML outputs are tagged `source: "ml"`; ML can only escalate `APPROVE → NEEDS_REVIEW`. **Only deterministic hard gates and statistical tests can `BLOCK`.**

### 5.7 AI / Agentic Layer (`agents/triage.py`)
- **Live backend:** `GeminiLLMBackend` calling `gemini-3.5-flash-lite` with `responseMimeType: "application/json"`, stripping accidental markdown fences, `timeout=25s`.
- **Offline fallback:** `DeterministicFallbackBackend` used when `GEMINI_API_KEY` is absent (so tests/CI run at `$0` with zero secrets).
- **Guardrails:**
  - **Prompt-injection defense:** `sanitize_untrusted()` strips patterns like `ignore previous instructions`, `system prompt`, `you are now`, `<|im_start|>`, and caps input at `500` chars.
  - **Cost control:** Per-release `budget_cap_usd = 0.50`; raises `RuntimeError` if exceeded.
  - **Caching:** In-memory cache keyed by `signature` so identical clusters are never re-analyzed.
  - **Human-in-the-loop:** `suggest_rule()` only proposes ignore rules for `NOISE` / `ORDERING_ONLY` / `ADDITIVE_CHANGE`, always with `requires_human_approval=True`.
- **Precision fix:** Passes explicit `kind` (`removed` / `added` / `changed` / `type_changed` / `status_changed`) and `<KEY_ABSENT>` markers so Gemini reports omitted keys as **removed** (not "returned null").

### 5.8 Release Gate API (`services/gate-api/`)
- **Key endpoints:**
  - `GET /health` (DB, Gemini status, upstream URLs)
  - `GET /releases` & `POST /releases` (`409` on duplicate version)
  - `GET /releases/{id}/verdict` (includes `github_check_conclusion`: `APPROVE→success`, `BLOCK→failure`, `NEEDS_REVIEW→action_required`)
  - `GET /releases/{id}/diffs` (clustered diffs + ML label & probability)
  - `GET /releases/{id}/comparisons` (latest 50 per-request comparisons)
  - `POST /releases/{id}/triage` (runs Gemini on top 5 clusters, saves suggested rules with `approved=False`, returns Markdown PR report)
  - `POST /releases/{id}/override` (audited manual override)
  - `GET /rules`, `POST /rules`, `POST /rules/{id}/approve`, `DELETE /rules/{id}`
  - `GET /ml/summary` (feature importances, release-split accuracy, authority rule, honest limit)
  - `POST /demo/run` (supports both Demo store and Custom URLs modes!)
- **Dynamic bridge (`pipeline.py`):** Loads `diff-engine`, `verdict`, and `ml` modules in dependency order while temporarily swapping `sys.modules["app"]` to prevent microservice `app/` package collisions.
- **SSRF guard (`_validate_external_url`):**
  - Allows only `http` / `https` schemes.
  - Blocks `localhost`, `.local`, `metadata`, `metadata.google.internal`.
  - Resolves DNS via `socket.getaddrinfo` and blocks any `is_private`, `is_loopback`, `is_link_local`, `is_multicast`, `is_reserved`, or `is_unspecified` IP (`127.0.0.1`, `10.x`, `169.254.169.254`, `192.168.x`, etc.).
  - Enforces read-only `GET`, `follow_redirects=False`, max `5` paths, max `10` samples/path, `10s` timeout, `256 KiB` body cap.

### 5.9 Frontend Console (`dashboard/`)
- **Design system (`globals.css`):** Centralized CSS variables (`--bg-page: #FAFAFA`, `--bg-surface: #FFFFFF`, `--bg-subtle: #F4F4F5`, desaturated `--approve #2F7D5B`, `--block #B4443C`, `--review #A8741A`), 4px spacing grid, 3 elevation tokens only, `Inter` + `JetBrains Mono`, `tabular-nums`, `prefers-reduced-motion: reduce`, `focus-visible` ring, zero AI/vendor/model labels in visible UI, print stylesheet.
- **Performance optimizations:**
  - In-memory `releaseCacheRef` + `triageCacheRef` for `0ms` release switching
  - Silent background prefetch of top 4 releases after initial load
  - `localStorage` snapshot hydration (`sp_snapshot_v1`) to eliminate blank skeleton wait during Render wake-up
  - Non-blocking `proxy-stats` fetch (never blocks main loading state)
  - Optimistic updates on Rule **Approve** / **Delete** with rollback + toast on error
- **Accessibility:** WCAG AA contrast, dot + label (never color alone), `Cmd/Ctrl+K` palette, `↑/↓/Enter` diff list navigation, `Esc` to close modals/drawers, `aria-live="polite"` toasts.

---

## 6. Real Bugs We Hit & Solved (Gold for Interviews!)

1. **Microservice `app/` package collision:** All Python services had an `app/` package, causing `pytest` and `mypy` at root to collide. Solved by running CI per-service and adding `services/gate-api/app/pipeline.py` to load sibling modules in dependency order cleanly.
2. **Render `hostport` missing `http://` scheme:** `shadowprod-proxy` returned `500` when calling `demo-v1` because Render injected `shadowprod-demo-v1:8000` without a protocol. Solved with `_normalize_base_url()`.
3. **Supabase password URL-encoding:** Special character `@` in the DB password split the Postgres connection string (`Name or service not known`). Solved by percent-encoding `@` → `%40`.
4. **Deprecated Gemini model names:** `gemini-2.0-flash` and `gemini-2.5-flash` returned `404` on the key; probed and upgraded to `gemini-3.5-flash-lite` (`200 OK`).
5. **Render free tier `worker` restriction & port check:** `replayer` couldn't run as `type: worker` on free tier and timed out as `type: web` without a bound port. Added a lightweight FastAPI `/health` + `/stats` server alongside the Redis consumer loop.
6. **Gemini describing omitted fields as `"null"`:** SQL/JSON serialized missing keys as `None`. Fixed by passing explicit `kind` (`removed` / `added`) and `<KEY_ABSENT>` markers into the prompt.
7. **Next.js 15 `CVE-2025-66478` & stale Redeploy commit:** Upgraded `next` from `15.1.0` → `15.5.31`, added `layout.tsx`, `tsconfig.json`, `package-lock.json`, and switched font loading to clean `<link>` tags to avoid the `next/font/google` parser crash.
8. **CI `unused-ignore` mismatch:** Local `redis==5.2.1` was untyped while CI pulled latest typed `redis`. Pinned `redis==5.2.1` in `.github/workflows/ci.yml`.
9. **Frontend click latency:** Added in-memory caching, background prefetching, `localStorage` snapshot hydration, and optimistic rule mutations.

---

## 7. Testing & Verified Numbers

| Suite | Result | What It Verifies |
|---|---|---|
| `demo-app` | `4/4` passed | `v1`, `v2-good`, `X-Shadow-Request` suppression, all seeded regressions |
| `services/proxy` | `4/4` passed | Header/body PII redaction, sampling overrides, mirroring, queue-failure isolation |
| `services/replayer` | `3/3` passed | YAML route policies, `X-Shadow-Request`/`X-Shadow-Isolated`, 503 retry, circuit breaker |
| `services/diff-engine` | `6/6` passed | **3 Hypothesis property tests** (self-diff empty, normalization idempotent, kind symmetry) + masking, exact money, signature clustering |
| `services/verdict` | `2/2` passed | Fisher's exact/z-test, Mann-Whitney U, bootstrap CI, Benjamini-Hochberg, SPRT, hard gates, coverage |
| `services/gate-api` | `3/3` passed | Release lifecycle, `409` duplicate, override audit, SSRF guard, custom URL `APPROVE` & `BLOCK` |
| `services/ml` | `2/2` passed | `RandomForestClassifier` `score()`, release-split evaluation, PELT change-point alignment |
| `agents` | `2/2` passed | Prompt-injection sanitization, signature caching, budget cap, Markdown report |
| **Total `pytest`** | **`26/26` passed** | Every service green |
| **`ruff check`** | **All checks passed** | Zero lint errors across entire repo |
| **`mypy`** | **0 issues (7 services)** | Strict typing verified |
| **Seeded benchmark** | **`6/6` TP, `0/4` FP** | **`100%` recall, `100%` precision, `0%` FPR** |
| **Live end-to-end** | Verified on Render + Supabase | `v2-good` → **`APPROVE` (`100%`)**; `v2-bad-money` → **`BLOCK` (`75%`)** with live Gemini `1038` vs `1040` cents explanation |
| **Live SSRF guard** | Verified on Render | `http://127.0.0.1:8000` → **`400` blocked** |
| **Next.js build** | `1.8s`, `0` errors | `19.4 kB` route bundle |
| **GitHub Actions CI** | **All recent commits green** | `e22ec3f`, `ad0d705`, `2e68519` |

---

## 8. 5-Minute Live Demo Script

1. **Open** `https://shadow-prod-coral.vercel.app` (warm it up 30s before the interview so Render free tier is awake).
2. **Overview (`v2-bad-money`):** Point to the **Block** verdict (`75.0%` match, `97%` confidence), evidence line (`SCHEMA_BREAKING` on `POST /api/orders`), and release timeline.
3. **Diff explorer:** Click `$.tax_cents` → show side-by-side diff (`1040` vs `1038`) → click **Summary** tab to show the plain-English summary & likely cause → click `$.total_cents` (`removed`).
4. **Show a good release:** Switch dropdown to `v2-good` → **Approve** (`100.0%` match).
5. **Run live on the spot:** Click **`Run release`** → pick a bug (e.g., `Price rounding change` or `Latency regression`) → click **`Run comparison`** → watch it catch the bug live. (Bonus: switch to **`Custom URLs`**, click **`Use sample API`**, or compare `jsonplaceholder.typicode.com` vs `dummyjson.com` on `/users/1`!)
6. **Close on engineering rigor:** Mention **Release report** (exportable Markdown), **Rules** (human approval), **Settings** (audited override), and `26/26` tests + `100%` recall / `100%` precision benchmark.

---

## 9. Top 18 Interview Questions & Crisp Answers

1. **How do you guarantee mirroring never hurts production?**  
   Async tee into a bounded `asyncio.Queue(maxsize=1000)` using `put_nowait()`. If slow or full, mirrored copies are dropped (`dropped_requests`). Background worker catches all exceptions (`publish_errors`).
2. **How do you handle `POST` / `PUT` / `DELETE` safely?**  
   Declarative YAML policies (`policies.yaml`): `replay` for safe reads, `replay_isolated` for writes (injects `X-Shadow-Request: true` and `X-Shadow-Isolated: true` so `v2` disables side effects and uses an isolated shadow DB), and `skip` for payments — with `default_policy: skip`.
3. **How do you avoid false positives from timestamps and UUIDs?**  
   Idempotent regex masking (`<UUID>`, `<TIMESTAMP>`, `<JWT>`), configurable `ignore_paths`, canonical sorting for unordered arrays, and exact comparison for money paths (`cents`, `price`, `amount`, `tax`).
4. **Why not just use canary releases?**  
   Canary still exposes 1–5% of **real users** to bugs. Shadow compares real traffic behavior with **zero user impact**.
5. **Where does shadow mirroring fall short?**  
   Side effects, shadow DB state divergence, no user-behavior/conversion feedback (you still need A/B or canary for UX metrics), and cost of running duplicate load.
6. **Why Mann-Whitney U instead of a t-test for latency?**  
   Latency distributions are heavily right-skewed and non-normal (long tails). Mann-Whitney U is non-parametric and doesn't assume normality.
7. **Why not let the LLM decide `APPROVE` or `BLOCK`?**  
   Non-determinism, auditability, cost, latency, and prompt-injection risk (shadow responses are untrusted input!). Deterministic hard gates and statistical tests hold final authority.
8. **At-least-once delivery means duplicates. How do you handle them?**  
   Propagate a unique `request_id` from the proxy through Redis Streams for idempotent deduplication/keying downstream.
9. **What happens if Redis or the replayer dies?**  
   Production is completely unaffected; proxy drops/counts publish errors; consumer groups resume from unacknowledged offsets when recovered.
10. **How would you scale this 100x?**  
    Lower sampling rate + adaptive sampling, migrate Redis Streams → partitioned Kafka (keeping the `QueuePublisher` adapter), horizontally shard replayers (HPA in Helm), move analytics to ClickHouse, cap LLM calls per release.
11. **How do you protect PII?**  
    Edge redaction inside the proxy *before* enqueueing (`authorization`, `cookie`, `set-cookie`, `x-api-key`, JWTs, emails, card numbers), plus TLS in transit, retention policies, and audited access.
12. **How do you detect a performance regression with confidence?**  
    Mann-Whitney U for significance + bootstrap `p95` confidence intervals for effect size (`>= +10%`) + Benjamini-Hochberg FDR control across routes + PELT change-point detection.
13. **How does ordering affect correctness?**  
    Concurrent replay can reorder dependent writes. At scale, partition Kafka by entity ID (e.g., `user_id`/`order_id`) to preserve per-entity order.
14. **How do you test the diff engine itself?**  
    **Hypothesis property-based tests** (`diff(a, a) == []`, `normalize(normalize(x)) == normalize(x)`, symmetry of `added`/`removed`) plus the seeded-regression benchmark (`6/6` recall, `0/4` FP).
15. **How is this different from Diffy or GitHub Scientist?**  
    Unlike Diffy, we add statistical verdicts + SPRT, route replay policies, ML scoring + PELT, LLM triage with human approval, and a CI gate with audit logs. Unlike Scientist, it's HTTP-level and language-agnostic.
16. **How would you integrate with a service mesh?**  
    Use Envoy `request_mirror_policies` or Istio `VirtualService.mirror` for ingestion, paired with a lightweight capture sidecar (since meshes don't store baseline responses for diffing).
17. **What about non-HTTP protocols (gRPC, GraphQL)?**  
    Protocol adapters: protobuf-aware structural diffing for gRPC, and query-normalized response diffing for GraphQL.
18. **How do you control cost?**  
    Sampling rates, body size caps (`1 MiB` proxy / `256 KiB` custom), Redis `MAXLEN`, signature-based LLM caching, and a strict per-release USD budget cap (`$0.50`).

---

## 10. Honest Limitations (Say These Proactively!)

- **Single shared workspace:** Adding user auth and per-team isolation (multi-tenant mode) is a next step.
- **Synthetic ML labels:** `LearnedDiffClassifier` is trained on canonical seeded clusters; real production calibration requires historical incident labels and human dashboard feedback.
- **Custom URLs scope:** Read-only public `GET` JSON endpoints only (by design, to prevent SSRF and accidental writes to external apps).
- **Free-tier cold starts:** Render free services sleep after ~15 minutes idle (`~20–30s` wake-up).
- **Load-test benchmark:** `tests/load/proxy_load.js` (`k6`) is written and ready, though live throughput/`p99` overhead numbers should be measured on dedicated hardware via `docker compose up`, not shared free-tier containers.
