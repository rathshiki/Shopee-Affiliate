import asyncio
import json
import os
import re
import shutil
import subprocess
import tempfile
import urllib.parse
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Optional

import edge_tts
import httpx
from google.genai import types
from sqlalchemy.orm import Session

from backend.config import settings
from backend.models import Project
from backend.services.storage_paths import get_project_folder_info
from backend.services.gemini_client import (
    InsufficientCreditsOrQuotaError,
    classify_gemini_error,
    get_gemini_api_key,
    get_genai_client,
)
from backend.services.video_assembler import _probe_media, get_ffmpeg_exe

# Ensure pythainlp uses a writable directory inside workspace storage
os.environ.setdefault("PYTHAINLP_DATA_DIR", str(settings.storage_path / "pythainlp-data"))

THAI_VOICE_CATALOG: list[dict[str, Any]] = [
    {
        "id": "google-th-female",
        "label": "Google หญิงไทย (มาตรฐาน • เร็ว ไม่ค้าง 100%)",
        "gender": "female",
        "provider": "google_free",
        "requires_api_key": False,
        "description": "เสียงหญิงไทยสไตล์รีวิว TikTok/Shopee ตอบสนองไวมาก (~0.3 วินาที/ประโยค)",
    },
    {
        "id": "google-th-female-sweet",
        "label": "Google หญิงไทย (โทนสดใส • เสียงสูงน่ารัก)",
        "gender": "female",
        "provider": "google_free",
        "requires_api_key": False,
        "description": "เสียงหญิงไทยปรับพิทช์สดใสขึ้น เหมาะกับสินค้าบิวตี้/ของน่ารัก",
    },
    {
        "id": "google-th-female-calm",
        "label": "Google หญิงไทย (โทนสุภาพ • นุ่มทุ้ม)",
        "gender": "female",
        "provider": "google_free",
        "requires_api_key": False,
        "description": "เสียงหญิงไทยโทนสุภาพ น่าเชื่อถือ เหมาะกับของใช้/สุขภาพ",
    },
    {
        "id": "th-TH-NiwatNeural",
        "label": "Niwat (ชาย Edge AI • ชัดเจน เร็วมาก)",
        "gender": "male",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงชายธรรมชาติจาก Microsoft Edge ตอบสนองไว (~1 วินาที)",
    },
    {
        "id": "th-TH-NiwatNeural#energetic",
        "label": "Niwat กระฉับกระเฉง (ชาย Edge AI • โทนวัยรุ่น)",
        "gender": "male",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงชายโทนกระฉับกระเฉง เหมาะกับโปรโมชัน/แกดเจ็ต",
    },
    {
        "id": "th-TH-NiwatNeural#deep",
        "label": "Niwat พรีเมียม (ชาย Edge AI • ทุ้มหนักแน่น)",
        "gender": "male",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงชายทุ้มลึก จริงจัง น่าเชื่อถือ",
    },
    {
        "id": "th-TH-PremwadeeNeural",
        "label": "Premwadee (หญิง Edge AI • มี Auto-Fallback)",
        "gender": "female",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงหญิง Edge AI (ถ้าเซิร์ฟเวอร์ Microsoft ช้า/ค้าง จะสลับเป็น Google หญิงไทยให้ทันที)",
    },
    {
        "id": "th-TH-PremwadeeNeural#bright",
        "label": "Premwadee สดใส (หญิง Edge AI • โทนสูง)",
        "gender": "female",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงหญิง Edge AI โทนสดใส (มี Auto-Fallback ไม่ค้าง)",
    },
    {
        "id": "th-TH-PremwadeeNeural#calm",
        "label": "Premwadee สุขุม (หญิง Edge AI • โทนทุ้ม)",
        "gender": "female",
        "provider": "edge_tts",
        "requires_api_key": False,
        "description": "เสียงหญิง Edge AI โทนนุ่มสุขุม (มี Auto-Fallback ไม่ค้าง)",
    },
    {
        "id": "gemini-tts:Aoede",
        "label": "Aoede (หญิง Gemini AI • นุ่มละมุน ธรรมชาติ)",
        "gender": "female",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS น้ำเสียงธรรมชาติสูง (ต้องใช้ GEMINI_API_KEY)",
    },
    {
        "id": "gemini-tts:Kore",
        "label": "Kore (หญิง Gemini AI • มั่นใจ ชัดเจน)",
        "gender": "female",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS น้ำเสียงชัดเจนแบบนักรีวิว (ต้องใช้ GEMINI_API_KEY)",
    },
    {
        "id": "gemini-tts:Leda",
        "label": "Leda (หญิง Gemini AI • สดใส เป็นกันเอง)",
        "gender": "female",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS น้ำเสียงเป็นกันเอง สนุกสนาน",
    },
    {
        "id": "gemini-tts:Zephyr",
        "label": "Zephyr (หญิง Gemini AI • คล่องแคล่ว พลังบวก)",
        "gender": "female",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS จังหวะกระชับ เหมาะกับคลิปสั้น",
    },
    {
        "id": "gemini-tts:Puck",
        "label": "Puck (ชาย Gemini AI • สนุกสนาน วัยรุ่น)",
        "gender": "male",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS เสียงชายพลังบวก เป็นธรรมชาติ",
    },
    {
        "id": "gemini-tts:Charon",
        "label": "Charon (ชาย Gemini AI • สุขุม น่าเชื่อถือ)",
        "gender": "male",
        "provider": "gemini_tts",
        "requires_api_key": True,
        "description": "Gemini 2.5 Flash TTS เสียงชายลึก สุขุม รีวิวสเปก",
    },
]

