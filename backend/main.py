import shutil
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.config import ROOT_DIR, settings
from backend.database import init_db
from backend.routers import assets, bgm, extension, fonts, products, projects, settings as settings_router
from backend.ws_manager import ws_hub


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Affiliate Video Studio API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Local studio + Chrome extension origins
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception):
    return JSONResponse(
        status_code=500,
        content={"detail": f"{type(exc).__name__}: {exc}"},
        headers={"Access-Control-Allow-Origin": "*"},
    )

bgm_dir = settings.bgm_path
bgm_dir.mkdir(parents=True, exist_ok=True)
legacy_bgm_dir = ROOT_DIR / "backend" / "assets" / "bgm"
if legacy_bgm_dir.exists() and legacy_bgm_dir.resolve() != bgm_dir.resolve():
    for src in legacy_bgm_dir.iterdir():
        if src.is_file() and not (bgm_dir / src.name).exists():
            try:
                shutil.copy2(src, bgm_dir / src.name)
            except Exception:
                pass
fonts_dir = ROOT_DIR / "backend" / "assets" / "fonts"
fonts_dir.mkdir(parents=True, exist_ok=True)

app.mount("/storage", StaticFiles(directory=str(settings.storage_path)), name="storage")
app.mount("/assets/bgm", StaticFiles(directory=str(bgm_dir)), name="bgm")
app.mount("/assets/fonts", StaticFiles(directory=str(fonts_dir)), name="fonts")

app.include_router(products.router)
app.include_router(projects.router)
app.include_router(assets.router)
app.include_router(bgm.router)
app.include_router(fonts.router)
app.include_router(extension.router)
app.include_router(settings_router.router)


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "affiliate-video-studio",
        "extension_connected": len(ws_hub.extension_clients) > 0,
    }


@app.websocket("/ws/extension")
async def extension_websocket(websocket: WebSocket):
    await ws_hub.connect_extension(websocket)
    try:
        while True:
            text = await websocket.receive_text()
            await ws_hub.handle_extension_message(websocket, text)
    except WebSocketDisconnect:
        ws_hub.disconnect_extension(websocket)
        await ws_hub.notify_extension_disconnected()
    except Exception:
        ws_hub.disconnect_extension(websocket)
        await ws_hub.notify_extension_disconnected()


@app.websocket("/ws/dashboard")
async def dashboard_websocket(websocket: WebSocket):
    await ws_hub.connect_dashboard(websocket)
    try:
        while True:
            # Keep-alive receive loop
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_hub.disconnect_dashboard(websocket)
    except Exception:
        ws_hub.disconnect_dashboard(websocket)
