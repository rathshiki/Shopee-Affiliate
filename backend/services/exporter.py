import json
import re
import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from backend.config import resolve_asset_path, settings
from backend.models import ProductAsset, Project
from backend.services.storage_paths import get_project_folder_info
from backend.services.tts_service import save_srt_utf8_bom


def _sanitize_name(name: str, max_len: int = 50) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', "", name or "product")
    cleaned = re.sub(r"\s+", "_", cleaned.strip())
    cleaned = cleaned.strip("._") or "product"
    return cleaned[:max_len]


def _render_shots_markdown(title: str, shots: list[dict[str, Any]]) -> str:
    if not shots:
        return f"### {title}\n_(ยังไม่มีข้อมูล Storyboard)_\n\n"
    lines = [f"### {title}\n"]
    for s in shots:
        num = s.get("shot_number", "")
        role = s.get("shot_role", "")
        dur = s.get("duration_sec", "")
        script = s.get("thai_script_line") or "-"
        on_screen = s.get("on_screen_text_th") or "-"
        img_prompt = s.get("image_prompt_en") or "-"
        vid_prompt = s.get("video_motion_prompt_en") or "-"
        lines.extend([
            f"#### Shot {num}: {role} ({dur}s)",
            f"- **Thai Script:** {script}",
            f"- **On-Screen Text (TH):** {on_screen}",
            f"- **Image Prompt (9:16 Safe Zone):**\n  ```text\n  {img_prompt}\n  ```",
            f"- **Video Motion Prompt (Veo / Gemini / Kling):**\n  ```text\n  {vid_prompt}\n  ```",
            "",
        ])
    return "\n".join(lines)


def _build_production_sheet_md(project: Project) -> str:
    product = project.product
    research = {}
    if project.research_summary_json:
        try:
            research = json.loads(project.research_summary_json)
        except Exception:
            research = {}

    shots_3 = []
    if project.storyboard_3shot_json:
        try:
            shots_3 = json.loads(project.storyboard_3shot_json)
        except Exception:
            pass

    shots_multi = []
    if project.storyboard_multishot_json:
        try:
            shots_multi = json.loads(project.storyboard_multishot_json)
        except Exception:
            pass

    lines = [
        f"# Production Sheet: {project.name}",
        "",
        "## 1. ข้อมูลสินค้าและลิงก์ Affiliate",
        f"- **Project ID:** #{project.id}",
        f"- **Platform:** {project.platform}",
        f"- **Sub_id 1:** {project.affiliate_sub_id_1 or '-'}",
        f"- **Affiliate Link (Shopee):** {project.affiliate_link_shopee or '-'}",
        f"- **Affiliate Link (FB):** {project.affiliate_link_fb or '-'}",
        f"- **Affiliate Link (Default):** {project.affiliate_link or '-'}",
        f"- **Product URL:** {product.product_url if product else '-'}",
        f"- **Price:** {product.price_text or (f'฿{product.price}' if product and product.price else '-')}",
        f"- **Visual Preset:** {project.visual_preset}",
        f"- **Scene Background:** {project.scene_background or '-'}",
        f"- **Audio Mode:** {project.audio_mode} (AI แนะนำ: {project.voiceover_recommendation or '-'})",
        f"- **Voiceover Note:** {project.voiceover_reason or '-'}",
        "",
        "## 2. สรุปการวิจัยสินค้า (Specs & Selling Points)",
    ]

    if research:
        if research.get("product_category"):
            lines.append(f"- **หมวดหมู่:** {research['product_category']}")
        if research.get("target_audience"):
            lines.append(f"- **กลุ่มเป้าหมาย:** {research['target_audience']}")
        for label, key in [
            ("จุดขายหลัก (Key Selling Points)", "key_selling_points"),
            ("สเปกสำคัญ (Verified Specs)", "verified_specs"),
            ("ปัญหาผู้ใช้จริง (Pain Points)", "user_pain_points"),
        ]:
            items = research.get(key) or []
            if items:
                lines.append(f"\n### {label}")
                for it in items:
                    lines.append(f"- {it}")
    else:
        lines.append("_(ยังไม่มีผลวิจัยเพิ่มเติม)_")

    lines.extend(["", "## 3. บทพากย์และแคปชันแนะนำ"])
    if project.custom_script:
        lines.append(f"### Custom Script\n{project.custom_script}\n")

    caption = research.get("caption_th") or ""
    hashtags = " ".join(research.get("hashtags") or [])
    if caption or hashtags:
        lines.extend([
            f"- **Caption (TH):** {caption}",
            f"- **Hashtags:** {hashtags}",
            "",
        ])

    lines.extend([
        "## 4. Storyboards & Prompts (9:16 Safe Zone)",
        _render_shots_markdown("3-Shot Concise Mode (10-15s)", shots_3),
        _render_shots_markdown("Multi-Shot Detailed Mode (5-8 Shots)", shots_multi),
    ])

    return "\n".join(lines)


