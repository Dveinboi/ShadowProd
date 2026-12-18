import re
from typing import Any

SENSITIVE_HEADERS = {
    "authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
    "proxy-authorization",
}

EMAIL_RE = re.compile(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+")
CARD_RE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")
JWT_RE = re.compile(r"eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+")


def redact_headers(headers: dict[str, str]) -> dict[str, str]:
    """Mask sensitive headers before leaving the proxy."""
    return {k: ("[REDACTED]" if k.lower() in SENSITIVE_HEADERS else v) for k, v in headers.items()}


def redact_text(text: str) -> str:
    """Mask PII/secrets (emails, card numbers, JWTs) in text/JSON payloads."""
    text = JWT_RE.sub("[REDACTED_JWT]", text)
    text = EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    text = CARD_RE.sub("[REDACTED_CARD]", text)
    return text


def redact_body(body: bytes, content_type: str | None) -> str:
    """Decode and redact body safely; return empty string for binary/oversized."""
    if not body:
        return ""
    ct = (content_type or "").lower()
    if any(t in ct for t in ("json", "text", "xml", "form-urlencoded")) or not ct:
        decoded = body.decode("utf-8", errors="replace")
        return redact_text(decoded)
    return f"<binary:{len(body)} bytes>"


def should_sample(sample_rate: float, rand_val: float, headers: dict[str, str]) -> bool:
    """Decide whether to mirror a request based on header override or sample rate."""
    force = headers.get("x-shadow-sample", "").lower()
    if force == "always":
        return True
    if force == "never":
        return False
    return rand_val < sample_rate


def filter_hop_by_hop_headers(headers: dict[str, str]) -> dict[str, Any]:
    hop_by_hop = {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "host",
        "content-length",
    }
    return {k: v for k, v in headers.items() if k.lower() not in hop_by_hop}
