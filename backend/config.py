import re
from pathlib import Path
from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    GEMINI_API_KEY: str = ""
    GEMINI_TEXT_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_IMAGE_MODEL: str = "gemini-2.5-flash-image"
    GEMINI_VIDEO_MODEL: str = "veo-3.1-fast-generate-preview"
    FAL_API_KEY: str = ""
    COMFYUI_URL: str = "http://127.0.0.1:8188"
    COMFYUI_DIR: str = ""

    BACKEND_HOST: str = "127.0.0.1"
    BACKEND_PORT: int = 8000

    # Cross-platform Data Sync root (e.g. Google Drive "Affiliate Studio Data" for Mac <-> Windows)
    DATA_DIR: str = ""
    DATABASE_URL: str = ""
    STORAGE_DIR: str = ""
    EXPORTS_DIR: str = ""
    BGM_DIR: str = ""

    EDGE_TTS_VOICE: str = "google-th-female"
    EDGE_TTS_RATE: str = "+10%"

    @property
    def data_root_path(self) -> Optional[Path]:
        raw = (self.DATA_DIR or "").strip()
        if not raw:
            return None
        p = Path(raw).expanduser()
        if not p.is_absolute():
            p = (ROOT_DIR / p).resolve()
        else:
            p = p.resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def storage_path(self) -> Path:
        raw = (self.STORAGE_DIR or "").strip()
        if raw:
            path = Path(raw).expanduser()
            if not path.is_absolute():
                path = (ROOT_DIR / path).resolve()
        elif self.data_root_path is not None:
            path = self.data_root_path / "storage"
        else:
            path = ROOT_DIR / "storage"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def exports_path(self) -> Path:
        raw = (self.EXPORTS_DIR or "").strip()
        if raw:
            path = Path(raw).expanduser()
            if not path.is_absolute():
                path = (ROOT_DIR / path).resolve()
        elif self.data_root_path is not None:
            path = self.data_root_path / "exports"
        else:
            path = ROOT_DIR / "exports"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def bgm_path(self) -> Path:
        raw = (self.BGM_DIR or "").strip()
        if raw:
            path = Path(raw).expanduser()
            if not path.is_absolute():
                path = (ROOT_DIR / path).resolve()
        elif self.data_root_path is not None:
            path = self.data_root_path / "bgm"
        else:
            path = ROOT_DIR / "backend" / "assets" / "bgm"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def database_url(self) -> str:
        raw = (self.DATABASE_URL or "").strip()
        if raw:
            return raw
        if self.data_root_path is not None:
            db_file = self.data_root_path / "affiliate_studio.db"
        else:
            db_file = self.storage_path / "affiliate_studio.db"
        return f"sqlite:///{db_file.as_posix()}"


settings = Settings()
settings.storage_path.mkdir(parents=True, exist_ok=True)
settings.exports_path.mkdir(parents=True, exist_ok=True)
settings.bgm_path.mkdir(parents=True, exist_ok=True)


def resolve_asset_path(
    local_path: Optional[str],
    public_url: Optional[str] = None,
) -> Optional[Path]:
    """Resolve stored asset file paths across Windows <-> macOS using public_url or relative tail."""
    if public_url and public_url.startswith("/storage/"):
        rel = public_url[len("/storage/"):].lstrip("/\\").replace("\\", "/")
        candidate = (settings.storage_path / rel).resolve()
        if candidate.exists():
            return candidate

    if local_path:
        raw = str(local_path).strip()
        direct = Path(raw)
        if direct.exists():
            return direct

        # Remap Windows/Mac absolute paths like D:\...\storage\products\... across OSes
        parts = re.split(r"[\\/]storage[\\/]", raw, maxsplit=1)
        if len(parts) == 2 and parts[1]:
            rel = parts[1].replace("\\", "/").lstrip("/")
            remapped = (settings.storage_path / rel).resolve()
            if remapped.exists():
                return remapped

        normalized = Path(raw.replace("\\", "/"))
        if not normalized.is_absolute():
            rel_cand = (settings.storage_path / normalized).resolve()
            if rel_cand.exists():
                return rel_cand

    return None
