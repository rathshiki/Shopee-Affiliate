from sqlalchemy.orm import Session

from backend.database import SessionLocal
from backend.models import Project
from backend.services.gemini_client import InsufficientCreditsOrQuotaError, get_execution_mode
from backend.services.gemini_director import run_director_engine
from backend.services.gemini_research import run_visual_audit, run_web_research
from backend.services.serializers import project_to_out


async def execute_full_phase2_pipeline(
    project_id: int,
    prompt_only_override: bool = False,
) -> None:
    """Run Research (Search Grounding) + Visual Audit + Director Engine and broadcast progress via WS."""
    from backend.ws_manager import ws_hub

    db: Session = SessionLocal()
    try:
        project = db.query(Project).filter(Project.id == project_id).first()
        if not project:
            return

        exec_mode = "prompt_only" if prompt_only_override else get_execution_mode(db)
        skip_grounding = exec_mode == "prompt_only"

        project.status = "researching"
        project.error_message = None
        db.commit()
        db.refresh(project)
        await ws_hub.broadcast_dashboard({
            "event": "project_updated",
            "project": project_to_out(project).model_dump(mode="json"),
        })

        # Step 1: Web Research + Visual Audit
        await run_web_research(db, project, skip_grounding=skip_grounding)
        await run_visual_audit(db, project, allow_heuristic_fallback=skip_grounding)

        project.status = "scripting"
        db.commit()
        db.refresh(project)
        await ws_hub.broadcast_dashboard({
            "event": "project_updated",
            "project": project_to_out(project).model_dump(mode="json"),
        })

        # Step 2: Director Script & Dual Storyboards
        await run_director_engine(db, project)

        db.refresh(project)
        await ws_hub.broadcast_dashboard({
            "event": "project_updated",
            "project": project_to_out(project).model_dump(mode="json"),
        })
    except InsufficientCreditsOrQuotaError as exc:
        project = db.query(Project).filter(Project.id == project_id).first()
        if project:
            project.status = "quota_blocked"
            project.error_message = exc.message
            db.commit()
            db.refresh(project)
            await ws_hub.broadcast_dashboard({
                "event": "project_quota_blocked",
                "code": exc.code,
                "step": exc.step,
                "detail": exc.message,
                "project": project_to_out(project).model_dump(mode="json"),
            })
    except Exception as exc:
        project = db.query(Project).filter(Project.id == project_id).first()
        if project:
            project.status = "error"
            project.error_message = str(exc)
            db.commit()
            db.refresh(project)
            await ws_hub.broadcast_dashboard({
                "event": "project_updated",
                "project": project_to_out(project).model_dump(mode="json"),
            })
    finally:
        db.close()
