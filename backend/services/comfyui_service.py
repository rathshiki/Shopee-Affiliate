import asyncio
import copy
import json
import os
import random
import subprocess
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR, settings
from backend.services.settings_service import get_effective_settings

WORKFLOW_API_PATH = (
    ROOT_DIR / "backend" / "assets" / "comfy_workflows" / "wan21_i2v_9x16_affiliate_api.json"
)
WORKFLOW_GUI_PATH = (
    ROOT_DIR / "backend" / "assets" / "comfy_workflows" / "affiliate_wan21_i2v_9x16.json"
)

_COMFY_PROC: Optional[subprocess.Popen] = None


def find_pinokio_comfyui_dir(custom_dir: Optional[str] = None) -> Optional[Path]:
    """Locate Pinokio's ComfyUI app directory on Windows or macOS."""
    candidates: list[Path] = []
    if custom_dir and custom_dir.strip():
        p = Path(custom_dir.strip()).expanduser()
        candidates.extend([p / "app", p])

    # Check Pinokio's own config.json (Windows APPDATA or macOS Application Support)
    pinokio_home: Optional[Path] = None
    appdata = os.environ.get("APPDATA")
    cfg_paths = []
    if appdata:
        cfg_paths.append(Path(appdata) / "Pinokio" / "config.json")
    cfg_paths.append(Path.home() / "Library" / "Application Support" / "Pinokio" / "config.json")
    for cfg_p in cfg_paths:
        if cfg_p.exists():
            try:
                cfg = json.loads(cfg_p.read_text(encoding="utf-8"))
                home_val = str(cfg.get("home") or "").strip()
                if home_val:
                    pinokio_home = Path(home_val)
                    break
            except Exception:
                pass

    if pinokio_home:
        for name in ("comfy.git", "comfyui.git", "ComfyUI.git"):
            candidates.append(pinokio_home / "api" / name / "app")

    for root in (
        Path("G:/pinokio"),
        Path("C:/pinokio"),
        Path("D:/pinokio"),
        Path.home() / "pinokio",
    ):
        for name in ("comfy.git", "comfyui.git"):
            candidates.append(root / "api" / name / "app")

    for cand in candidates:
        if (cand / "main.py").exists():
            return cand.resolve()
    return None


def _find_comfy_python(comfy_dir: Path) -> Optional[Path]:
    for rel in (
        Path("env/Scripts/python.exe"),
        Path("env/bin/python3"),
        Path("env/bin/python"),
        Path("../env/Scripts/python.exe"),
        Path("../env/bin/python"),
    ):
        p = (comfy_dir / rel).resolve()
        if p.exists():
            return p
    return None


def _sync_gui_workflow_to_comfy(comfy_dir: Optional[Path]) -> None:
    if not comfy_dir or not WORKFLOW_GUI_PATH.exists():
        return
    try:
        wf_dir = comfy_dir / "user" / "default" / "workflows"
        wf_dir.mkdir(parents=True, exist_ok=True)
        dest = wf_dir / WORKFLOW_GUI_PATH.name
        dest.write_bytes(WORKFLOW_GUI_PATH.read_bytes())
    except Exception:
        pass


def _detect_local_wan_files(comfy_dir: Optional[Path]) -> dict[str, Any]:
    info: dict[str, Any] = {
        "has_gguf_node": False,
        "has_vhs_node": False,
        "model_name": None,
        "model_ready": False,
    }
    if not comfy_dir:
        return info

    info["has_gguf_node"] = (comfy_dir / "custom_nodes" / "ComfyUI-GGUF").exists()
    info["has_vhs_node"] = (comfy_dir / "custom_nodes" / "ComfyUI-VideoHelperSuite").exists()

    unet_dirs = [comfy_dir / "models" / "unet", comfy_dir / "models" / "diffusion_models"]
    for d in unet_dirs:
        if d.exists():
            for f in sorted(d.iterdir()):
                if f.is_file() and "wan" in f.name.lower() and "i2v" in f.name.lower():
                    info["model_name"] = f.name
                    break
        if info["model_name"]:
            break

    has_clip = (comfy_dir / "models" / "text_encoders" / "umt5_xxl_fp8_e4m3fn_scaled.safetensors").exists() or any(
        (comfy_dir / "models" / sub).exists()
        and any("umt5" in x.name.lower() for x in (comfy_dir / "models" / sub).iterdir() if x.is_file())
        for sub in ("text_encoders", "clip")
    )
    has_vae = (comfy_dir / "models" / "vae").exists() and any(
        "wan" in x.name.lower() for x in (comfy_dir / "models" / "vae").iterdir() if x.is_file()
    )
    info["model_ready"] = bool(info["model_name"] and has_clip and has_vae and info["has_gguf_node"] and info["has_vhs_node"])
    return info