SUPPORTED_THAI_VOICES = {v["id"]: v["label"] for v in THAI_VOICE_CATALOG}

_EDGE_VOICE_VARIANT_MAP: dict[str, tuple[str, str]] = {
    "th-TH-PremwadeeNeural": ("th-TH-PremwadeeNeural", "+0Hz"),
    "th-TH-PremwadeeNeural#bright": ("th-TH-PremwadeeNeural", "+8Hz"),
    "th-TH-PremwadeeNeural#calm": ("th-TH-PremwadeeNeural", "-6Hz"),
    "th-TH-NiwatNeural": ("th-TH-NiwatNeural", "+0Hz"),
    "th-TH-NiwatNeural#energetic": ("th-TH-NiwatNeural", "+6Hz"),
    "th-TH-NiwatNeural#deep": ("th-TH-NiwatNeural", "-8Hz"),
}


def list_thai_voices() -> list[dict[str, Any]]:
    return THAI_VOICE_CATALOG


def _tokenize_thai_safe(text: str) -> list[str]:
    if not text:
        return []
    try:
        from pythainlp.tokenize import word_tokenize

        tokens = word_tokenize(text, engine="newmm", keep_whitespace=True)
        return [t for t in tokens if t]
    except Exception:
        return text.split()


def _split_long_thai_segment(segment: str, max_len: int = 65) -> list[str]:
    clean = re.sub(r"[ \t]+", " ", (segment or "").strip())
    if not clean:
        return []
    if len(clean) <= max_len:
        return [clean]

    tokens = _tokenize_thai_safe(clean)
    parts: list[str] = []
    curr = ""
    for tok in tokens:
        if curr and len(curr) + len(tok) > max_len:
            trimmed = curr.strip()
            if trimmed:
                parts.append(trimmed)
            curr = tok.lstrip()
        else:
            curr += tok
    if curr.strip():
        parts.append(curr.strip())
    return parts or [clean]


def _split_text_to_sentences(raw_text: str, shot_number: Optional[int] = None) -> list[dict[str, Any]]:
    """Split Thai script block into editable sentence items without broken word spacing."""
    if not raw_text or not raw_text.strip():
        return []

    sentences: list[dict[str, Any]] = []
    lines = [l.strip() for l in raw_text.replace("\r\n", "\n").split("\n") if l.strip()]
    for line in lines:
        # Normalize awkward multiple spaces before sentence splitting
        normalized = re.sub(r"[ \t]{2,}", " ", line).strip()
        # Split on sentence-ending punctuation first
        rough_chunks = re.split(r"(?<=[.!?])\s+", normalized)
        for chunk in rough_chunks:
            chunk = chunk.strip()
            if not chunk:
                continue
            try:
                from pythainlp.tokenize import sent_tokenize

                sub_sents = [s.strip() for s in sent_tokenize(chunk) if s and s.strip()]
            except Exception:
                sub_sents = [chunk]

            # If sent_tokenize kept a very long sentence together, break cleanly on word boundaries
            for sub in sub_sents:
                if len(sub) > 72:
                    for piece in _split_long_thai_segment(sub, max_len=65):
                        sentences.append({
                            "text": piece,
                            "pause_sec": 0.3,
                            "shot_number": shot_number,
                        })
                else:
                    sentences.append({
                        "text": sub,
                        "pause_sec": 0.3,
                        "shot_number": shot_number,
                    })
    return sentences


