# Shadow Production — Explained in Plain English

If you have never heard of "traffic mirroring" or "canary analysis," this file is for you. No heavy tech jargon — just what this project actually does, why companies care about it, and what every piece inside the repo is for.

---

## 1. The Real-World Problem (Using a Restaurant Analogy)

Imagine you own a busy restaurant. Your head chef changes the recipe for the most popular dish.

You have two bad options if you test it the normal way:
- **Option 1:** Serve the new recipe to everyone tonight. If it tastes terrible, *every customer* is unhappy.
- **Option 2:** Serve it to a few random tables. Those unlucky customers still get a bad meal.

**Shadow Production is Option 3:**  
Every time a customer orders, the kitchen cooks the **old, trusted recipe** and serves it to the customer. At the exact same time, a second chef in the back makes the **new recipe** using a copy of the order ticket. Nobody eats the test dish — instead, a taster compares both plates side by side:
- Do they look the same?
- Do they taste the same?
- Did the new chef take way longer?

Only when the test dish passes does it go on the real menu.

---

## 2. What Our App Does in Software Terms

We built a small pretend online store (products, search, orders) in **two versions**:
- **`v1` (Production):** The old, reliable store that users are already happy with.
- **`v2` (Shadow / Candidate):** The new version we want to check before letting users see it.

When a request comes in, **Shadow Production** runs this exact sequence:

1. **Receive & protect (`Mirror Proxy`):**
   - Sends the request to `v1` and returns `v1`'s answer immediately so the user never waits.
   - Makes a copy of the request in the background.
   - **Blacks out private info** (passwords, cookies, tokens, emails, credit card numbers) before saving the copy.
   - If the waiting line is full, it simply throws away the copy instead of slowing down `v1`.

2. **Hold safely (`Capture Queue` — Redis):**
   - Acts like a ticket rail in a kitchen so the proxy can drop off copies instantly and move on.

3. **Replay safely (`Replayer`):**
   - Reads tickets from the queue and checks a safety rulebook (`policies.yaml`):
     - Safe reads (like viewing products): **Replay.**
     - Creating an order: **Replay safely** with a special flag (`X-Shadow-Request: true`) telling `v2` *not* to send real emails or trigger outside effects.
     - Payments (like charging a card): **Skip completely** — never charge someone twice.
   - Includes a speed limit and a "circuit breaker" (if `v2` keeps failing, pause sending it copies).

4. **Spot the differences (`Diff Engine`):**
   - Compares `v1`'s response with `v2`'s response field by field.
   - Ignores harmless noise that naturally changes every time (like timestamps or random IDs).
   - Tags each real difference by how serious it is:
     - **Critical:** A crash (e.g., `200 OK` turned into `500 Server Error`).
     - **High:** A missing field, changed data type, or wrong money amount (like tax off by a penny).
     - **Medium:** A changed text/status value.
     - **Low:** A harmless new optional field or shuffled list order.
   - **Groups duplicates together** so 1,000 copies of the same bug show up as **1 clear problem**, not 1,000 messy alerts.

5. **Save the evidence (`Results Store` — Supabase Postgres):**
   - Stores every release, every comparison, every grouped difference, every verdict, every normalization rule, and a permanent log of manual overrides.

6. **Decide pass or fail (`Verdict Engine`):**
   - Checks hard safety rules first (any crash or broken contract → **Block**).
   - Uses math to check if `v2` actually got slower or produced more errors (not just random luck).
   - Makes sure there were enough test requests (too few → **Needs review**).
   - Outputs **Approve**, **Block**, or **Needs review** with a confidence percentage and exact proof.

7. **Check with extra signals & explain (`ML Layer` + `Summary Helper`):**
   - A small pattern-recognition model scores whether a difference looks like a real bug, a harmless change, or noise. **Safety rule:** it can ask a human to review, never auto-block or override safety rules.
   - Change-point detection watches if speed suddenly got worse after a deploy.
   - A plain-English summary helper explains what broke, why it likely happened, and suggests rules if a field is harmless noise. It never makes the final release decision, and untrusted response text is cleaned first to prevent prompt tricks.

8. **Show it to humans (`Web Dashboard`):**
   - **Release overview:** Big verdict card, match rate, confidence, samples, top issues, latency chart, and timeline.
   - **Diff explorer:** Click any grouped bug to inspect `v1` vs `v2` side by side, check sample requests, read the plain-English summary, and approve or dismiss rules.
   - **Latency:** Compare `v1` vs `v2` response speed across every endpoint.
   - **Rule manager:** Manage rules that tell the system which harmless fields to ignore.
   - **Verdict history:** Look back at past releases and their decisions.
   - **Release report:** Clean, printable report you can export and paste into a pull request.
   - **Settings:** Manual override form (requires a name and reason, saved to the audit log).

---

## 3. What Every Folder in This Project Does

| Folder | What It Does (One Sentence) |
|---|---|
| `demo-app/` | The pretend online store (`v1` safe version and `v2` version with switchable bugs for demos). |
| `services/proxy/` | Sits in front of `v1`, answers users right away, hides private data, and copies requests into the queue. |
| `services/replayer/` | Pulls copied requests from the queue and safely sends them to `v2` following safety rules. |
| `services/diff-engine/` | Cleans up noise, compares `v1` vs `v2` answers, rates severity, and groups duplicate bugs. |
| `services/verdict/` | Holds the database table definitions, math checks, and final **Approve / Block / Needs review** judge. |
| `services/gate-api/` | The central control server that connects everything together and feeds data to the web dashboard. |
| `services/ml/` | Learns to tell real bugs apart from harmless noise and detects sudden slowdowns. |
| `agents/` | Turns raw bug clusters into plain-English summaries, likely causes, suggested rules, and markdown reports. |
| `dashboard/` | The Next.js website you open in your browser (`https://shadow-prod-coral.vercel.app`). |
| `tests/` | Automated checks and the bug-catching benchmark that proves the system works. |
| `deploy/` | Templates (`Helm`, `Terraform`) for running the system on bigger cloud clusters later. |
| `observability/` | Configuration for monitoring tools (`Prometheus`). |
| `docs/` | Security checklist (STRIDE threat model) and design decision notes. |

---

## 4. The 3 Core Promises (Good to Say in Interviews)

1. **"It cannot hurt real users."**  
   Because copying happens asynchronously with a capped queue and automatic drop policy, production traffic keeps flowing even if the testing system is slow or down.

2. **"It catches real bugs without crying wolf."**  
   Noise masking handles timestamps and IDs, exact comparison protects money fields, clustering groups thousands of identical errors into one finding, and statistics filter out random latency blips.

3. **"Rules make the call — smart summaries only help humans."**  
   A predictable, auditable rule-and-statistics engine decides **Approve**, **Block**, or **Needs review**. Pattern models and language summaries only add clarity and suggestions for human engineers.

---

## 5. How to Explain It in 30 Seconds (Elevator Pitch)

> *"I built Shadow Production — a safety net for releasing software. Before a new version reaches real customers, my platform quietly copies live requests, scrubs sensitive data, replays them against the new version in an isolated sandbox, compares every response, runs statistical checks for errors and slowdowns, and automatically approves or blocks the release — with a plain-English summary and dashboard explaining exactly what changed."*
