# Shadow Production

> *"Before a new version of an app touches a single real customer, it secretly gets tested on copies of real requests — and an automatic judge decides whether it is safe to release."*

**Live Website (Dashboard):** https://shadow-prod-coral.vercel.app

---

## What is this project? (In Simple Words)

Imagine you run a popular online store and your team builds a **new version (`v2`)** of your website.  
Normally, if you release `v2` and it has a sneaky bug (for example, charging the wrong tax or forgetting to show the total price), **real customers get hurt**.

**Shadow Production** solves that problem like a **dress rehearsal before opening night**:

1. Real users keep using the safe, old version (**`v1` — Production**).
2. Behind the scenes, our system quietly makes a **copy** of each request (and hides sensitive info like passwords, emails, and card numbers first).
3. It sends that copy to the new version (**`v2` — Shadow**) in a safe sandbox so real users never see `v2`'s answer and no real payment or email happens twice.
4. It compares **`v1`'s answer** with **`v2`'s answer** side by side.
5. It uses strict rules and math to return one clear decision:
   - **Approve** — `v2` behaves safely like `v1`. Safe to release.
   - **Block** — `v2` broke something important (wrong price, missing data, crash, or much slower). Stop the release.
   - **Needs review** — Not enough evidence yet, or something looks unusual. A human should check.

A detailed, step-by-step plain-English guide to every part of the project is in [PROJECT_EXPLAINED.md](PROJECT_EXPLAINED.md).

---

## How It Works (Step by Step)

```text
Real User
   │
   ▼
Mirror Proxy  ──────────►  Production v1 (current safe app)
   │  (answers user right away — never slows them down)
   │
   ▼ (makes a safe, scrubbed copy in the background)
Waiting Line (Upstash Redis)
   │
   ▼
Replayer  ──────────────►  Shadow v2 (new app being tested safely)
   │
   ▼
Diff Engine (compares v1's answer vs v2's answer, ignores harmless noise)
   │
   ▼
Database (Supabase) ─────► Smart Summary Helper (explains the bug in plain English)
   │
   ▼
Verdict Engine (rules + math decide Approve / Block / Needs review)
   │
   ▼
Web Dashboard (shows results, charts, side-by-side differences, and report)
```

---

## What Happens in the Live Demo?

Open https://shadow-prod-coral.vercel.app and try running a release:

- **Good release (`v2-good`):** Nothing is broken → **`Approve`** (`100%` match, `95%` confidence).
- **Bad release (`v2-bad-money`):** We intentionally hide two bugs — removing the `total_cents` field and messing up tax rounding by 2 cents → **`Block`** (`75%` match, `97%` confidence).
  - The Diff Engine groups all matching errors into clean findings instead of dumping thousands of duplicate lines.
  - The Summary Helper reads the difference and explains in plain English what broke (for example, `1038` cents instead of `1040` cents) and the likely cause.
- **Slow or crashing release:** Trigger a `500` error or slow query → the Verdict Engine catches the crash or slowdown and returns **`Block`**.

---

## Why Is It Designed This Way?

- **Real users are never affected:** Copying happens in the background. If the testing queue is full or down, copies are simply dropped and the live website keeps working fast.
- **No double charges or duplicate emails:** Dangerous actions like payments are skipped, and writes are marked as shadow requests so `v2` disables side effects.
- **Ignores harmless differences:** Things like timestamps or random IDs change on every request. Normalization rules mask them so you do not get false alarms.
- **Rules decide, not guesswork:** The final **Approve / Block** decision comes strictly from hard rules and statistics. Smart models only explain what happened and suggest rules for a human to approve.
- **Privacy first:** Passwords, cookies, tokens, emails, and credit card numbers are scrubbed *before* a request copy even leaves the proxy.

---

## What Is Running Live (Free Stack)

| Part of the System | What It Does | Hosted On |
|---|---|---|
| **Web Dashboard** | Visual console to view verdicts, diffs, charts, rules, and reports | Vercel (`shadow-prod-coral.vercel.app`) |
| **Release Gate API** | Coordinates runs, stores results, computes verdicts, serves the dashboard | Render |
| **Mirror Proxy** | Receives requests, sends them to `v1`, and quietly copies them | Render |
| **Demo App `v1` & `v2`** | Sample online store (baseline vs new version with toggleable bugs) | Render |
| **Database** | Saves releases, comparisons, differences, verdicts, rules, and audit logs | Supabase (PostgreSQL) |
| **Waiting Line (Queue)** | Temporarily holds copied requests so nothing slows down `v1` | Upstash (Redis Streams) |
| **Summary Helper** | Explains detected bugs in plain English | Google Gemini (`gemini-3.5-flash-lite`) |

---

## Proven Results

- **Seeded-bug test (`tests/e2e/benchmark_seeded.py`):**
  - Caught **6 out of 6** real bugs (`100%` recall).
  - Raised **0 out of 4** false alarms on harmless changes (`100%` precision).
- **Live end-to-end tests (on Render + Supabase):**
  - `v2-good` → **Approve** (`100%` match rate, `95%` confidence).
  - `v2-bad-money` → **Block** (`75%` match rate, `97%` confidence), catching both the tax rounding difference and the removed `total_cents` field.
- **Automated tests:** All unit, integration, and property-based tests pass across every service.

---

## Run It On Your Own Computer

If you have Docker installed:

```bash
docker compose up --build
```

Then open:
- **Mirror Proxy:** `http://localhost:8000`
- **Store `v1` (old safe version):** `http://localhost:8001`
- **Store `v2` (new test version):** `http://localhost:8002`
- **Bug Benchmark:** `python tests/e2e/benchmark_seeded.py`

---

## More Reading

- [PROJECT_EXPLAINED.md](PROJECT_EXPLAINED.md) — Plain-English guide to every part and folder
- [docs/threat-model.md](docs/threat-model.md) — Security risks and how we prevent them
- [docs/adr/001-deterministic-verdict.md](docs/adr/001-deterministic-verdict.md) — Why rules (not guesswork) make the final decision
- [deploy/helm/](deploy/helm/Chart.yaml) & [deploy/terraform/](deploy/terraform/main.tf) — Deployment templates for larger cloud setups
- [tests/load/proxy_load.js](tests/load/proxy_load.js) — Load test script