async def _is_comfyui_alive(comfyui_url: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            r = await client.get(f"{comfyui_url}/system_stats")
            return r.status_code == 200
    except Exception:
        return False


async def get_comfyui_status(db: Optional[Session] = None) -> dict[str, Any]:
    cfg = get_effective_settings(db)
    comfy_url = (cfg.get("comfyui_url") or "http://127.0.0.1:8188").rstrip("/")
    comfy_dir = find_pinokio_comfyui_dir(cfg.get("comfyui_dir"))
    running = await _is_comfyui_alive(comfy_url)
    local_info = _detect_local_wan_files(comfy_dir)

    if comfy_dir and local_info["model_ready"]:
        note = (
            "ComfyUI กำลังรันอยู่ พร้อมเจนทันที"
            if running
            else f"พบ Pinokio ComfyUI + {local_info['model_name']} พร้อมใช้งาน (จะเปิด ComfyUI ให้อัตโนมัติเมื่อกดเจน)"
        )
    elif comfy_dir:
        note = "พบ ComfyUI แล้ว แต่ยังขาดไฟล์โมเดล Wan 2.1 I2V หรือ Custom Node (GGUF / VHS)"
    else:
        note = "ยังไม่พบ Pinokio ComfyUI บนเครื่อง (กำหนด COMFYUI_DIR ในตั้งค่าได้)"

    return {
        "installed": comfy_dir is not None,
        "running": running,
        "comfyui_url": comfy_url,
        "comfyui_dir": str(comfy_dir) if comfy_dir else None,
        "model_ready": local_info["model_ready"],
        "model_name": local_info["model_name"],
        "has_gguf_node": local_info["has_gguf_node"],
        "has_vhs_node": local_info["has_vhs_node"],
        "workflow_file": WORKFLOW_GUI_PATH.name,
        "note": note,
    }


async def ensure_comfyui_running(db: Optional[Session] = None) -> tuple[str, Optional[Path]]:
    """Ensure Pinokio ComfyUI is listening on comfyui_url, launching it headless if needed."""
    global _COMFY_PROC
    cfg = get_effective_settings(db)
    comfy_url = (cfg.get("comfyui_url") or "http://127.0.0.1:8188").rstrip("/")
    comfy_dir = find_pinokio_comfyui_dir(cfg.get("comfyui_dir"))
    _sync_gui_workflow_to_comfy(comfy_dir)

    if await _is_comfyui_alive(comfy_url):
        return comfy_url, comfy_dir

    if not comfy_dir:
        raise ValueError(
            "ไม่พบ ComfyUI ใน Pinokio และยังไม่ได้เปิด ComfyUI บน http://127.0.0.1:8188 — "
            "กรุณาเปิด ComfyUI ใน Pinokio หรือระบุโฟลเดอร์ COMFYUI_DIR ในหน้าตั้งค่า"
        )

    py_exe = _find_comfy_python(comfy_dir)
    if not py_exe:
        raise ValueError(
            f"พบ ComfyUI ที่ {comfy_dir} แต่ไม่พบ env Python (env/Scripts/python.exe) — ลองเปิดผ่านแอป Pinokio ก่อน 1 ครั้ง"
        )

    parsed = urllib.parse.urlparse(comfy_url)
    port = str(parsed.port or 8188)

    log_path = settings.storage_path / "comfyui_autostart.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_file = open(log_path, "ab")

    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"
    env["TOKENIZERS_PARALLELISM"] = "false"

    creationflags = 0
    if os.name == "nt":
        creationflags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS

    print(f"[ComfyUI] Auto-launching Pinokio ComfyUI from {comfy_dir} on port {port}...", flush=True)
    _COMFY_PROC = subprocess.Popen(
        [str(py_exe), "main.py", "--port", port, "--enable-cors-header"],
        cwd=str(comfy_dir),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
        creationflags=creationflags,
    )

    deadline = time.time() + 120
    while time.time() < deadline:
        await asyncio.sleep(2.5)
        if await _is_comfyui_alive(comfy_url):
            print(f"[ComfyUI] Ready at {comfy_url}", flush=True)
            return comfy_url, comfy_dir
        if _COMFY_PROC and _COMFY_PROC.poll() is not None:
            raise RuntimeError(
                f"เปิด ComfyUI อัตโนมัติไม่สำเร็จ (exit code {_COMFY_PROC.returncode}) — ตรวจสอบ Log ที่ {log_path}"
            )

    raise TimeoutError(
        f"รอเปิด ComfyUI นานเกิน 120 วินาที — ตรวจสอบ Log ที่ {log_path} หรือเปิดจาก Pinokio โดยตรง"
    )


def _pick_first_matching(choices: list[str], preferred: list[str]) -> Optional[str]:
    if not choices:
        return None
    lower_map = {c.lower(): c for c in choices}
    for pref in preferred:
        if pref.lower() in lower_map:
            return lower_map[pref.lower()]
    for pref in preferred:
        key = pref.lower().split(".")[0]
        for c in choices:
            if key in c.lower():
                return c
    return choices[0]


async def _adapt_workflow_to_live_nodes(
    client: httpx.AsyncClient,
    comfy_url: str,
    workflow: dict[str, Any],
) -> dict[str, Any]:
    """Verify node models against ComfyUI /object_info so model filenames match automatically."""
    try:
        r = await client.get(f"{comfy_url}/object_info", timeout=15.0)
        if r.status_code != 200:
            return workflow
        obj = r.json()
    except Exception:
        return workflow

    # Check required custom nodes
    if "UnetLoaderGGUF" not in obj:
        raise ValueError("ComfyUI ยังไม่มี Node 'UnetLoaderGGUF' (ComfyUI-GGUF) — กรุณาติดตั้งผ่าน ComfyUI Manager")
    if "VHS_VideoCombine" not in obj:
        raise ValueError("ComfyUI ยังไม่มี Node 'VHS_VideoCombine' (ComfyUI-VideoHelperSuite) — กรุณาติดตั้งผ่าน ComfyUI Manager")

    def _choices(node_type: str, field: str) -> list[str]:
        try:
            spec = obj[node_type]["input"]["required"][field][0]
            return list(spec) if isinstance(spec, list) else []
        except Exception:
            return []

    unet_choices = _choices("UnetLoaderGGUF", "unet_name")
    wan_unets = [c for c in unet_choices if "wan" in c.lower() and "i2v" in c.lower()] or unet_choices
    picked_unet = _pick_first_matching(wan_unets, ["wan2.1-i2v-14b-480p-Q4_K_M.gguf", "wan2.1"])
    if picked_unet:
        workflow["1"]["inputs"]["unet_name"] = picked_unet

    clip_choices = _choices("CLIPLoader", "clip_name")
    picked_clip = _pick_first_matching(clip_choices, ["umt5_xxl_fp8_e4m3fn_scaled.safetensors", "umt5"])
    if picked_clip:
        workflow["3"]["inputs"]["clip_name"] = picked_clip

    vae_choices = _choices("VAELoader", "vae_name")
    picked_vae = _pick_first_matching(vae_choices, ["wan_2.1_vae.safetensors", "Wan2.1_VAE.safetensors", "wan"])
    if picked_vae:
        workflow["4"]["inputs"]["vae_name"] = picked_vae

    cv_choices = _choices("CLIPVisionLoader", "clip_name")
    picked_cv = _pick_first_matching(cv_choices, ["clip_vision_h.safetensors", "CLIP-ViT-H"])
    if picked_cv:
        workflow["5"]["inputs"]["clip_name"] = picked_cv

    return workflow


def _extract_comfy_video_output(history_entry: dict[str, Any]) -> Optional[dict[str, str]]:
    outputs = history_entry.get("outputs") or {}
    # Prefer node 13 (VHS_VideoCombine) first, then scan all nodes
    node_ids = ["13"] + [k for k in outputs.keys() if k != "13"]
    for nid in node_ids:
        node_out = outputs.get(nid) or {}
        for key in ("gifs", "videos", "images"):
            items = node_out.get(key) or []
            for item in items:
                fname = item.get("filename")
                if fname and fname.lower().endswith((".mp4", ".webm", ".mov", ".gif")):
                    return {
                        "filename": fname,
                        "subfolder": item.get("subfolder") or "",
                        "type": item.get("type") or "output",
                    }
    return None


async def generate_video_via_comfyui(
    db: Session,
    prompt: str,
    image_bytes: bytes,
    mime_type: str,
    duration_sec: float,
    steps: int = 20,
    cfg: float = 6.0,
) -> bytes:
    """Auto-launch Pinokio ComfyUI, upload shot image, run Wan 2.1 I2V workflow, and download MP4."""
    comfy_url, _ = await ensure_comfyui_running(db)

    if not WORKFLOW_API_PATH.exists():
        raise FileNotFoundError(f"ไม่พบไฟล์ Workflow: {WORKFLOW_API_PATH}")
    workflow = copy.deepcopy(json.loads(WORKFLOW_API_PATH.read_text(encoding="utf-8")))

    ext = ".png" if "png" in mime_type else ".jpg"
    upload_name = f"avs_input_{uuid.uuid4().hex[:10]}{ext}"

    # 16fps Wan 2.1 valid frame counts = 4k + 1 (33 = 2.0s, 49 = 3.0s, 65 = 4.0s, 81 = 5.0s)
    target_frames = max(33, min(81, ((int(round(duration_sec * 16)) - 1) // 4) * 4 + 1))

    async with httpx.AsyncClient(timeout=60.0) as client:
        workflow = await _adapt_workflow_to_live_nodes(client, comfy_url, workflow)

        # 1. Upload start keyframe image to ComfyUI input/
        up_resp = await client.post(
            f"{comfy_url}/upload/image",
            files={"image": (upload_name, image_bytes, mime_type)},
            data={"overwrite": "true", "type": "input"},
        )
        if up_resp.status_code >= 400:
            raise RuntimeError(f"อัปโหลดภาพเข้า ComfyUI ไม่สำเร็จ ({up_resp.status_code}): {up_resp.text[:240]}")
        uploaded_name = up_resp.json().get("name") or upload_name

        # 2. Inject parameters into Wan 2.1 9:16 workflow
        workflow["6"]["inputs"]["image"] = uploaded_name
        workflow["8"]["inputs"]["text"] = prompt
        workflow["10"]["inputs"]["width"] = 480
        workflow["10"]["inputs"]["height"] = 832
        workflow["10"]["inputs"]["length"] = target_frames
        workflow["11"]["inputs"]["seed"] = random.randint(1, 2_147_483_647)
        workflow["11"]["inputs"]["steps"] = int(steps)
        workflow["11"]["inputs"]["cfg"] = float(cfg)

        client_id = uuid.uuid4().hex
        print(
            f"[ComfyUI] Submitting Wan 2.1 I2V (480x832, {target_frames} frames, {steps} steps, model={workflow['1']['inputs']['unet_name']})",
            flush=True,
        )
        q_resp = await client.post(
            f"{comfy_url}/prompt",
            json={"prompt": workflow, "client_id": client_id},
        )
        if q_resp.status_code >= 400:
            raise RuntimeError(f"ส่งคิวเข้า ComfyUI ไม่สำเร็จ ({q_resp.status_code}): {q_resp.text[:400]}")
        prompt_id = q_resp.json().get("prompt_id")
        if not prompt_id:
            raise RuntimeError("ComfyUI ไม่ได้คืนค่า prompt_id กลับมา")

        # 3. Poll /history/{prompt_id} until output MP4 appears (up to 15 min per shot)
        deadline = time.time() + 900
        output_meta: Optional[dict[str, str]] = None
        while time.time() < deadline:
            await asyncio.sleep(2.5)
            h_resp = await client.get(f"{comfy_url}/history/{prompt_id}")
            if h_resp.status_code != 200:
                continue
            hist = h_resp.json()
            entry = hist.get(prompt_id)
            if not entry:
                continue

            status_obj = entry.get("status") or {}
            if status_obj.get("status_str") == "error":
                raise RuntimeError(f"ComfyUI ประมวลผลล้มเหลว: {json.dumps(status_obj, ensure_ascii=False)[:400]}")

            output_meta = _extract_comfy_video_output(entry)
            if output_meta:
                break
            if status_obj.get("completed"):
                break

        if not output_meta:
            raise RuntimeError("ComfyUI ทำงานเสร็จ (หรือหมดเวลา) แต่ไม่พบไฟล์วิดีโอผลลัพธ์")

        # 4. Download MP4 bytes from ComfyUI /view
        qs = urllib.parse.urlencode(output_meta)
        dl_resp = await client.get(f"{comfy_url}/view?{qs}", timeout=90.0)
        if dl_resp.status_code >= 400 or len(dl_resp.content) < 1024:
            raise RuntimeError(f"ดาวน์โหลดวิดีโอจาก ComfyUI ไม่สำเร็จ ({dl_resp.status_code})")
        return dl_resp.content
