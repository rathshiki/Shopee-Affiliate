import ast
import asyncio
import json
import re
from typing import Any, Optional

from google import genai
from google.genai import types
from sqlalchemy.orm import Session

from backend.services.settings_service import get_effective_settings


class InsufficientCreditsOrQuotaError(Exception):
    """Raised when Gemini API returns 402/403/429 or billing/quota/tier limit errors."""

    def __init__(self, message: str, step: str = "gemini", http_status: int = 402):
        super().__init__(message)
        self.message = message
        self.step = step
        self.http_status = http_status
        self.code = "INSUFFICIENT_CREDITS_OR_QUOTA"


def _is_transient_unavailable(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    msg = (str(exc) or "").lower()
    return (
        status_code in (500, 502, 503, 504)
        or "503" in msg
        or "unavailable" in msg
        or "high demand" in msg
        or "overloaded" in msg
    )


def classify_gemini_error(exc: Exception, step: str = "gemini") -> Exception:
    if isinstance(exc, InsufficientCreditsOrQuotaError):
        return exc

    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    msg = str(exc) or ""
    lower = msg.lower()

    if _is_transient_unavailable(exc):
        return ValueError(
            f"เซิร์ฟเวอร์ Google Gemini กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503 UNAVAILABLE ในขั้น {step}) — "
            "กรุณากดลองใหม่อีกครั้ง หรือเปลี่ยนโมเดลข้อความใน 'ตั้งค่า API & โหมดทำงาน' (เช่น gemini-2.5-flash)"
        )

    if status_code == 404 or "not_found" in lower or "is no longer available" in lower:
        return ValueError(
            f"โมเดลที่เลือกไม่พร้อมใช้งานหรือไม่มีอยู่จริง (404 NOT_FOUND ในขั้น {step}) — "
            f"แนะนำเปิด 'ตั้งค่า API & โหมดทำงาน' แล้วเปลี่ยนชื่อโมเดลเป็น gemini-3.5-flash-lite | รายละเอียด: {msg[:240]}"
        )

    if status_code == 401 or "api_key_invalid" in lower or "api key not valid" in lower or "unauthenticated" in lower:
        return ValueError(
            f"GEMINI_API_KEY ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งานในขั้น {step} — กรุณาตรวจคีย์ใน 'ตั้งค่า API & โหมดทำงาน' | รายละเอียด: {msg[:200]}"
        )

    quota_keywords = (
        "resource_exhausted",
        "quota",
        "rate limit",
        "rate_limit",
        "billing",
        "payment required",
        "insufficient",
        "credit",
        "free tier",
        "exceeded your current quota",
        "grounding",
    )

    if status_code in (402, 403, 429) or any(kw in lower for kw in quota_keywords):
        http_status = status_code if status_code in (402, 403, 429) else 402
        return InsufficientCreditsOrQuotaError(
            message=f"เครดิตหรือโควตา Gemini API ไม่เพียงพอในขั้นตอน {step}: {msg[:240]}",
            step=step,
            http_status=http_status,
        )
    return exc


def get_gemini_api_key(db: Optional[Session] = None) -> str:
    return get_effective_settings(db)["gemini_api_key"]


def get_text_model(db: Optional[Session] = None) -> str:
    return get_effective_settings(db)["gemini_text_model"]


def get_image_model(db: Optional[Session] = None) -> str:
    return get_effective_settings(db)["gemini_image_model"]


def get_execution_mode(db: Optional[Session] = None) -> str:
    return get_effective_settings(db)["execution_mode"]


def get_genai_client(
    db: Optional[Session] = None,
    api_key_override: Optional[str] = None,
    api_version: Optional[str] = None,
) -> genai.Client:
    api_key = (api_key_override or "").strip() or get_gemini_api_key(db)
    if not api_key or api_key == "your_gemini_api_key_here":
        raise ValueError(
            "ยังไม่ได้ตั้งค่า GEMINI_API_KEY — กดปุ่ม 'ตั้งค่า API & โหมดทำงาน' มุมขวาบนเพื่อใส่คีย์ได้ทันที"
        )
    if api_version:
        return genai.Client(api_key=api_key, http_options=types.HttpOptions(api_version=api_version))
    return genai.Client(api_key=api_key)


def test_gemini_connection(
    db: Optional[Session] = None,
    api_key_override: Optional[str] = None,
    text_model_override: Optional[str] = None,
) -> dict[str, Any]:
    client = get_genai_client(db, api_key_override=api_key_override)
    model = (text_model_override or "").strip() or get_text_model(db)
    try:
        resp = client.models.generate_content(
            model=model,
            contents="Reply with OK",
        )
        return {
            "ok": True,
            "model": model,
            "reply": (getattr(resp, "text", "") or "OK").strip()[:50],
        }
    except Exception as exc:
        classified = classify_gemini_error(exc, step="api_connection_test")
        if isinstance(classified, (InsufficientCreditsOrQuotaError, ValueError)):
            raise classified
        raise ValueError(f"เชื่อมต่อ Gemini API ไม่สำเร็จ ({model}): {exc}")


def _extract_balanced_json(text: str) -> Optional[str]:
    """Return first balanced {...} or [...] slice, ignoring braces inside string literals."""
    start_idx = -1
    open_ch = ""
    for i, ch in enumerate(text):
        if ch in ("{", "["):
            start_idx = i
            open_ch = ch
            break
    if start_idx == -1:
        return None
    close_ch = "}" if open_ch == "{" else "]"
    depth = 0
    in_str = False
    escaped = False
    for i in range(start_idx, len(text)):
        ch = text[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return text[start_idx : i + 1]
    return text[start_idx:]


def _sanitize_json_like_text(candidate: str) -> str:
    """Repair common LLM JSON glitches (trailing commas, comments, smart quotes, raw control chars in strings)."""
    out: list[str] = []
    n = len(candidate)
    i = 0
    in_str = False
    str_close_char = '"'
    escaped = False

    while i < n:
        ch = candidate[i]
        if in_str:
            if escaped:
                out.append(ch)
                escaped = False
            elif ch == "\\":
                out.append(ch)
                escaped = True
            elif ch == str_close_char or (str_close_char == "”" and ch == '"'):
                out.append('"')
                in_str = False
            elif ch == "\n":
                out.append("\\n")
            elif ch == "\r":
                if i + 1 < n and candidate[i + 1] == "\n":
                    i += 1
                out.append("\\n")
            elif ch == "\t":
                out.append("\\t")
            elif ord(ch) >= 32:
                out.append(ch)
            i += 1
            continue

        # Outside string literals
        if ch == "“":
            out.append('"')
            in_str = True
            str_close_char = "”"
            i += 1
            continue
        if ch == '"':
            out.append(ch)
            in_str = True
            str_close_char = '"'
            i += 1
            continue
        # Strip // line comments
        if ch == "/" and i + 1 < n and candidate[i + 1] == "/":
            nl = candidate.find("\n", i + 2)
            i = n if nl == -1 else nl
            continue
        # Strip /* ... */ block comments
        if ch == "/" and i + 1 < n and candidate[i + 1] == "*":
            end = candidate.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        # Drop duplicate or trailing comma before } / ] / ,
        if ch == ",":
            j = i + 1
            while j < n and candidate[j] in " \t\r\n":
                j += 1
            if j < n and candidate[j] in ("}", "]", ","):
                i += 1
                continue

        out.append(ch)
        i += 1

    return "".join(out)


def _repair_outside_string_syntax(cleaned: str) -> str:
    """Repair unquoted/single-quoted keys, leading commas, or missing commas ONLY outside JSON string literals."""
    # First tokenize into string literals vs non-string chunks so we never corrupt text inside "..."
    parts: list[tuple[bool, str]] = []
    n = len(cleaned)
    i = 0
    in_str = False
    escaped = False
    buf_start = 0

    while i < n:
        ch = cleaned[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                parts.append((True, cleaned[buf_start : i + 1]))
                buf_start = i + 1
                in_str = False
        else:
            if ch == '"':
                if i > buf_start:
                    parts.append((False, cleaned[buf_start:i]))
                buf_start = i
                in_str = True
        i += 1
    if buf_start < n:
        parts.append((in_str, cleaned[buf_start:]))

    repaired_chunks: list[str] = []
    for is_str, chunk in parts:
        if is_str:
            repaired_chunks.append(chunk)
            continue
        # Remove stray leading comma right after { or [
        c = re.sub(r"([{\[]\s*),+", r"\1", chunk)
        # Quote unquoted keys like { key: "val" } or ,\n key: "val"
        c = re.sub(r"([{\[,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:", r'\1"\2":', c)
        # Convert single-quoted keys 'key': to "key":
        c = re.sub(r"([{\[,]\s*|\n\s*)'([A-Za-z0-9_]+)'\s*:", r'\1"\2":', c)
        repaired_chunks.append(c)

    joined = "".join(repaired_chunks)
    # Add missing comma before a new line's "key": property (safe boundary match)
    joined = re.sub(
        r'(true|false|null|-?\d+(?:\.\d+)?|"[^"\r\n]*"|\}|\])\s*\r?\n(\s*"[^"\r\n]+"\s*:)',
        r"\1,\n\2",
        joined,
    )
    return _sanitize_json_like_text(joined)


def parse_json_response(raw_text: str) -> Any:
    if not raw_text:
        raise ValueError("Empty response from Gemini")
    text = raw_text.strip()
    text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*```$", "", text)

    candidates = [text]
    balanced = _extract_balanced_json(text)
    if balanced and balanced != text:
        candidates.append(balanced)
    regex_match = re.search(r"(\{[\s\S]*\}|\[[\s\S]*\])", text)
    if regex_match and regex_match.group(1) not in candidates:
        candidates.append(regex_match.group(1))

    last_err: Optional[Exception] = None
    for cand in candidates:
        try:
            return json.loads(cand)
        except json.JSONDecodeError as exc:
            last_err = exc

        sanitized = _sanitize_json_like_text(cand)
        try:
            return json.loads(sanitized)
        except json.JSONDecodeError as exc:
            last_err = exc

        repaired = _repair_outside_string_syntax(sanitized)
        try:
            return json.loads(repaired)
        except json.JSONDecodeError as exc:
            last_err = exc

        try:
            py_like = re.sub(r"\btrue\b", "True", repaired)
            py_like = re.sub(r"\bfalse\b", "False", py_like)
            py_like = re.sub(r"\bnull\b", "None", py_like)
            lit = ast.literal_eval(py_like)
            if isinstance(lit, (dict, list)):
                return lit
        except Exception:
            pass

    raise ValueError(f"รูปแบบ JSON จาก Gemini ไม่สมบูรณ์: {last_err}")


DEFAULT_TEXT_FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
]


async def generate_content_with_retry(
    client: genai.Client,
    model: str,
    contents: Any,
    config: Optional[types.GenerateContentConfig] = None,
    step: str = "gemini",
    fallback_models: Optional[list[str]] = None,
) -> Any:
    """Call generate_content with retry + fallback model switching on 503 high-demand spikes."""
    candidates = [model]
    for fb in (fallback_models if fallback_models is not None else DEFAULT_TEXT_FALLBACK_MODELS):
        if fb and fb not in candidates:
            candidates.append(fb)

    last_exc: Optional[Exception] = None
    for idx, cand_model in enumerate(candidates):
        # Retry primary model twice on transient 503 before falling back to alternate models
        attempts = 2 if idx == 0 else 1
        for attempt in range(1, attempts + 1):
            try:
                kwargs: dict[str, Any] = {"model": cand_model, "contents": contents}
                if config is not None:
                    kwargs["config"] = config
                return await asyncio.to_thread(client.models.generate_content, **kwargs)
            except Exception as exc:
                last_exc = exc
                classified = classify_gemini_error(exc, step=step)
                if isinstance(classified, InsufficientCreditsOrQuotaError):
                    raise classified
                # On primary model 503, pause briefly and retry or fall back
                if _is_transient_unavailable(exc):
                    print(
                        f"[Gemini][Retry] step={step} model={cand_model} attempt={attempt} hit 503/unavailable; trying next...",
                        flush=True,
                    )
                    await asyncio.sleep(1.2)
                    continue
                # On fallback candidate 404 (not available on tier), skip to next fallback
                if idx > 0 and ("404" in str(exc) or "not_found" in str(exc).lower()):
                    break
                if classified is not exc:
                    raise classified
                raise

    if last_exc is not None:
        classified = classify_gemini_error(last_exc, step=step)
        if classified is not last_exc:
            raise classified
        raise last_exc
    raise RuntimeError("Gemini call failed without exception")


async def generate_json_with_retry(
    client: genai.Client,
    model: str,
    contents: Any,
    config: Optional[types.GenerateContentConfig] = None,
    step: str = "gemini",
    fallback_models: Optional[list[str]] = None,
    json_attempts: int = 2,
) -> Any:
    """Call Gemini and parse JSON, automatically retrying once if the model emits corrupt/truncated JSON."""
    last_err: Optional[Exception] = None
    for attempt in range(1, max(1, json_attempts) + 1):
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=contents,
            config=config,
            step=step,
            fallback_models=fallback_models,
        )
        try:
            return parse_json_response(getattr(resp, "text", "") or "")
        except ValueError as exc:
            last_err = exc
            if attempt < json_attempts:
                print(
                    f"[Gemini][JSONRetry] step={step} attempt={attempt} failed JSON parse ({exc}); retrying...",
                    flush=True,
                )
                await asyncio.sleep(0.8)
                continue
            raise
    raise last_err or ValueError("Empty JSON response from Gemini")
