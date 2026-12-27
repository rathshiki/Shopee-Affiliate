import asyncio
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Optional

import imageio_ffmpeg
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR, resolve_asset_path, settings
from backend.models import ProductAsset, Project
from backend.services.storage_paths import get_project_folder_info


def resolve_headline_platform_tag(headline_style: Optional[dict[str, Any]]) -> str:
    """Map headline horizontal margin preset to target platform label for output filenames."""
    margin_r = 70
    if headline_style and headline_style.get("margin_r") is not None:
        try:
            margin_r = int(headline_style.get("margin_r"))
        except (TypeError, ValueError):
            margin_r = 70
    return "Shopee" if margin_r > 100 else "FB IG Tiktok"


def sanitize_video_product_name(name: str, max_len: int = 50) -> str:
    """Sanitize product name for safe cross-platform filenames and unencoded storage URLs."""
    cleaned = re.sub(r'[\\/:*?"<>|%#?&]+', "", name or "product")
    cleaned = re.sub(r"\s+", " ", cleaned.strip())
    cleaned = cleaned.strip("._ ") or "product"
    return cleaned[:max_len].strip("._ ") or "product"


def build_final_video_filename(
    project: Project,
    shot_mode: str,
    headline_style: Optional[dict[str, Any]],
) -> tuple[str, str]:
    """Build `<product_name> - <FB IG Tiktok|Shopee> - <shot_mode>_9x16.mp4` and return (filename, platform_tag)."""
    raw_name = (
        project.product.title
        if project.product and project.product.title
        else project.name
    ) or f"project_{project.id}"
    product_label = sanitize_video_product_name(raw_name, max_len=50)
    platform_tag = resolve_headline_platform_tag(headline_style)
    return f"{product_label} - {platform_tag} - {shot_mode}_9x16.mp4", platform_tag


def get_ffmpeg_exe() -> str:
    try:
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    sys_ffmpeg = shutil.which("ffmpeg")
    if sys_ffmpeg:
        return sys_ffmpeg
    raise RuntimeError("ไม่พบ FFmpeg binary (กรุณาติดตั้ง imageio-ffmpeg)")


