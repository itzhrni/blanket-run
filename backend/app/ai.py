"""Bedrock calls with deterministic fallbacks. Always returns a usable result."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from app.clock import now_iso, parse_iso, plus_minutes, utcnow
from app.config import bedrock_model_id, bedrock_region
from app.items import empty_counts, normalize_counts

logger = logging.getLogger(__name__)

PHOTO_FALLBACK_NOTE = "AI unavailable, please enter counts manually"
BEDROCK_TIMEOUT_SECONDS = 8

_ITEM_PATTERNS = [
    (re.compile(r"(\d+)\s*(?:x\s*)?(blankets?|kambals?|kambal|कंबल)", re.I), "blanket"),
    (re.compile(r"(\d+)\s*(?:x\s*)?(jackets?|जैकेट)", re.I), "jacket"),
    (re.compile(r"(\d+)\s*(?:x\s*)?(sweaters?|स्वेटर|jerseys?)", re.I), "sweater"),
    (re.compile(r"(blankets?|kambals?|kambal|कंबल)\s*[:=]?\s*(\d+)", re.I), "blanket_rev"),
    (re.compile(r"(jackets?|जैकेट)\s*[:=]?\s*(\d+)", re.I), "jacket_rev"),
    (re.compile(r"(sweaters?|स्वेटर)\s*[:=]?\s*(\d+)", re.I), "sweater_rev"),
]

_SHELTER_KEYWORDS = [
    ("sh_kashmere", ("kashmere", "kashmiri gate", "kashmere gate")),
    ("sh_cp", ("connaught", "rain basera", " cp", "cp ", "cp ko", "basera")),
    ("sh_rohini", ("rohini",)),
    ("sh_dwarka", ("dwarka",)),
]


def _strip_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def parse_json_payload(text: str) -> Any:
    cleaned = _strip_fences(text)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"(\{.*\}|\[.*\])", cleaned, re.S)
        if not match:
            raise
        return json.loads(match.group(1))


def _bedrock_client():
    import boto3
    from botocore.config import Config

    return boto3.client(
        "bedrock-runtime",
        region_name=bedrock_region(),
        config=Config(
            read_timeout=BEDROCK_TIMEOUT_SECONDS,
            connect_timeout=BEDROCK_TIMEOUT_SECONDS,
            retries={"max_attempts": 2, "mode": "standard"},
        ),
    )


def bedrock_configured() -> bool:
    return bool(bedrock_model_id())


def converse_text(prompt: str, image_bytes: bytes | None = None, media_type: str | None = None) -> str:
    model_id = bedrock_model_id()
    if not model_id:
        raise RuntimeError("BEDROCK_MODEL_ID is not set")
    content: list[dict[str, Any]] = []
    if image_bytes is not None:
        fmt = "jpeg"
        if media_type == "image/png":
            fmt = "png"
        elif media_type == "image/webp":
            fmt = "webp"
        content.append({"image": {"format": fmt, "source": {"bytes": image_bytes}}})
    content.append({"text": prompt})
    client = _bedrock_client()
    response = client.converse(
        modelId=model_id,
        messages=[{"role": "user", "content": content}],
        inferenceConfig={"maxTokens": 800, "temperature": 0},
    )
    parts = response.get("output", {}).get("message", {}).get("content", [])
    texts = [p.get("text", "") for p in parts if isinstance(p, dict)]
    text = "\n".join(t for t in texts if t).strip()
    if not text:
        raise RuntimeError("Empty Bedrock response")
    return text


def check_bedrock_once() -> tuple[bool, str]:
    if not bedrock_configured():
        return False, "BEDROCK_MODEL_ID is not set"
    try:
        text = converse_text("Reply with the single word: ok")
        return True, text
    except Exception as exc:  # noqa: BLE001 - health and scripts must surface the exact error
        return False, f"{type(exc).__name__}: {exc}"


_ai_available_cache: tuple[float, bool] | None = None


def ai_available() -> bool:
    global _ai_available_cache
    import time

    now = time.time()
    if _ai_available_cache and now - _ai_available_cache[0] < 60:
        return _ai_available_cache[1]
    if not bedrock_configured():
        _ai_available_cache = (now, False)
        return False
    ok, _ = check_bedrock_once()
    _ai_available_cache = (now, ok)
    return ok


def photo_fallback() -> dict[str, Any]:
    return {
        "items": empty_counts(),
        "confidence": 0,
        "notes": PHOTO_FALLBACK_NOTE,
        "aiMode": "fallback",
    }


def analyze_photo(image_base64: str, media_type: str) -> dict[str, Any]:
    import base64

    if not bedrock_configured():
        return photo_fallback()
    try:
        raw = base64.b64decode(image_base64, validate=False)
        if not raw:
            raise ValueError("empty image")
        prompt = (
            "Count donated winter items in this photo. Return strict JSON only, no markdown, "
            'with keys blanket, jacket, sweater, other, confidence, notes. '
            "Counts are integers >= 0. confidence is a number from 0 to 1. "
            "notes is a short English sentence."
        )
        payload = parse_json_payload(converse_text(prompt, image_bytes=raw, media_type=media_type))
        if not isinstance(payload, dict):
            raise ValueError("photo JSON was not an object")
        items = normalize_counts(payload)
        confidence = float(payload.get("confidence", 0) or 0)
        confidence = max(0.0, min(1.0, confidence))
        notes = str(payload.get("notes") or "Counted from the photo.")
        return {"items": items, "confidence": confidence, "notes": notes, "aiMode": "bedrock"}
    except Exception as exc:  # noqa: BLE001
        logger.warning("photo analysis fell back: %s", exc)
        return photo_fallback()


def match_shelter(text: str | None, shelters: list[dict[str, Any]]) -> tuple[str | None, str | None, float]:
    if not text:
        return None, None, 0.0
    hay = f" {text.lower()} "
    best_id = None
    best_name = None
    best_score = 0.0
    for shelter in shelters:
        name = str(shelter.get("name") or "")
        area = str(shelter.get("area") or "")
        score = 0.0
        if name and name.lower() in hay:
            score = 1.0
        elif area and area.lower() in hay:
            score = 0.85
        else:
            tokens = [t for t in re.split(r"\W+", name.lower()) if len(t) > 2]
            hits = sum(1 for t in tokens if t in hay)
            if tokens:
                score = hits / len(tokens)
        if score > best_score:
            best_score = score
            best_id = shelter.get("id")
            best_name = name
    for shelter_id, keywords in _SHELTER_KEYWORDS:
        if any(k in hay for k in keywords):
            shelter = next((s for s in shelters if s.get("id") == shelter_id), None)
            if shelter:
                return shelter_id, shelter.get("name"), 0.9
    if best_score >= 0.5:
        return best_id, best_name, best_score
    return None, best_name, best_score


def _regex_counts(message: str) -> dict[str, int]:
    counts = empty_counts()
    for pattern, kind in _ITEM_PATTERNS:
        for match in pattern.finditer(message):
            if kind.endswith("_rev"):
                number = int(match.group(2))
                key = kind.replace("_rev", "")
            else:
                number = int(match.group(1))
                key = kind
            counts[key] = max(counts[key], number)
    return counts


def parse_need_fallback(message: str, shelters: list[dict[str, Any]], shelter_id: str | None = None) -> dict[str, Any]:
    items = _regex_counts(message)
    guessed_id, guessed_name, score = match_shelter(message, shelters)
    if shelter_id:
        known = next((s for s in shelters if s.get("id") == shelter_id), None)
        if known:
            guessed_id = known["id"]
            guessed_name = known["name"]
            score = 1.0
    draft = {
        "shelterId": guessed_id if score >= 0.5 else None,
        "shelterNameGuess": guessed_name,
        "items": items,
        "deadline": None,
        "confidence": 0.45 if any(items.values()) else 0.1,
        "notes": "Parsed with fallback rules because the model was unavailable.",
    }
    return {"drafts": [draft], "aiMode": "fallback"}


def _normalize_draft(raw: dict[str, Any], shelters: list[dict[str, Any]], shelter_id: str | None) -> dict[str, Any]:
    items = normalize_counts(raw.get("items") if isinstance(raw.get("items"), dict) else raw)
    guess = raw.get("shelterNameGuess") or raw.get("shelter") or raw.get("shelterName")
    matched_id, matched_name, score = match_shelter(str(guess or ""), shelters)
    if shelter_id:
        known = next((s for s in shelters if s.get("id") == shelter_id), None)
        if known:
            matched_id, matched_name, score = known["id"], known["name"], 1.0
    deadline = raw.get("deadline")
    if deadline:
        try:
            parse_iso(str(deadline))
            deadline = str(deadline)
        except Exception:  # noqa: BLE001
            deadline = None
    confidence = raw.get("confidence", 0.6)
    try:
        confidence = max(0.0, min(1.0, float(confidence)))
    except (TypeError, ValueError):
        confidence = 0.6
    return {
        "shelterId": matched_id if score >= 0.5 else None,
        "shelterNameGuess": matched_name or (str(guess) if guess else None),
        "items": items,
        "deadline": deadline,
        "confidence": confidence,
        "notes": raw.get("notes"),
    }


def parse_need(message: str, shelters: list[dict[str, Any]], shelter_id: str | None = None) -> dict[str, Any]:
    if not bedrock_configured():
        return parse_need_fallback(message, shelters, shelter_id)
    shelter_lines = "\n".join(f"- {s['id']}: {s['name']} ({s['area']})" for s in shelters)
    prompt = (
        "Extract night-shelter donation needs from the message. The message may be English, Hindi, or Hinglish. "
        "Return strict JSON only: {\"drafts\": [{\"items\": {\"blanket\":0,\"jacket\":0,\"sweater\":0,\"other\":0}, "
        "\"shelterNameGuess\": string|null, \"deadline\": ISO-8601 UTC string|null, \"confidence\": 0-1, \"notes\": string}]}. "
        f"Current UTC time is {now_iso()}. Interpret times in IST. Known shelters:\n{shelter_lines}\n\n"
        f"Message:\n{message}"
    )
    try:
        payload = parse_json_payload(converse_text(prompt))
        drafts_raw = payload.get("drafts") if isinstance(payload, dict) else payload
        if not isinstance(drafts_raw, list) or not drafts_raw:
            raise ValueError("no drafts")
        drafts = [_normalize_draft(d, shelters, shelter_id) for d in drafts_raw if isinstance(d, dict)]
        if not drafts:
            raise ValueError("unparseable drafts")
        return {"drafts": drafts, "aiMode": "bedrock"}
    except Exception as exc:  # noqa: BLE001
        logger.warning("need parse fell back: %s", exc)
        return parse_need_fallback(message, shelters, shelter_id)


def infer_deadline_from_message(message: str) -> str | None:
    """Used only by tests and optional enrichment; fallback contract keeps deadline null."""
    lower = message.lower()
    now = utcnow()
    hours = re.search(r"within\s+(\d+)\s+hours?", lower)
    if hours:
        return plus_minutes(now, int(hours.group(1)) * 60).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return None
