import asyncio
import json
import random
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import WebSocket

from backend.database import SessionLocal
from backend.models import ExtensionJob
from backend.services.job_processor import apply_job_result
from backend.services.serializers import job_to_out


class WebSocketHub:
    def __init__(self) -> None:
        self.extension_clients: list[WebSocket] = []
        self.dashboard_clients: set[WebSocket] = set()
        self.extension_version: Optional[str] = None
        self.last_seen_at: Optional[datetime] = None
        self._dispatch_lock = asyncio.Lock()
        self._last_fetch_dispatch: float = 0.0

    async def connect_extension(self, ws: WebSocket) -> None:
        await ws.accept()
        if ws not in self.extension_clients:
            self.extension_clients.append(ws)
        self.last_seen_at = datetime.now(timezone.utc)
        await self.broadcast_dashboard({
            "event": "extension_status",
            "connected": True,
            "active_connections": len(self.extension_clients),
            "extension_version": self.extension_version,
            "last_seen_at": self.last_seen_at.isoformat(),
        })
        await self.flush_queued_jobs()

    def disconnect_extension(self, ws: WebSocket) -> None:
        if ws in self.extension_clients:
            self.extension_clients.remove(ws)

    async def notify_extension_disconnected(self) -> None:
        await self.broadcast_dashboard({
            "event": "extension_status",
            "connected": len(self.extension_clients) > 0,
            "active_connections": len(self.extension_clients),
            "extension_version": self.extension_version,
            "last_seen_at": self.last_seen_at.isoformat() if self.last_seen_at else None,
        })

    async def connect_dashboard(self, ws: WebSocket) -> None:
        await ws.accept()
        self.dashboard_clients.add(ws)
        await ws.send_json({
            "event": "extension_status",
            "connected": len(self.extension_clients) > 0,
            "active_connections": len(self.extension_clients),
            "extension_version": self.extension_version,
            "last_seen_at": self.last_seen_at.isoformat() if self.last_seen_at else None,
        })

    def disconnect_dashboard(self, ws: WebSocket) -> None:
        self.dashboard_clients.discard(ws)

    async def broadcast_dashboard(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for client in list(self.dashboard_clients):
            try:
                await client.send_json(message)
            except Exception:
                dead.append(client)
        for client in dead:
            self.dashboard_clients.discard(client)

    async def send_to_extension(self, message: dict[str, Any]) -> bool:
        dead: list[WebSocket] = []
        sent = False
        # Iterate newest connected extension client first so reloaded workers take precedence
        for client in reversed(list(self.extension_clients)):
            try:
                await client.send_json(message)
                sent = True
                break
            except Exception:
                dead.append(client)
        for client in dead:
            if client in self.extension_clients:
                self.extension_clients.remove(client)
        if dead:
            await self.notify_extension_disconnected()
        return sent

    async def dispatch_job(self, job_id: str, human_delay: bool = False) -> bool:
        """Dispatch a job to the connected Chrome extension, applying optional 2-5s randomized delay."""
        if human_delay:
            asyncio.create_task(self._delayed_dispatch(job_id))
            return len(self.extension_clients) > 0
        return await self._dispatch_now(job_id)

    async def _delayed_dispatch(self, job_id: str) -> None:
        async with self._dispatch_lock:
            delay = random.uniform(2.0, 5.0)
            await asyncio.sleep(delay)
            await self._dispatch_now(job_id)

    async def _dispatch_now(self, job_id: str) -> bool:
        db = SessionLocal()
        try:
            job = db.query(ExtensionJob).filter(ExtensionJob.job_id == job_id).first()
            if not job:
                return False
            if job.status not in ("queued", "captcha_required"):
                return False

            payload = json.loads(job.payload_json or "{}")
            message = {
                "type": "DISPATCH_JOB",
                "job_id": job.job_id,
                "job_type": job.job_type,
                "payload": payload,
                "project_id": job.project_id,
                "product_id": job.product_id,
            }
            sent = await self.send_to_extension(message)
            if sent:
                job.status = "dispatched"
                db.commit()
                db.refresh(job)
                await self.broadcast_dashboard({
                    "event": "job_dispatched",
                    "job": job_to_out(job).model_dump(mode="json"),
                })
            return sent
        finally:
            db.close()

    async def flush_queued_jobs(self) -> None:
        db = SessionLocal()
        try:
            queued = (
                db.query(ExtensionJob)
                .filter(ExtensionJob.status == "queued")
                .order_by(ExtensionJob.created_at.asc())
                .all()
            )
            job_ids = [(j.job_id, j.job_type == "FETCH_AFFILIATE_LINK_AND_GALLERY") for j in queued]
        finally:
            db.close()

        for jid, use_delay in job_ids:
            await self.dispatch_job(jid, human_delay=use_delay)

    async def handle_extension_message(self, ws: WebSocket, raw_text: str) -> None:
        self.last_seen_at = datetime.now(timezone.utc)
        try:
            msg = json.loads(raw_text)
        except Exception:
            return

        msg_type = msg.get("type")

        if msg_type == "hello":
            self.extension_version = msg.get("version") or "1.0.0"
            await self.broadcast_dashboard({
                "event": "extension_status",
                "connected": True,
                "active_connections": len(self.extension_clients),
                "extension_version": self.extension_version,
                "last_seen_at": self.last_seen_at.isoformat(),
            })
            await self.flush_queued_jobs()
            return

        if msg_type == "ping":
            await ws.send_json({"type": "pong", "ts": self.last_seen_at.isoformat()})
            return

        job_id = msg.get("job_id")
        if not job_id:
            return

        db = SessionLocal()
        try:
            job = db.query(ExtensionJob).filter(ExtensionJob.job_id == job_id).first()
            if not job:
                return

            if msg_type == "job_running":
                job.status = "running"
                if msg.get("tab_id") is not None:
                    job.tab_id = msg["tab_id"]
                db.commit()
                db.refresh(job)
                await self.broadcast_dashboard({
                    "event": "job_running",
                    "job": job_to_out(job).model_dump(mode="json"),
                })
                return

            if msg_type == "job_captcha":
                event_payload = await apply_job_result(
                    db=db,
                    job=job,
                    success=False,
                    captcha_required=True,
                    captcha_url=msg.get("captcha_url"),
                    error_message=msg.get("error_message"),
                    tab_id=msg.get("tab_id"),
                )
                await self.broadcast_dashboard(event_payload)
                return

            if msg_type == "job_result":
                event_payload = await apply_job_result(
                    db=db,
                    job=job,
                    success=bool(msg.get("success", True)),
                    data=msg.get("data"),
                    error_message=msg.get("error_message"),
                    captcha_required=bool(msg.get("captcha_required", False)),
                    captcha_url=msg.get("captcha_url"),
                    tab_id=msg.get("tab_id"),
                )
                await self.broadcast_dashboard(event_payload)
                return
        finally:
            db.close()


ws_hub = WebSocketHub()