def prepare_tts_sentences(
    project: Project,
    shot_mode: str = "3shot",
) -> list[dict[str, Any]]:
    """Extract storyboard / custom script into clean editable Thai sentences."""
    if shot_mode != "custom":
        raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
        if raw_board:
            try:
                shots = json.loads(raw_board)
                all_sents: list[dict[str, Any]] = []
                for idx, s in enumerate(shots, start=1):
                    line = str(s.get("thai_script_line") or "").strip()
                    if not line:
                        continue
                    shot_num = int(s.get("shot_number") or idx)
                    all_sents.extend(_split_text_to_sentences(line, shot_number=shot_num))
                if all_sents:
                    return all_sents
            except Exception:
                pass

    return _split_text_to_sentences(project.custom_script or "", shot_number=None)


def _format_srt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms_total, 3600 * 1000)
    minutes, rem = divmod(rem, 60 * 1000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def _build_proportional_word_events(
    text: str,
    total_duration_sec: float,
) -> list[dict[str, Any]]:
    tokens = [t for t in _tokenize_thai_safe(text.strip()) if t.strip()]
    if not tokens:
        return []
    total_dur = max(0.35, total_duration_sec)
    total_chars = max(1, sum(len(t) for t in tokens))
    cursor = 0.0
    events: list[dict[str, Any]] = []
    for tok in tokens:
        tok_dur = max(0.06, total_dur * (len(tok) / total_chars))
        events.append({"text": tok, "start": cursor, "end": cursor + tok_dur})
        cursor += tok_dur
    # Scale end to match actual clip duration accurately
    if cursor > 0:
        ratio = total_dur / cursor
        for ev in events:
            ev["start"] *= ratio
            ev["end"] *= ratio
    return events


def _build_srt_from_word_events(
    word_events: list[dict[str, Any]],
    fallback_text: str,
) -> str:
    """Convert WordBoundary events into clean Thai SRT cues without splitting mid-word."""
    expanded_words: list[dict[str, Any]] = []

    for ev in word_events:
        txt = str(ev.get("text") or "").strip()
        start = float(ev.get("start") or 0.0)
        end = float(ev.get("end") or (start + 0.3))
        if not txt:
            continue

        if len(txt) > 12 and " " not in txt:
            sub_tokens = [t for t in _tokenize_thai_safe(txt) if t.strip()]
            if len(sub_tokens) > 1:
                total_chars = max(1, sum(len(t) for t in sub_tokens))
                dur = max(0.2, end - start)
                cursor = start
                for tok in sub_tokens:
                    tok_dur = dur * (len(tok) / total_chars)
                    expanded_words.append({
                        "text": tok,
                        "start": cursor,
                        "end": cursor + tok_dur,
                    })
                    cursor += tok_dur
                continue

        expanded_words.append({"text": txt, "start": start, "end": max(start + 0.08, end)})

    if not expanded_words and fallback_text.strip():
        expanded_words = _build_proportional_word_events(fallback_text, max(1.0, len(fallback_text) * 0.08))

    if not expanded_words:
        return ""

    cues: list[dict[str, Any]] = []
    curr_tokens: list[str] = []
    curr_start: float = expanded_words[0]["start"]
    curr_end: float = expanded_words[0]["end"]

    def flush_cue():
        nonlocal curr_tokens
        if not curr_tokens:
            return
        line = "".join(curr_tokens).strip()
        if line:
            cues.append({
                "start": curr_start,
                "end": max(curr_start + 0.35, curr_end),
                "text": line,
            })
        curr_tokens = []

    for idx, w in enumerate(expanded_words):
        tok = w["text"]
        gap = w["start"] - curr_end if curr_tokens else 0.0
        projected_text = "".join(curr_tokens) + tok
        projected_len = len(projected_text.strip())
        projected_dur = w["end"] - curr_start

        if curr_tokens and (
            gap > 0.25
            or projected_len > 26
            or projected_dur > 3.2
        ):
            flush_cue()
            curr_start = w["start"]

        if not curr_tokens:
            curr_start = w["start"]
        curr_tokens.append(tok)
        curr_end = w["end"]

        if tok.endswith((".", "!", "?", "ครับ", "ค่ะ")) and len("".join(curr_tokens)) >= 14:
            flush_cue()
            if idx + 1 < len(expanded_words):
                curr_start = expanded_words[idx + 1]["start"]

    flush_cue()

    srt_blocks: list[str] = []
    for i, cue in enumerate(cues, start=1):
        start_ts = _format_srt_timestamp(cue["start"])
        end_ts = _format_srt_timestamp(cue["end"])
        srt_blocks.append(f"{i}\n{start_ts} --> {end_ts}\n{cue['text']}\n")

    return "\n".join(srt_blocks)


def _rate_to_tempo(rate: str) -> float:
    m = re.match(r"([+-]?\d+)\s*%", (rate or "").strip())
    if not m:
        return 1.10
    pct = int(m.group(1))
    return max(0.65, min(1.5, 1.0 + pct / 100.0))


def _normalize_audio_with_ffmpeg(
    ffmpeg_exe: str,
    input_path: Path,
    output_path: Path,
    tempo: float = 1.0,
    pitch_factor: float = 1.0,
    raw_pcm_24k: bool = False,
) -> float:
    """Transcode/speed-adjust chunk to uniform 44.1kHz stereo MP3 and return duration."""
    filters: list[str] = ["aresample=44100"]
    if abs(pitch_factor - 1.0) > 0.005:
        new_rate = int(round(44100 * pitch_factor))
        filters.append(f"asetrate={new_rate}")
        filters.append("aresample=44100")
        effective_tempo = max(0.6, min(1.8, tempo / pitch_factor))
    else:
        effective_tempo = tempo

    if abs(effective_tempo - 1.0) > 0.01:
        filters.append(f"atempo={effective_tempo:.4f}")

    cmd = [ffmpeg_exe, "-y"]
    if raw_pcm_24k:
        cmd.extend(["-f", "s16le", "-ar", "24000", "-ac", "1"])
    cmd.extend([
        "-i", str(input_path),
        "-af", ",".join(filters),
        "-ac", "2",
        "-ar", "44100",
        "-c:a", "libmp3lame",
        "-b:a", "192k",
        str(output_path),
    ])
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
    if res.returncode != 0 or not output_path.exists():
        raise RuntimeError(f"FFmpeg audio normalize error: {(res.stderr or '')[-400:]}")
    dur, _ = _probe_media(ffmpeg_exe, output_path)
    return max(0.25, dur)


class TTSProvider(ABC):
    """Extensible TTS interface."""

    @abstractmethod
    async def synthesize_segment(
        self,
        text: str,
        voice: str,
        rate: str,
        output_mp3_path: Path,
    ) -> tuple[float, list[dict[str, Any]]]:
        """Synthesize one text segment to MP3 and return (duration_sec, word_events)."""

    async def synthesize(
        self,
        text: str,
        voice: str,
        rate: str,
        output_mp3_path: Path,
    ) -> str:
        _, events = await self.synthesize_segment(text, voice, rate, output_mp3_path)
        return _build_srt_from_word_events(events, fallback_text=text)


class EdgeTTSProvider(TTSProvider):
    def __init__(self, timeout_sec: float = 9.0, max_attempts: int = 2):
        self.timeout_sec = timeout_sec
        self.max_attempts = max_attempts

    async def _attempt_stream(
        self,
        text: str,
        base_voice: str,
        rate: str,
        pitch: str,
    ) -> tuple[bytes, list[dict[str, Any]]]:
        communicate = edge_tts.Communicate(
            text=text,
            voice=base_voice,
            rate=rate,
            pitch=pitch,
            boundary="WordBoundary",
        )
        audio_chunks: list[bytes] = []
        word_events: list[dict[str, Any]] = []

        async def _consume():
            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    data = chunk.get("data")
                    if data:
                        audio_chunks.append(data)
                elif ctype == "WordBoundary":
                    offset_ticks = float(chunk.get("offset") or 0)
                    dur_ticks = float(chunk.get("duration") or 0)
                    start_sec = offset_ticks / 10_000_000.0
                    end_sec = start_sec + (dur_ticks / 10_000_000.0)
                    word_events.append({
                        "text": chunk.get("text") or "",
                        "start": start_sec,
                        "end": end_sec,
                    })

        await asyncio.wait_for(_consume(), timeout=self.timeout_sec)
        if not audio_chunks:
            raise ValueError("edge-tts ไม่ได้ส่งข้อมูลเสียงกลับมา")
        return b"".join(audio_chunks), word_events

    async def synthesize_segment(
        self,
        text: str,
        voice: str,
        rate: str,
        output_mp3_path: Path,
    ) -> tuple[float, list[dict[str, Any]]]:
        base_voice, pitch = _EDGE_VOICE_VARIANT_MAP.get(voice, (voice, "+0Hz"))
        last_err: Optional[Exception] = None
        for attempt in range(1, self.max_attempts + 1):
            try:
                audio_bytes, word_events = await self._attempt_stream(
                    text=text,
                    base_voice=base_voice,
                    rate=rate,
                    pitch=pitch,
                )
                output_mp3_path.parent.mkdir(parents=True, exist_ok=True)
                raw_path = output_mp3_path.with_suffix(".raw.mp3")
                raw_path.write_bytes(audio_bytes)
                ffmpeg_exe = get_ffmpeg_exe()
                dur = _normalize_audio_with_ffmpeg(
                    ffmpeg_exe=ffmpeg_exe,
                    input_path=raw_path,
                    output_path=output_mp3_path,
                    tempo=1.0,
                    pitch_factor=1.0,
                )
                raw_path.unlink(missing_ok=True)
                if not word_events:
                    word_events = _build_proportional_word_events(text, dur)
                return dur, word_events
            except Exception as exc:
                last_err = exc
                print(
                    f"[Phase3][EdgeTTS] attempt {attempt}/{self.max_attempts} failed ({base_voice}): {exc}",
                    flush=True,
                )
                if attempt < self.max_attempts:
                    await asyncio.sleep(0.35)
        raise RuntimeError(f"Edge TTS ({base_voice}) ตอบสนองช้าหรือขาดการเชื่อมต่อ: {last_err}")


class GoogleTranslateTTSProvider(TTSProvider):
    """Fast, reliable free Thai female TTS via Google Translate endpoint + FFmpeg rate/pitch control."""

    async def synthesize_segment(
        self,
        text: str,
        voice: str,
        rate: str,
        output_mp3_path: Path,
    ) -> tuple[float, list[dict[str, Any]]]:
        output_mp3_path.parent.mkdir(parents=True, exist_ok=True)
        ffmpeg_exe = get_ffmpeg_exe()
        sub_chunks = _split_long_thai_segment(text, max_len=165) or [text]
        raw_parts: list[Path] = []

        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            for idx, piece in enumerate(sub_chunks):
                q = urllib.parse.quote(piece)
                url = f"https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=th&q={q}"
                resp = await client.get(url, headers={"User-Agent": "Mozilla/5.0"})
                if resp.status_code != 200 or len(resp.content) < 200:
                    raise RuntimeError(f"Google TTS HTTP {resp.status_code}")
                p = output_mp3_path.with_name(f"{output_mp3_path.stem}_part_{idx}.mp3")
                p.write_bytes(resp.content)
                raw_parts.append(p)

        merged_raw = output_mp3_path.with_suffix(".raw.mp3")
        if len(raw_parts) == 1:
            shutil.move(str(raw_parts[0]), str(merged_raw))
        else:
            cmd = [ffmpeg_exe, "-y"]
            for rp in raw_parts:
                cmd.extend(["-i", str(rp)])
            concat_in = "".join(f"[{i}:a]" for i in range(len(raw_parts)))
            cmd.extend([
                "-filter_complex",
                f"{concat_in}concat=n={len(raw_parts)}:v=0:a=1[outa]",
                "-map", "[outa]",
                "-c:a", "libmp3lame",
                "-b:a", "192k",
                str(merged_raw),
            ])
            res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
            for rp in raw_parts:
                rp.unlink(missing_ok=True)
            if res.returncode != 0:
                raise RuntimeError(f"FFmpeg concat part error: {(res.stderr or '')[-300:]}")

        pitch_factor = 1.0
        if voice == "google-th-female-sweet":
            pitch_factor = 1.06
        elif voice == "google-th-female-calm":
            pitch_factor = 0.95

        tempo = _rate_to_tempo(rate)
        dur = _normalize_audio_with_ffmpeg(
            ffmpeg_exe=ffmpeg_exe,
            input_path=merged_raw,
            output_path=output_mp3_path,
            tempo=tempo,
            pitch_factor=pitch_factor,
        )
        merged_raw.unlink(missing_ok=True)
        events = _build_proportional_word_events(text, dur)
        return dur, events


class GeminiTTSProvider(TTSProvider):
    """Studio-quality Gemini 2.5 Flash Preview TTS provider (requires GEMINI_API_KEY)."""

    def __init__(self, db: Optional[Session] = None):
        self.db = db

    async def synthesize_segment(
        self,
        text: str,
        voice: str,
        rate: str,
        output_mp3_path: Path,
    ) -> tuple[float, list[dict[str, Any]]]:
        import base64

        api_key = get_gemini_api_key(self.db)
        if not api_key:
            raise ValueError(
                "เสียงกลุ่ม Gemini AI ต้องใส่ GEMINI_API_KEY ก่อน (เปิดที่ 'ตั้งค่า API & โหมดทำงาน' หรือเลือกเสียง Google หญิงไทย / Niwat ที่ใช้ได้ฟรีแทน)"
            )

        voice_name = voice.split(":", 1)[1] if ":" in voice else "Aoede"

        def _call_sync() -> tuple[bytes, str]:
            # Gemini TTS speech_config requires v1beta in google-genai 3.x (default is v1)
            client = get_genai_client(self.db, api_version="v1beta")
            resp = client.models.generate_content(
                model="gemini-2.5-flash-preview-tts",
                contents=f"อ่านออกเสียงภาษาไทยประโยคนี้อย่างเป็นธรรมชาติ ชัดเจน น้ำเสียงเหมาะกับคลิปสั้น:\n{text}",
                config=types.GenerateContentConfig(
                    response_modalities=["AUDIO"],
                    speech_config=types.SpeechConfig(
                        voice_config=types.VoiceConfig(
                            prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                voice_name=voice_name,
                            )
                        )
                    ),
                ),
            )
            candidates = getattr(resp, "candidates", None) or []
            for cand in candidates:
                content = getattr(cand, "content", None)
                parts = getattr(content, "parts", None) or []
                for part in parts:
                    inline = getattr(part, "inline_data", None)
                    if inline and getattr(inline, "data", None):
                        raw = inline.data
                        if isinstance(raw, str):
                            raw = base64.b64decode(raw)
                        return bytes(raw), str(getattr(inline, "mime_type", "") or "")
            raise ValueError("Gemini TTS ไม่ได้ส่งข้อมูลเสียงกลับมา")

        try:
            audio_bytes, mime_type = await asyncio.to_thread(_call_sync)
        except Exception as exc:
            raise classify_gemini_error(exc, step="tts")

        output_mp3_path.parent.mkdir(parents=True, exist_ok=True)
        low_mime = mime_type.lower()
        is_raw_pcm = (not low_mime) or ("pcm" in low_mime) or ("l16" in low_mime)
        raw_ext = ".pcm" if is_raw_pcm else (".wav" if "wav" in low_mime else ".mp3")
        raw_path = output_mp3_path.with_suffix(raw_ext)
        raw_path.write_bytes(audio_bytes)
        ffmpeg_exe = get_ffmpeg_exe()
        tempo = _rate_to_tempo(rate)
        dur = _normalize_audio_with_ffmpeg(
            ffmpeg_exe=ffmpeg_exe,
            input_path=raw_path,
            output_path=output_mp3_path,
            tempo=tempo,
            pitch_factor=1.0,
            raw_pcm_24k=is_raw_pcm,
        )
        raw_path.unlink(missing_ok=True)
        events = _build_proportional_word_events(text, dur)
        return dur, events