def export_project_pack(db: Session, project: Project) -> dict[str, Any]:
    """Export complete project pack folder + zip archive under exports/packs/YYYY-MM-DD_<product_name>/."""
    date_prefix = datetime.now().strftime("%Y-%m-%d")
    slug = _sanitize_name(project.name)
    pack_name = f"{date_prefix}_{slug}"

    packs_root = settings.exports_path / "packs"
    packs_root.mkdir(parents=True, exist_ok=True)
    pack_dir = packs_root / pack_name
    if pack_dir.exists():
        shutil.rmtree(pack_dir, ignore_errors=True)

    refs_dir = pack_dir / "01_product_refs"
    kf_3shot_dir = pack_dir / "02_keyframes_3shot"
    kf_multi_dir = pack_dir / "02_keyframes_multishot"
    vid_3shot_dir = pack_dir / "02_videos_3shot"
    vid_multi_dir = pack_dir / "02_videos_multishot"
    audio_dir = pack_dir / "03_audio_sub"
    final_vid_dir = pack_dir / "05_final_video"
    for d in (refs_dir, kf_3shot_dir, kf_multi_dir, vid_3shot_dir, vid_multi_dir, audio_dir, final_vid_dir):
        d.mkdir(parents=True, exist_ok=True)

    exported_files: list[str] = []

    # 1. Copy pinned product reference images (Hero #1 first)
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

    # Keep keyframes, shot videos, and final videos strictly scoped to this project.id
    project_assets = (
        db.query(ProductAsset)
        .filter(ProductAsset.project_id == project.id)
        .order_by(ProductAsset.id.asc())
        .all()
    )

    pinned_refs = [a for a in ref_assets if a.is_pinned] or ref_assets
    pinned_refs.sort(
        key=lambda x: (1 if x.is_hero else 0, x.clarity_score if x.clarity_score is not None else 0.0),
        reverse=True,
    )

    seen_ref_paths = set()
    for idx, asset in enumerate(pinned_refs, start=1):
        src = resolve_asset_path(asset.local_path, asset.public_url)
        if not src or not src.exists() or str(src) in seen_ref_paths:
            continue
        seen_ref_paths.add(str(src))
        prefix = "01_HERO_" if asset.is_hero else f"{idx:02d}_"
        dest_name = f"{prefix}{src.name}"
        shutil.copy2(src, refs_dir / dest_name)
        exported_files.append(f"01_product_refs/{dest_name}")

    # 2. Copy 9:16 Keyframes (both AI-generated and user-uploaded)
    kf_assets = [a for a in project_assets if a.source_type == "generated_keyframe"]
    for asset in kf_assets:
        src = resolve_asset_path(asset.local_path, asset.public_url)
        if not src or not src.exists():
            continue
        shot_num = asset.shot_number or 0
        if asset.shot_mode == "3shot":
            dest_name = f"shot_{shot_num:02d}{src.suffix.lower()}"
            shutil.copy2(src, kf_3shot_dir / dest_name)
            exported_files.append(f"02_keyframes_3shot/{dest_name}")
        elif asset.shot_mode == "multishot":
            dest_name = f"shot_{shot_num:02d}{src.suffix.lower()}"
            shutil.copy2(src, kf_multi_dir / dest_name)
            exported_files.append(f"02_keyframes_multishot/{dest_name}")

    # 2b. Copy uploaded shot video clips & 5. final rendered 9:16 videos
    shot_video_assets = [a for a in project_assets if a.source_type == "shot_video"]
    for asset in shot_video_assets:
        src = resolve_asset_path(asset.local_path, asset.public_url)
        if not src or not src.exists():
            continue
        shot_num = asset.shot_number or 0
        if asset.shot_mode == "3shot":
            dest_name = f"shot_{shot_num:02d}{src.suffix.lower()}"
            shutil.copy2(src, vid_3shot_dir / dest_name)
            exported_files.append(f"02_videos_3shot/{dest_name}")
        elif asset.shot_mode == "multishot":
            dest_name = f"shot_{shot_num:02d}{src.suffix.lower()}"
            shutil.copy2(src, vid_multi_dir / dest_name)
            exported_files.append(f"02_videos_multishot/{dest_name}")

    final_video_assets = [a for a in project_assets if a.source_type == "final_video"]
    for asset in final_video_assets:
        src = resolve_asset_path(asset.local_path, asset.public_url)
        if not src or not src.exists():
            continue
        shutil.copy2(src, final_vid_dir / src.name)
        exported_files.append(f"05_final_video/{src.name}")

    # 3. Copy Audio (.mp3) and Subtitles (.srt with UTF-8 BOM)
    _, proj_dir = get_project_folder_info(project, db=db)
    proj_audio_src = proj_dir / "voiceover_th.mp3"
    if proj_audio_src.exists():
        shutil.copy2(proj_audio_src, audio_dir / "voiceover_th.mp3")
        exported_files.append("03_audio_sub/voiceover_th.mp3")

    if project.srt_content and project.srt_content.strip():
        save_srt_utf8_bom(audio_dir / "subtitles_th.srt", project.srt_content)
        exported_files.append("03_audio_sub/subtitles_th.srt")
    else:
        proj_srt_src = proj_dir / "subtitles_th.srt"
        if proj_srt_src.exists():
            shutil.copy2(proj_srt_src, audio_dir / "subtitles_th.srt")
            exported_files.append("03_audio_sub/subtitles_th.srt")

    # 4. Write 04_production_sheet.md (UTF-8 with BOM for seamless Windows Notepad/editor viewing)
    sheet_md = _build_production_sheet_md(project)
    (pack_dir / "04_production_sheet.md").write_text(sheet_md, encoding="utf-8-sig")
    exported_files.append("04_production_sheet.md")

    # 5. Create .zip archive alongside the pack folder
    zip_path = packs_root / f"{pack_name}.zip"
    if zip_path.exists():
        zip_path.unlink()

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(pack_dir.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(pack_dir.parent)
                zf.write(file_path, arcname=str(rel))

    project.export_dir = str(pack_dir)
    project.status = "completed"
    db.commit()
    db.refresh(project)

    print(
        f"[Phase3][Export] Project #{project.id}: exported {len(exported_files)} file(s) -> {pack_dir} (+ {zip_path.name})",
        flush=True,
    )

    return {
        "pack_name": pack_name,
        "export_dir": str(pack_dir),
        "zip_path": str(zip_path),
        "zip_download_url": f"/api/projects/{project.id}/export-zip",
        "files": exported_files,
    }