def _probe_media(ffmpeg_exe: str, path: Path) -> tuple[float, bool]:
    """Return (duration_sec, has_audio) by inspecting ffmpeg -i stderr."""
    res = subprocess.run(
        [ffmpeg_exe, "-i", str(path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    stderr = res.stderr or ""
    dur = 0.0
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if m:
        dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    has_audio = bool(re.search(r"Stream\s+#0:\d+.*Audio:", stderr))
    return dur, has_audio


def _format_ass_time(seconds: float) -> str:
    cs_total = max(0, int(round(seconds * 100)))
    hours, rem = divmod(cs_total, 3600 * 100)
    minutes, rem = divmod(rem, 60 * 100)
    secs, cs = divmod(rem, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cs:02d}"


def _parse_srt_timestamp(ts: str) -> float:
    m = re.match(r"(\d+):(\d+):(\d+)[,.](\d+)", ts.strip())
    if not m:
        return 0.0
    h, mnt, s, ms = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
    return h * 3600 + mnt * 60 + s + (ms / 1000.0)


def _parse_srt_cues(srt_content: str) -> list[dict[str, Any]]:
    cues: list[dict[str, Any]] = []
    if not srt_content or not srt_content.strip():
        return cues
    clean = srt_content.lstrip("\ufeff").strip()
    blocks = re.split(r"\r?\n\r?\n+", clean)
    for block in blocks:
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        if len(lines) < 2:
            continue
        ts_idx = 0 if "-->" in lines[0] else 1
        if ts_idx >= len(lines) or "-->" not in lines[ts_idx]:
            continue
        parts = lines[ts_idx].split("-->")
        start = _parse_srt_timestamp(parts[0])
        end = _parse_srt_timestamp(parts[1])
        text = " ".join(lines[ts_idx + 1 :]).strip()
        if text and end > start:
            cues.append({"start": start, "end": end, "text": text})
    return cues


def _escape_ass_text(text: str) -> str:
    return (
        (text or "")
        .replace("\\", "\\\\")
        .replace("{", "\\{")
        .replace("}", "\\}")
        .replace("\r\n", "\\N")
        .replace("\n", "\\N")
    )


def _hex_to_ass_color(hex_color: Optional[str], alpha_hex: str = "00") -> str:
    """Convert #RRGGBB hex string into ASS &HAABBGGRR format."""
    raw = (hex_color or "#FFFFFF").strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(c * 2 for c in raw)
    if len(raw) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", raw):
        raw = "FFFFFF"
    rr, gg, bb = raw[0:2].upper(), raw[2:4].upper(), raw[4:6].upper()
    return f"&H{alpha_hex}{bb}{gg}{rr}"


def _copy_all_thai_fonts(fonts_dir: Path) -> str:
    """Copy all bundled Thai fonts into work fonts_dir so any chosen font family renders properly."""
    fonts_dir.mkdir(parents=True, exist_ok=True)
    src_dir = ROOT_DIR / "backend" / "assets" / "fonts"
    copied_any = False
    if src_dir.exists():
        for f in src_dir.iterdir():
            if f.is_file() and f.suffix.lower() in (".ttf", ".otf"):
                shutil.copy2(f, fonts_dir / f.name)
                copied_any = True

    if copied_any:
        return "Kanit"

    for win_font, family in [
        (Path("C:/Windows/Fonts/leelauib.ttf"), "Leelawadee UI"),
        (Path("C:/Windows/Fonts/tahomabd.ttf"), "Tahoma"),
        (Path("C:/Windows/Fonts/tahoma.ttf"), "Tahoma"),
    ]:
        if win_font.exists():
            shutil.copy2(win_font, fonts_dir / win_font.name)
            return family

    return "Arial"


# libass scales Fontsize by font WinAscent+WinDescent rather than CSS em-square.
# Measured ratio (CSS/PIL em-size -> libass Fontsize) per bundled font so rendered MP4 matches Live 9:16 Preview 1:1.
ASS_FONT_SCALE_FACTORS: dict[str, float] = {
    "Google Sans": 2.623,
    "Kanit": 1.593,
    "Prompt": 1.528,
    "Noto Sans Thai": 1.576,
    "Mitr": 1.553,
    "Chakra Petch": 1.843,
    "Anuphan": 1.480,
    "IBM Plex Sans Thai": 1.682,
    "Noto Sans Thai Looped": 1.781,
    "Sarabun": 1.856,
    "Bai Jamjuree": 1.792,
    "Mali": 2.153,
    "Sriracha": 1.767,
    "Itim": 1.214,
    "Krub": 1.768,
    "Athiti": 1.627,
    "Charmonman": 2.571,
}


def _scale_css_fontsize_for_ass(font_family: str, css_font_size: int) -> int:
    factor = ASS_FONT_SCALE_FACTORS.get(font_family, 1.55)
    return max(24, min(420, int(round(css_font_size * factor))))


def _build_ass_style_line(
    name: str,
    cfg: dict[str, Any],
    default_font: str,
    margin_l: int = 70,
    margin_r: int = 200,
) -> str:
    font_family = str(cfg.get("font_family") or default_font)
    raw_css_size = max(20, min(140, int(cfg.get("font_size") or 60)))
    font_size = _scale_css_fontsize_for_ass(font_family, raw_css_size)
    primary = _hex_to_ass_color(cfg.get("text_color") or "#FFFFFF", "00")
    use_box = bool(cfg.get("use_box", False))
    outline_width = max(0.0, float(cfg.get("outline_width", 5.0)))
    shadow_depth = max(0.0, float(cfg.get("shadow_depth", 2.0)))
    alignment = int(cfg.get("alignment") or 2)
    margin_v = max(0, int(cfg.get("margin_v") or 300))
    eff_margin_l = max(0, int(cfg["margin_l"] if cfg.get("margin_l") is not None else margin_l))
    eff_margin_r = max(0, int(cfg["margin_r"] if cfg.get("margin_r") is not None else margin_r))

    if use_box:
        border_style = 3
        box_hex = cfg.get("bg_color") or cfg.get("outline_color") or "#000000"
        outline_col = _hex_to_ass_color(box_hex, "00")
        back_col = _hex_to_ass_color(box_hex, "40")
        ass_outline = max(8.0, outline_width + 6.0)
        ass_shadow = 0.0
    else:
        border_style = 1
        outline_col = _hex_to_ass_color(cfg.get("outline_color") or "#000000", "00")
        back_col = "&H99000000"
        ass_outline = outline_width
        ass_shadow = shadow_depth

    return (
        f"Style: {name},{font_family},{font_size},{primary},&H000000FF,{outline_col},{back_col},"
        f"-1,0,0,0,100,100,0,0,{border_style},{ass_outline:.1f},{ass_shadow:.1f},"
        f"{alignment},{eff_margin_l},{eff_margin_r},{margin_v},1"
    )


def _compute_headline_timings(
    shots: list[dict[str, Any]],
    effective_durs: list[float],
    total_duration: float,
    headline_mode: str = "per_shot",
    independent_headlines: Optional[list[dict[str, Any]]] = None,
) -> list[tuple[float, float, str]]:
    """Compute (start_sec, end_sec, text) intervals for Headline overlays."""
    clean_indep: list[tuple[str, Optional[float]]] = []
    if headline_mode == "independent" and independent_headlines:
        for item in independent_headlines:
            if not isinstance(item, dict):
                continue
            txt = str(item.get("text") or "").strip()
            if not txt:
                continue
            raw_d = item.get("duration_sec")
            d_val: Optional[float] = None
            if raw_d is not None:
                try:
                    parsed = float(raw_d)
                    if parsed > 0:
                        d_val = parsed
                except (TypeError, ValueError):
                    d_val = None
            clean_indep.append((txt, d_val))

    if headline_mode == "independent" and clean_indep:
        fixed_sum = sum(d for _, d in clean_indep if d is not None)
        auto_count = sum(1 for _, d in clean_indep if d is None)
        auto_dur = (
            max(1.0, (max(total_duration, fixed_sum + auto_count) - fixed_sum) / auto_count)
            if auto_count > 0
            else 0.0
        )
        timings: list[tuple[float, float, str]] = []
        cursor = 0.0
        for idx, (txt, d_opt) in enumerate(clean_indep):
            dur = d_opt if d_opt is not None else auto_dur
            t0 = cursor
            t1 = cursor + dur
            if idx == len(clean_indep) - 1 and auto_count > 0:
                t1 = max(t0 + 0.5, total_duration)
            if t0 >= total_duration and auto_count == 0:
                break
            timings.append((t0, min(t1, max(total_duration, t1)) if auto_count == 0 else t1, txt))
            cursor = t1
        return timings

    # Default: per-shot headlines
    timings = []
    cursor = 0.0
    for idx, s in enumerate(shots):
        dur = effective_durs[idx] if idx < len(effective_durs) else max(1.0, float(s.get("duration_sec") or 3.5))
        hl = str(s.get("on_screen_text_th") or "").strip()
        if hl:
            timings.append((cursor, cursor + dur, hl))
        cursor += dur
    return timings


def _resolve_effective_shot_durations(
    shots: list[dict[str, Any]],
    probed_video_durs: dict[int, float],
    vo_dur: float,
    include_voiceover: bool,
    sync_duration_to_voiceover: bool,
) -> tuple[list[float], float]:
    """Ensure total timeline covers full voiceover duration when sync_duration_to_voiceover=True."""
    eff = [max(1.0, float(s.get("duration_sec") or 3.5)) for s in shots]
    if not eff:
        return eff, 0.0

    base_total = sum(eff)
    if include_voiceover and sync_duration_to_voiceover and vo_dur > 0:
        target_total = max(base_total, vo_dur + 0.35)
        deficit = target_total - base_total
        if deficit > 0.05:
            if len(eff) == 1:
                eff[0] += deficit
            else:
                # First utilize unused natural footage of uploaded clips before holding/looping
                for idx, s in enumerate(shots):
                    shot_num = int(s.get("shot_number") or (idx + 1))
                    src_dur = probed_video_durs.get(shot_num, 0.0)
                    slack = max(0.0, src_dur - eff[idx])
                    if slack > 0:
                        add = min(slack, deficit)
                        eff[idx] += add
                        deficit -= add
                        if deficit <= 0.01:
                            break
                if deficit > 0.05:
                    per_shot = deficit / len(eff)
                    for idx in range(len(eff)):
                        eff[idx] += per_shot

    return eff, sum(eff)


def build_ass_subtitle_file(
    ass_path: Path,
    fonts_dir: Path,
    shots: list[dict[str, Any]],
    srt_content: str,
    include_headline: bool,
    headline_position: str,
    include_subtitles: bool,
    headline_style: Optional[dict[str, Any]] = None,
    subtitle_style: Optional[dict[str, Any]] = None,
    effective_durs: Optional[list[float]] = None,
    total_duration: Optional[float] = None,
    headline_mode: str = "per_shot",
    independent_headlines: Optional[list[dict[str, Any]]] = None,
) -> bool:
    """Generate unified .ass file with customizable Headline & Subtitle styles on 1080x1920 PlayRes."""
    fallback_font = _copy_all_thai_fonts(fonts_dir)

    if headline_style is None:
        hl_align = 2 if headline_position == "bottom_mid" else 8
        hl_margin_v = 650 if headline_position == "bottom_mid" else 310
        headline_style = {
            "font_family": fallback_font,
            "font_size": 66,
            "text_color": "#FACC15",
            "outline_color": "#000000",
            "bg_color": "#000000",
            "use_box": False,
            "outline_width": 6.0,
            "shadow_depth": 3.0,
            "alignment": hl_align,
            "margin_v": hl_margin_v,
        }

    if subtitle_style is None:
        subtitle_style = {
            "font_family": fallback_font,
            "font_size": 52,
            "text_color": "#FFFFFF",
            "outline_color": "#000000",
            "bg_color": "#000000",
            "use_box": False,
            "outline_width": 5.0,
            "shadow_depth": 2.0,
            "alignment": 2,
            "margin_v": 510,
        }

    dialogues: list[str] = []

    durs = effective_durs or [max(1.0, float(s.get("duration_sec") or 3.5)) for s in shots]
    tot_dur = float(total_duration) if total_duration is not None else sum(durs)

    if include_headline:
        for h_start, h_end, h_txt in _compute_headline_timings(
            shots=shots,
            effective_durs=durs,
            total_duration=tot_dur,
            headline_mode=headline_mode,
            independent_headlines=independent_headlines,
        ):
            t0 = _format_ass_time(h_start)
            t1 = _format_ass_time(h_end)
            dialogues.append(f"Dialogue: 1,{t0},{t1},Headline,,0,0,0,,{_escape_ass_text(h_txt)}")

    if include_subtitles and srt_content:
        for cue in _parse_srt_cues(srt_content):
            t0 = _format_ass_time(cue["start"])
            t1 = _format_ass_time(cue["end"])
            dialogues.append(
                f"Dialogue: 0,{t0},{t1},Subtitle,,0,0,0,,{_escape_ass_text(cue['text'])}"
            )

    if not dialogues:
        return False

    hl_style_line = _build_ass_style_line("Headline", headline_style, fallback_font, margin_l=70, margin_r=70)
    sub_style_line = _build_ass_style_line("Subtitle", subtitle_style, fallback_font, margin_l=70, margin_r=200)

    ass_content = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        "PlayResX: 1080\n"
        "PlayResY: 1920\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"{hl_style_line}\n"
        f"{sub_style_line}\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
        + "\n".join(dialogues)
        + "\n"
    )

    ass_path.write_text(ass_content, encoding="utf-8-sig")
    return True


def _run_ffmpeg(ffmpeg_exe: str, args: list[str], cwd: Optional[Path] = None) -> None:
    cmd = [ffmpeg_exe, "-y", *args]
    res = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    if res.returncode != 0:
        tail = (res.stderr or "")[-1200:]
        raise RuntimeError(f"FFmpeg error (code {res.returncode}): {tail}")


def _assemble_video_sync(
    project_id: int,
    shot_mode: str,
    shots: list[dict[str, Any]],
    shot_videos: dict[int, Path],
    shot_keyframes: dict[int, Path],
    hero_fallback: Optional[Path],
    voiceover_path: Optional[Path],
    bgm_path: Optional[Path],
    bgm_volume: float,
    srt_content: str,
    include_headline: bool,
    headline_position: str,
    include_subtitles: bool,
    include_voiceover: bool,
    keep_original_audio: bool,
    original_audio_volume: float,
    output_mp4_path: Path,
    headline_style: Optional[dict[str, Any]] = None,
    subtitle_style: Optional[dict[str, Any]] = None,
    headline_mode: str = "per_shot",
    independent_headlines: Optional[list[dict[str, Any]]] = None,
    sync_duration_to_voiceover: bool = True,
) -> dict[str, Any]:
    ffmpeg_exe = get_ffmpeg_exe()
    work_dir = Path(tempfile.mkdtemp(prefix=f"avs_render_p{project_id}_"))

    try:
        probed_meta: dict[int, tuple[float, bool]] = {}
        probed_video_durs: dict[int, float] = {}
        for idx, shot in enumerate(shots, start=1):
            shot_num = int(shot.get("shot_number") or idx)
            vid_path = shot_videos.get(shot_num)
            if vid_path and vid_path.exists():
                src_dur, has_audio = _probe_media(ffmpeg_exe, vid_path)
                probed_meta[shot_num] = (src_dur, has_audio)
                probed_video_durs[shot_num] = src_dur

        vo_dur = 0.0
        if include_voiceover and voiceover_path and voiceover_path.exists():
            vo_dur, _ = _probe_media(ffmpeg_exe, voiceover_path)

        # If hero_fallback is missing from gallery/upload, fall back to first available keyframe
        if hero_fallback is None and shot_keyframes:
            hero_fallback = next(iter(shot_keyframes.values()))
        video_fallback = next(iter(shot_videos.values()), None)

        # Auto-detect single-clip continuous render (e.g. user uploaded 1 long video to Shot 1 without deleting Shot 2..N)
        render_shots = list(shots)
        if len(shots) > 1 and len(shot_videos) == 1:
            only_num, only_vid = next(iter(shot_videos.items()))
            other_has_keyframe = any(
                int(s.get("shot_number") or (i + 1)) != only_num
                and shot_keyframes.get(int(s.get("shot_number") or (i + 1))) is not None
                for i, s in enumerate(shots)
            )
            only_dur = probed_video_durs.get(only_num, 0.0)
            if not other_has_keyframe and (
                headline_mode == "independent"
                or hero_fallback is None
                or (only_dur >= 8.0 and (not include_voiceover or only_dur >= vo_dur - 2.0))
            ):
                base_sum = sum(max(1.0, float(s.get("duration_sec") or 3.5)) for s in shots)
                chosen_shot = next(
                    (
                        dict(s)
                        for i, s in enumerate(shots)
                        if int(s.get("shot_number") or (i + 1)) == only_num
                    ),
                    dict(shots[0]),
                )
                chosen_shot["duration_sec"] = max(base_sum, only_dur if only_dur > 0 else base_sum)
                render_shots = [chosen_shot]
                print(
                    f"[Phase4][Render] Project #{project_id}: auto-collapsed to 1 continuous clip (Shot {only_num}, src_dur={only_dur:.2f}s)",
                    flush=True,
                )

        effective_durs, total_duration = _resolve_effective_shot_durations(
            shots=render_shots,
            probed_video_durs=probed_video_durs,
            vo_dur=vo_dur,
            include_voiceover=include_voiceover,
            sync_duration_to_voiceover=sync_duration_to_voiceover,
        )

        norm_clips: list[Path] = []

        for idx, shot in enumerate(render_shots, start=1):
            shot_num = int(shot.get("shot_number") or idx)
            dur = effective_durs[idx - 1]
            clip_out = work_dir / f"norm_{idx:02d}.mp4"

            vid_path = shot_videos.get(shot_num)
            img_path = shot_keyframes.get(shot_num) or hero_fallback
            if (not vid_path or not vid_path.exists()) and (not img_path or not img_path.exists()):
                vid_path = video_fallback

            if vid_path and vid_path.exists():
                src_dur, has_audio = probed_meta.get(shot_num) or _probe_media(ffmpeg_exe, vid_path)
                vf = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1,format=yuv420p"
                vid_input_args: list[str] = []
                if src_dur > 0 and src_dur < dur:
                    gap = dur - src_dur
                    if gap > 1.5:
                        # Loop short clip cleanly when extended to fit a longer continuous voiceover
                        vid_input_args = ["-stream_loop", "-1"]
                    else:
                        pad_sec = max(0.1, gap + 0.1)
                        vf = f"{vf},tpad=stop_mode=clone:stop_duration={pad_sec:.2f}"

                if keep_original_audio and has_audio:
                    vol = max(0.0, min(1.5, float(original_audio_volume)))
                    _run_ffmpeg(
                        ffmpeg_exe,
                        [
                            *vid_input_args,
                            "-i", str(vid_path),
                            "-t", f"{dur:.3f}",
                            "-vf", vf,
                            "-af", f"volume={vol:.2f},aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur={dur:.3f}",
                            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                            "-c:a", "aac", "-ar", "44100", "-ac", "2",
                            str(clip_out),
                        ],
                    )
                else:
                    _run_ffmpeg(
                        ffmpeg_exe,
                        [
                            *vid_input_args,
                            "-i", str(vid_path),
                            "-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=44100:cl=stereo",
                            "-t", f"{dur:.3f}",
                            "-map", "0:v:0", "-map", "1:a:0",
                            "-vf", vf,
                            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                            "-c:a", "aac", "-ar", "44100", "-ac", "2",
                            str(clip_out),
                        ],
                    )
            elif img_path and img_path.exists():
                frames = max(30, int(round(dur * 30)))
                vf = (
                    "scale=1620:2880:force_original_aspect_ratio=increase,crop=1620:2880,"
                    f"zoompan=z='min(zoom+0.0010,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
                    f"d={frames}:s=1080x1920:fps=30,setsar=1,format=yuv420p"
                )
                _run_ffmpeg(
                    ffmpeg_exe,
                    [
                        "-loop", "1", "-i", str(img_path),
                        "-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=44100:cl=stereo",
                        "-t", f"{dur:.3f}",
                        "-map", "0:v:0", "-map", "1:a:0",
                        "-vf", vf,
                        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                        "-c:a", "aac", "-ar", "44100", "-ac", "2",
                        str(clip_out),
                    ],
                )
            else:
                raise ValueError(
                    f"Shot {shot_num} ไม่มีทั้งไฟล์วิดีโอและภาพ Keyframe — กรุณาอัปโหลดคลิปหรือภาพอย่างน้อย 1 รูปก่อน Render"
                )

            norm_clips.append(clip_out)

        if not norm_clips:
            raise ValueError("ไม่พบ Shot สำหรับตัดต่อ")

        # 2. Concatenate all normalized shots
        merged_mp4 = work_dir / "merged_base.mp4"
        if len(norm_clips) == 1:
            shutil.copy2(norm_clips[0], merged_mp4)
        else:
            concat_txt = work_dir / "concat.txt"
            concat_txt.write_text(
                "\n".join([f"file '{p.name}'" for p in norm_clips]),
                encoding="utf-8",
            )
            _run_ffmpeg(
                ffmpeg_exe,
                [
                    "-f", "concat", "-safe", "0", "-i", "concat.txt",
                    "-c", "copy",
                    str(merged_mp4),
                ],
                cwd=work_dir,
            )

        # 3. Build unified ASS overlay (Yellow headline + Thai subtitles)
        fonts_dir = work_dir / "fonts"
        ass_file = work_dir / "overlay.ass"
        has_ass = build_ass_subtitle_file(
            ass_path=ass_file,
            fonts_dir=fonts_dir,
            shots=render_shots,
            srt_content=srt_content,
            include_headline=include_headline,
            headline_position=headline_position,
            include_subtitles=include_subtitles,
            headline_style=headline_style,
            subtitle_style=subtitle_style,
            effective_durs=effective_durs,
            total_duration=total_duration,
            headline_mode=headline_mode,
            independent_headlines=independent_headlines,
        )

        # 4. Mix audio (base + optional voiceover + optional looped BGM with 1.5s fade-out) & burn ASS
        inputs: list[str] = ["-i", merged_mp4.name]
        audio_labels: list[str] = ["[0:a]"]
        filter_parts: list[str] = []
        next_idx = 1

        if include_voiceover and voiceover_path and voiceover_path.exists():
            vo_local = work_dir / "voiceover.mp3"
            shutil.copy2(voiceover_path, vo_local)
            inputs.extend(["-i", vo_local.name])
            filter_parts.append(
                f"[{next_idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"apad=whole_dur={total_duration:.3f},atrim=0:{total_duration:.3f}[vo]"
            )
            audio_labels.append("[vo]")
            next_idx += 1

        if bgm_path and bgm_path.exists():
            bgm_local = work_dir / f"bgm{bgm_path.suffix.lower()}"
            shutil.copy2(bgm_path, bgm_local)
            inputs.extend(["-stream_loop", "-1", "-i", bgm_local.name])
            fade_dur = min(1.5, max(0.3, total_duration * 0.25))
            fade_start = max(0.0, total_duration - fade_dur)
            vol = max(0.0, min(1.5, float(bgm_volume)))
            filter_parts.append(
                f"[{next_idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"atrim=0:{total_duration:.3f},volume={vol:.2f},"
                f"afade=t=out:st={fade_start:.3f}:d={fade_dur:.3f}[bgm]"
            )
            audio_labels.append("[bgm]")
            next_idx += 1

        output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
        final_local = work_dir / "final_render.mp4"

        if len(audio_labels) == 1:
            filter_parts.append("[0:a]acopy[aout]")
        else:
            inputs_joined = "".join(audio_labels)
            filter_parts.append(
                f"{inputs_joined}amix=inputs={len(audio_labels)}:duration=first:dropout_transition=0:normalize=0[aout]"
            )

        if has_ass:
            filter_parts.append("[0:v]ass=overlay.ass:fontsdir=fonts[vout]")
            v_map = "[vout]"
        else:
            v_map = "0:v"

        filter_complex = ";".join(filter_parts)

        _run_ffmpeg(
            ffmpeg_exe,
            [
                *inputs,
                "-filter_complex", filter_complex,
                "-map", v_map,
                "-map", "[aout]",
                "-t", f"{total_duration:.3f}",
                "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "192k",
                "-movflags", "+faststart",
                final_local.name,
            ],
            cwd=work_dir,
        )

        shutil.copy2(final_local, output_mp4_path)
        return {
            "duration_sec": round(total_duration, 2),
            "file_size_bytes": output_mp4_path.stat().st_size,
        }
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


async def render_project_video(
    db: Session,
    project: Project,
    shot_mode: str = "3shot",
    bgm_filename: Optional[str] = None,
    bgm_volume: float = 0.18,
    include_headline: bool = True,
    headline_position: str = "top",
    include_subtitles: bool = True,
    include_voiceover: bool = True,
    keep_original_audio: bool = False,
    original_audio_volume: float = 0.25,
    headline_style: Optional[dict[str, Any]] = None,
    subtitle_style: Optional[dict[str, Any]] = None,
    headline_mode: str = "per_shot",
    independent_headlines: Optional[list[dict[str, Any]]] = None,
    sync_duration_to_voiceover: bool = True,
) -> dict[str, Any]:
    if shot_mode not in ("3shot", "multishot"):
        raise ValueError("shot_mode must be '3shot' or 'multishot'")

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    shots = json.loads(raw_board or "[]") if raw_board else []
    if not shots:
        raise ValueError(f"ยังไม่มี Storyboard แบบ {shot_mode} — กรุณาสร้างบทและช็อตใน Phase 2 ก่อน")

    # Strictly isolate shot videos and keyframes to THIS project.id so clips from other projects
    # sharing the same product_id can never overwrite this project's uploaded/generated clips.
    project_assets = (
        db.query(ProductAsset)
        .filter(ProductAsset.project_id == project.id)
        .order_by(ProductAsset.id.asc())
        .all()
    )

    ref_query = db.query(ProductAsset).filter(
        ProductAsset.source_type.in_(["gallery", "upload", "search"])
    )
    if project.product_id is not None:
        ref_query = ref_query.filter(
            (ProductAsset.project_id == project.id)
            | (ProductAsset.product_id == project.product_id)
        )
    else:
        ref_query = ref_query.filter(ProductAsset.project_id == project.id)
    ref_assets = ref_query.order_by(ProductAsset.id.asc()).all()

    shot_videos: dict[int, Path] = {}
    shot_keyframes: dict[int, Path] = {}
    hero_fallback: Optional[Path] = None

    for a in project_assets:
        p = resolve_asset_path(a.local_path, a.public_url)
        if not p or not p.exists():
            continue
        if a.source_type == "shot_video" and a.shot_mode == shot_mode and a.shot_number:
            shot_videos[int(a.shot_number)] = p
        elif a.source_type == "generated_keyframe" and a.shot_mode == shot_mode and a.shot_number:
            shot_keyframes[int(a.shot_number)] = p

    for a in ref_assets:
        p = resolve_asset_path(a.local_path, a.public_url)
        if not p or not p.exists():
            continue
        if a.is_hero or hero_fallback is None:
            hero_fallback = p

    proj_folder_name, proj_dir = get_project_folder_info(project, db=db)
    vo_path = proj_dir / "voiceover_th.mp3"
    bgm_path: Optional[Path] = None
    if bgm_filename:
        safe_bgm = Path(bgm_filename).name
        candidate = (settings.bgm_path / safe_bgm).resolve()
        if candidate.exists():
            bgm_path = candidate
        else:
            legacy = (ROOT_DIR / "backend" / "assets" / "bgm" / safe_bgm).resolve()
            if legacy.exists():
                bgm_path = legacy

    out_dir = proj_dir / "05_final_video"
    out_filename, platform_tag = build_final_video_filename(project, shot_mode, headline_style)
    out_path = out_dir / out_filename

    print(
        f"[Phase4][Render] Project #{project.id} ({shot_mode}): shots={len(shots)}, videos={len(shot_videos)}, keyframes={len(shot_keyframes)}, bgm={bgm_filename or 'none'}",
        flush=True,
    )

    effective_hl_mode = headline_mode or getattr(project, "headline_mode", None) or "per_shot"
    effective_indep_hl = independent_headlines
    if effective_indep_hl is None and getattr(project, "independent_headlines_json", None):
        try:
            effective_indep_hl = json.loads(project.independent_headlines_json or "[]")
        except Exception:
            effective_indep_hl = []

    stats = await asyncio.to_thread(
        _assemble_video_sync,
        project.id,
        shot_mode,
        shots,
        shot_videos,
        shot_keyframes,
        hero_fallback,
        vo_path if vo_path.exists() else None,
        bgm_path,
        bgm_volume,
        project.srt_content or "",
        include_headline,
        headline_position,
        include_subtitles,
        include_voiceover,
        keep_original_audio,
        original_audio_volume,
        out_path,
        headline_style,
        subtitle_style,
        effective_hl_mode,
        effective_indep_hl,
        sync_duration_to_voiceover,
    )

    public_url = f"/storage/projects/{proj_folder_name}/05_final_video/{out_filename}"
    angle_label = f"Final {shot_mode} ({platform_tag}) 9:16 MP4"

    # Replace existing asset for the same shot_mode + platform_tag (keep other placement variant intact)
    old_finals = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "final_video",
            ProductAsset.shot_mode == shot_mode,
        )
        .all()
    )
    for old in old_finals:
        old_name = Path(old.local_path or "").name
        if (
            old.angle_type in (angle_label, f"Final {shot_mode} 9:16 MP4")
            or old_name == out_filename
        ):
            db.delete(old)

    final_asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="final_video",
        local_path=str(out_path),
        public_url=public_url,
        angle_type=angle_label,
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes=f"Rendered {stats['duration_sec']}s ({stats['file_size_bytes']} bytes)",
        shot_mode=shot_mode,
        shot_number=0,
    )
    db.add(final_asset)
    project.status = "completed"
    db.commit()
    db.refresh(final_asset)

    print(
        f"[Phase4][Render] Project #{project.id} ({shot_mode}): DONE -> {out_path} ({stats['file_size_bytes']} bytes)",
        flush=True,
    )

    return {
        "shot_mode": shot_mode,
        "filename": out_filename,
        "platform_tag": platform_tag,
        "local_path": str(out_path),
        "public_url": public_url,
        "download_url": f"/api/projects/{project.id}/download-video/{shot_mode}?asset_id={final_asset.id}",
        "duration_sec": stats["duration_sec"],
        "file_size_bytes": stats["file_size_bytes"],
    }