def resolve_project_script_text(
    project: Project,
    shot_mode: str = "3shot",
    script_override: Optional[str] = None,
) -> str:
    if script_override and script_override.strip():
        return script_override.strip()

    if shot_mode == "custom":
        return (project.custom_script or "").strip()

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    if raw_board:
        try:
            shots = json.loads(raw_board)
            lines = [str(s.get("thai_script_line") or "").strip() for s in shots]
            joined = "\n".join([l for l in lines if l])
            if joined:
                return joined
        except Exception:
            pass

    return (project.custom_script or "").strip()


def save_srt_utf8_bom(srt_path: Path, srt_content: str) -> None:
    srt_path.parent.mkdir(parents=True, exist_ok=True)
    srt_path.write_text(srt_content or "", encoding="utf-8-sig")


def _stitch_audio_segments_ffmpeg(
    ffmpeg_exe: str,
    segment_specs: list[tuple[Path, float]],
    output_mp3_path: Path,
) -> None:
    """Concatenate synthesized MP3 segments with exact silence pauses between them."""
    if len(segment_specs) == 1:
        shutil.copy2(segment_specs[0][0], output_mp3_path)
        return

    cmd = [ffmpeg_exe, "-y"]
    filter_parts: list[str] = []
    concat_inputs: list[str] = []

    for idx, (seg_path, _) in enumerate(segment_specs):
        cmd.extend(["-i", str(seg_path)])
        concat_inputs.append(f"[{idx}:a]")
        if idx < len(segment_specs) - 1:
            pause = max(0.0, min(2.0, float(segment_specs[idx][1])))
            if pause >= 0.02:
                sil_label = f"sil{idx}"
                filter_parts.append(
                    f"anullsrc=channel_layout=stereo:sample_rate=44100:d={pause:.3f}[{sil_label}]"
                )
                concat_inputs.append(f"[{sil_label}]")

    n_items = len(concat_inputs)
    filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_items}:v=0:a=1[outa]")

    cmd.extend([
        "-filter_complex",
        ";".join(filter_parts),
        "-map", "[outa]",
        "-c:a", "libmp3lame",
        "-b:a", "192k",
        str(output_mp3_path),
    ])
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
    if res.returncode != 0 or not output_mp3_path.exists():
        raise RuntimeError(f"FFmpeg stitch voiceover failed: {(res.stderr or '')[-400:]}")


