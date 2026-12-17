import asyncio
import re
from typing import Optional
from sqlalchemy.orm import Session

from backend.services.gemini_client import (
    generate_content_with_retry,
    get_gemini_api_key,
    get_genai_client,
    get_text_model,
)

# Simple deterministic Thai-to-Latin consonant/vowel fallback when Gemini is unavailable
_THAI_CHAR_MAP = {
    "ก": "k", "ข": "kh", "ฃ": "kh", "ค": "kh", "ฅ": "kh", "ฆ": "kh",
    "ง": "ng", "จ": "ch", "ฉ": "ch", "ช": "ch", "ซ": "s", "ฌ": "ch",
    "ญ": "y", "ฎ": "d", "ฏ": "t", "ฐ": "th", "ฑ": "th", "ฒ": "th",
    "ณ": "n", "ด": "d", "ต": "t", "ถ": "th", "ท": "th", "ธ": "th",
    "น": "n", "บ": "b", "ป": "p", "ผ": "ph", "ฝ": "f", "พ": "ph",
    "ฟ": "f", "ภ": "ph", "ม": "m", "ย": "y", "ร": "r", "ฤ": "ru",
    "ล": "l", "ว": "w", "ศ": "s", "ษ": "s", "ส": "s", "ห": "h",
    "ฬ": "l", "อ": "o", "ฮ": "h",
    "ะ": "a", "า": "a", "ิ": "i", "ี": "i", "ึ": "ue", "ื": "ue",
    "ุ": "u", "ู": "u", "เ": "e", "แ": "ae", "โ": "o", "ใ": "ai",
    "ไ": "ai", "ำ": "am", "ั": "a",
    "๐": "0", "๑": "1", "๒": "2", "๓": "3", "๔": "4",
    "๕": "5", "๖": "6", "๗": "7", "๘": "8", "๙": "9",
}


def sanitize_sub_id(raw: Optional[str], max_len: int = 40) -> str:
    """Keep strictly English alphanumeric characters (a-z, A-Z, 0-9) with no spaces or symbols."""
    cleaned = re.sub(r"[^a-zA-Z0-9]", "", raw or "")
    return cleaned[:max_len]


def _fallback_english_slug(title: str, item_id: Optional[str] = None, max_len: int = 40) -> str:
    tokens = re.findall(r"[a-zA-Z0-9]+", title or "")
    camel_tokens = [
        tok[0].upper() + tok[1:] if tok and tok[0].isalpha() else tok
        for tok in tokens
    ]
    joined = sanitize_sub_id("".join(camel_tokens), max_len=max_len)
    alpha_count = sum(1 for c in joined if c.isalpha())
    if alpha_count >= 3:
        return joined

    # Transliterate Thai characters into ASCII fallback so pure Thai titles stay readable
    out: list[str] = []
    for ch in title or "":
        if "a" <= ch.lower() <= "z" or "0" <= ch <= "9":
            out.append(ch)
        elif ch in _THAI_CHAR_MAP:
            out.append(_THAI_CHAR_MAP[ch])
        elif ch.isspace() and out and out[-1] != " ":
            out.append(" ")
    romanized_tokens = "".join(out).split()
    romanized = sanitize_sub_id(
        "".join(t[0].upper() + t[1:] if len(t) > 1 else t.upper() for t in romanized_tokens),
        max_len=max_len,
    )
    if len(romanized) >= 3:
        return romanized

    suffix = sanitize_sub_id(str(item_id or ""), max_len=16) or "Item"
    return sanitize_sub_id(f"Shopee{suffix}", max_len=max_len)


async def generate_product_sub_id_1(
    title: str,
    item_id: Optional[str] = None,
    db: Optional[Session] = None,
    max_len: int = 36,
) -> str:
    """Generate a concise English CamelCase Sub_id 1 (a-zA-Z0-9 only) from a product title."""
    fallback = _fallback_english_slug(title, item_id=item_id, max_len=max_len)

    api_key = get_gemini_api_key(db)
    if not api_key or api_key == "your_gemini_api_key_here" or not (title or "").strip():
        return fallback

    prompt = (
        "Convert this Shopee product title into ONE concise English CamelCase identifier for an affiliate tracking Sub_id.\n"
        "Rules:\n"
        "- English letters and digits ONLY (a-z, A-Z, 0-9).\n"
        "- NO spaces, NO hyphens, NO underscores, NO Thai characters, NO punctuation.\n"
        "- Short and clear (2-4 English words in CamelCase, max 30 characters), e.g., SportShoes, SoftKettlebell6KG, MiniFanUSB.\n"
        "- Reply with ONLY the identifier string, nothing else.\n\n"
        f"Product Title: {title.strip()[:300]}"
    )

    try:
        client = get_genai_client(db)
        model = get_text_model(db)
        resp = await asyncio.wait_for(
            generate_content_with_retry(
                client=client,
                model=model,
                contents=prompt,
                step="sub_id_1",
            ),
            timeout=8.0,
        )
        candidate = sanitize_sub_id(getattr(resp, "text", ""), max_len=max_len)
        if len(candidate) >= 3 and any(c.isalpha() for c in candidate):
            return candidate
    except Exception as exc:
        print(f"[Sub_id 1] Gemini fallback used ({exc})", flush=True)

    return fallback
