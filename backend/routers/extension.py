from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import ExtensionJob
from backend.schemas import ExtensionJobOut, ExtensionStatusOut, JobResultCallback
from backend.services.job_processor import apply_job_result
from backend.services.serializers import job_to_out
from backend.ws_manager import ws_hub

router = APIRouter(prefix="/api/extension", tags=["extension"])


@router.get("/status", response_model=ExtensionStatusOut)
def get_extension_status(db: Session = Depends(get_db)):
    pending_count = (
        db.query(ExtensionJob)
        .filter(ExtensionJob.status.in_(["queued", "dispatched", "running"]))
        .count()
    )
    captcha_jobs = (
        db.query(ExtensionJob)
        .filter(ExtensionJob.status == "captcha_required")
        .order_by(desc(ExtensionJob.updated_at))
        .all()
    )
    return ExtensionStatusOut(
        connected=len(ws_hub.extension_clients) > 0,
        active_connections=len(ws_hub.extension_clients),
        extension_version=ws_hub.extension_version,
        last_seen_at=ws_hub.last_seen_at,
        pending_jobs=pending_count,
        captcha_blocked_jobs=[job_to_out(j) for j in captcha_jobs],
    )


@router.get("/jobs", response_model=list[ExtensionJobOut])
def list_extension_jobs(limit: int = 30, db: Session = Depends(get_db)):
    jobs = db.query(ExtensionJob).order_by(desc(ExtensionJob.created_at)).limit(limit).all()
    return [job_to_out(j) for j in jobs]


@router.post("/jobs/{job_id}/result")
async def post_job_result(
    job_id: str,
    body: JobResultCallback,
    db: Session = Depends(get_db),
):
    job = db.query(ExtensionJob).filter(ExtensionJob.job_id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    event_payload = await apply_job_result(
        db=db,
        job=job,
        success=body.success,
        data=body.data,
        error_message=body.error_message,
        captcha_required=body.captcha_required,
        captcha_url=body.captcha_url,
        tab_id=body.tab_id,
    )
    await ws_hub.broadcast_dashboard(event_payload)
    return event_payload


@router.post("/jobs/{job_id}/resume")
async def resume_captcha_job(job_id: str, db: Session = Depends(get_db)):
    """Called after user solves Shopee CAPTCHA in Chrome to re-run scraping on that tab."""
    job = db.query(ExtensionJob).filter(ExtensionJob.job_id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    sent = await ws_hub.send_to_extension({
        "type": "RESUME_CAPTCHA_JOB",
        "job_id": job.job_id,
        "job_type": job.job_type,
        "tab_id": job.tab_id,
        "captcha_url": job.captcha_url,
    })
    if not sent:
        raise HTTPException(status_code=503, detail="Chrome Extension is not connected")

    job.status = "running"
    job.error_message = None
    db.commit()
    db.refresh(job)
    await ws_hub.broadcast_dashboard({
        "event": "job_running",
        "job": job_to_out(job).model_dump(mode="json"),
    })
    return {"status": "resumed", "job": job_to_out(job).model_dump(mode="json")}
