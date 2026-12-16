import re
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile

from backend.config import settings

router = APIRouter(prefix="/api/bgm", tags=["bgm"])

BGM_DIR = settings.bgm_path
BGM_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac"}


def _sanitize_filename(name: str) -> str:
    stem = Path(name).stem
    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTS:
        ext = ".mp3"
    clean_stem = re.sub(r"[^a-zA-Z0-9ก-๙_-]+", "_", stem).strip("_") or "bgm"
    return f"{clean_stem}{ext}"


@router.get("")
def list_bgm():
    BGM_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for p in sorted(BGM_DIR.iterdir()):
        if p.is_file() and p.suffix.lower() in ALLOWED_AUDIO_EXTS:
            items.append({
                "filename": p.name,
                "size_bytes": p.stat().st_size,
                "public_url": f"/assets/bgm/{p.name}",
            })
    return items


@router.post("/upload")
async def upload_bgm(file: UploadFile = File(...)):
    BGM_DIR.mkdir(parents=True, exist_ok=True)
    ext = Path(file.filename or "bgm.mp3").suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTS:
        raise HTTPException(
            status_code=400,
            detail="รองรับเฉพาะไฟล์เสียง .mp3, .wav, .m4a หรือ .aac เท่านั้น",
        )
    safe_name = _sanitize_filename(file.filename or "bgm.mp3")
    dest = BGM_DIR / safe_name
    dest.write_bytes(await file.read())
    return {
        "filename": safe_name,
        "size_bytes": dest.stat().st_size,
        "public_url": f"/assets/bgm/{safe_name}",
    }


@router.delete("/{filename}")
def delete_bgm(filename: str):
    target = (BGM_DIR / Path(filename).name).resolve()
    if not str(target).startswith(str(BGM_DIR.resolve())) or not target.exists():
        raise HTTPException(status_code=404, detail="BGM file not found")
    target.unlink()
    return {"status": "deleted", "filename": target.name}
