"""REA Video routes — competitor video reverse-engineering."""

from __future__ import annotations

import threading
import time
import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from services.rea.analyzer import analyze, generate_ideas

rea_router = APIRouter(prefix="/rea", tags=["rea"])

_JOBS: dict[str, dict] = {}
_LOCK = threading.Lock()
_MAX_JOBS = 50


class AnalyzeRequest(BaseModel):
    url: str = Field(min_length=8)
    deep: bool = False
    language: str = "id"


class IdeasRequest(BaseModel):
    topic: str = Field(min_length=2)
    language: str = "id"
    hooks: list[str] = []
    count: int = Field(default=10, ge=1, le=20)


def _run_job(job_id: str, req: AnalyzeRequest) -> None:
    with _LOCK:
        _JOBS[job_id].update(status="running", started_at=time.time())
    try:
        result = analyze(req.url, deep=req.deep, language=req.language)
        with _LOCK:
            _JOBS[job_id].update(status="done", result=result, finished_at=time.time())
    except Exception as e:
        with _LOCK:
            _JOBS[job_id].update(status="error", error=str(e)[:500], finished_at=time.time())


@rea_router.post("/analyze")
def start_analysis(req: AnalyzeRequest):
    """Queue a competitor-video analysis. Poll GET /rea/jobs/{id} for the result."""
    job_id = uuid.uuid4().hex[:12]
    with _LOCK:
        if len(_JOBS) >= _MAX_JOBS:
            oldest = min(_JOBS, key=lambda k: _JOBS[k]["created_at"])
            _JOBS.pop(oldest, None)
        _JOBS[job_id] = {"id": job_id, "status": "queued", "url": req.url,
                         "created_at": time.time(), "result": None, "error": None}
    threading.Thread(target=_run_job, args=(job_id, req), daemon=True).start()
    return {"job_id": job_id, "status": "queued"}


@rea_router.get("/jobs")
def list_jobs():
    with _LOCK:
        jobs = sorted(_JOBS.values(), key=lambda j: j["created_at"], reverse=True)
        return {"jobs": [
            {"id": j["id"], "status": j["status"], "url": j["url"],
             "title": (j.get("result") or {}).get("title", ""), "created_at": j["created_at"],
             "error": j.get("error")}
            for j in jobs
        ]}


@rea_router.get("/jobs/{job_id}")
def get_job(job_id: str):
    with _LOCK:
        job = _JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="job not found")
        return job


@rea_router.post("/ideas")
def ideas(req: IdeasRequest):
    return {"topic": req.topic, "ideas": generate_ideas(req.topic, req.language, req.hooks, req.count)}