async def generate_project_tts_and_srt(
    db: Session,
    project: Project,
    shot_mode: str = "3shot",
    voice: Optional[str] = None,
    rate: Optional[str] = None,
    script_override: Optional[str] = None,
    sentences: Optional[list[dict[str, Any]]] = None,
    provider: Optional[TTSProvider] = None,
) -> dict[str, Any]:
    raw_voice = (voice or settings.EDGE_TTS_VOICE or "google-th-female").strip()
    if raw_voice == "th-TH-AcharaNeural":
        chosen_voice = "google-th-female-sweet"
    elif raw_voice in SUPPORTED_THAI_VOICES:
        chosen_voice = raw_voice
    else:
        chosen_voice = "google-th-female"

    chosen_rate = (rate or settings.EDGE_TTS_RATE or "+10%").strip()
    if not chosen_rate.endswith("%"):
        chosen_rate = "+10%"

    sentence_list: list[dict[str, Any]] = []
    if sentences:
        for item in sentences:
            txt = str(item.get("text") if isinstance(item, dict) else getattr(item, "text", "") or "").strip()
            pause = float(item.get("pause_sec") if isinstance(item, dict) else getattr(item, "pause_sec", 0.3) or 0.3)
            if txt:
                sentence_list.append({"text": txt, "pause_sec": max(0.0, min(2.0, pause))})

    if not sentence_list:
        text = resolve_project_script_text(project, shot_mode=shot_mode, script_override=script_override)
        if not text:
            raise ValueError(
                "ไม่มีบทพากย์ภาษาไทยสำหรับสร้างเสียง — กรุณากด 'ดึงบทพากย์มาแก้ไขเป็นประโยคๆ' หรือกรอกบทพูดก่อน"
            )
        sentence_list = _split_text_to_sentences(text)

    if not sentence_list:
        raise ValueError("บทพากย์ว่างเปล่า กรุณาพิมพ์อย่างน้อย 1 ประโยค")

    full_script_text = "\n".join(s["text"] for s in sentence_list)

    proj_folder_name, proj_dir = get_project_folder_info(project, db=db)
    proj_dir.mkdir(parents=True, exist_ok=True)
    mp3_path = proj_dir / "voiceover_th.mp3"
    srt_path = proj_dir / "subtitles_th.srt"

    if provider is not None:
        active_provider = provider
    elif chosen_voice.startswith("google-th-female"):
        active_provider = GoogleTranslateTTSProvider()
    elif chosen_voice.startswith("gemini-tts:"):
        active_provider = GeminiTTSProvider(db=db)
    else:
        active_provider = EdgeTTSProvider()

    print(
        f"[Phase3][TTS] Project #{project.id}: synthesizing {len(sentence_list)} sentences (voice={chosen_voice}, rate={chosen_rate})",
        flush=True,
    )

    tts_notice: Optional[str] = None
    tmp_dir = Path(tempfile.mkdtemp(prefix=f"avs_tts_{project.id}_"))
    try:
        ffmpeg_exe = get_ffmpeg_exe()
        segment_specs: list[tuple[Path, float]] = []
        global_events: list[dict[str, Any]] = []
        cursor_sec = 0.0
        effective_voice = chosen_voice

        for idx, item in enumerate(sentence_list):
            seg_path = tmp_dir / f"sent_{idx:03d}.mp3"
            seg_text = item["text"]
            pause_sec = float(item.get("pause_sec", 0.3))
            try:
                dur_sec, local_events = await active_provider.synthesize_segment(
                    text=seg_text,
                    voice=effective_voice,
                    rate=chosen_rate,
                    output_mp3_path=seg_path,
                )
            except InsufficientCreditsOrQuotaError:
                raise
            except ValueError:
                raise
            except Exception as exc:
                # Auto-fallback from flaky Edge TTS (especially PremwadeeNeural 1006/timeout) to fast Google Female
                if isinstance(active_provider, EdgeTTSProvider) and provider is None:
                    print(
                        f"[Phase3][TTS] Edge TTS failed ({exc}), auto-switching to google-th-female",
                        flush=True,
                    )
                    active_provider = GoogleTranslateTTSProvider()
                    effective_voice = "google-th-female" if "Premwadee" in chosen_voice else "google-th-female-calm"
                    tts_notice = (
                        "เซิร์ฟเวอร์เสียง Edge TTS (Premwadee) ตอบสนองช้าหรือขาดการเชื่อมต่อ "
                        "ระบบจึงสลับมาใช้เสียง Google หญิงไทยให้อัตโนมัติเพื่อไม่ให้ค้าง"
                    )
                    dur_sec, local_events = await active_provider.synthesize_segment(
                        text=seg_text,
                        voice=effective_voice,
                        rate=chosen_rate,
                        output_mp3_path=seg_path,
                    )
                else:
                    raise

            for ev in local_events:
                global_events.append({
                    "text": ev["text"],
                    "start": cursor_sec + float(ev["start"]),
                    "end": cursor_sec + float(ev["end"]),
                })

            segment_specs.append((seg_path, pause_sec))
            cursor_sec += dur_sec + (pause_sec if idx < len(sentence_list) - 1 else 0.0)

        _stitch_audio_segments_ffmpeg(ffmpeg_exe, segment_specs, mp3_path)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    srt_text = _build_srt_from_word_events(global_events, fallback_text=full_script_text)
    save_srt_utf8_bom(srt_path, srt_text)

    project.audio_path = f"/storage/projects/{proj_folder_name}/voiceover_th.mp3"
    project.srt_content = srt_text
    db.commit()
    db.refresh(project)

    print(
        f"[Phase3][TTS] Project #{project.id}: saved MP3 ({mp3_path.stat().st_size} bytes) & UTF-8 BOM SRT ({len(sentence_list)} sentences)",
        flush=True,
    )

    return {
        "audio_path": project.audio_path,
        "srt_content": project.srt_content,
        "voice": effective_voice,
        "rate": chosen_rate,
        "script_text": full_script_text,
        "tts_notice": tts_notice,
    }
