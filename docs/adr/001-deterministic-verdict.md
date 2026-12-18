# ADR 001: Deterministic & Statistical Verdicts Over LLM Decisions

- **Status:** Accepted
- **Context:** We need automated `APPROVE`, `BLOCK`, and `NEEDS_REVIEW` release decisions.
- **Decision:** All release decisions are made by deterministic hard gates + statistical tests (Mann-Whitney U, bootstrap CIs, Fisher's exact / z-test, Benjamini-Hochberg FDR, SPRT). ML (`LearnedDiffClassifier`, `PELT`) can only escalate `APPROVE` -> `NEEDS_REVIEW`. LLMs only explain findings and suggest rules.
- **Consequences:** 100% auditability, zero prompt-injection risk on the release gate, and deterministic reproducibility.
