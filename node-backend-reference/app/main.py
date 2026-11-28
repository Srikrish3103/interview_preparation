# TOPIC: REST API design with FastAPI (routes, validation, status codes, OpenAPI docs at /docs).
from fastapi import Depends, FastAPI, HTTPException, Header
from pydantic import BaseModel, Field

from app import auth, cache, db, rate_limit, retry, worker

app = FastAPI(title="Notes API (beginner reference)")
worker.start_worker()


class LoginBody(BaseModel):
    email: str
    password: str


class NoteBody(BaseModel):
    title: str = Field(min_length=1, max_length=100)  # validation: bad input gets a 422 automatically


def limited(tenant: str = Depends(auth.current_tenant)) -> str:
    if not rate_limit.allow(tenant):
        raise HTTPException(status_code=429, detail="too many requests")
    return tenant


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/login")
def login(body: LoginBody):
    token = auth.check_login(body.email, body.password)
    if token is None:
        raise HTTPException(status_code=401, detail="wrong email or password")
    return {"accessToken": token, "tokenType": "Bearer"}


@app.post("/notes", status_code=201)
def create_note(body: NoteBody, tenant: str = Depends(limited)):
    note_id = retry.retry(lambda: db.add_note(tenant, body.title))  # retry a flaky write
    cache.clear(f"notes:{tenant}")  # the cached list is now stale
    return {"id": note_id, "title": body.title}


@app.get("/notes")
def list_notes(tenant: str = Depends(limited)):
    return cache.get_or_load(f"notes:{tenant}", lambda: db.list_notes(tenant))  # cache-aside


@app.post("/jobs", status_code=202)
def submit_job(payload: str, job_id: str = Header(alias="Idempotency-Key"), tenant: str = Depends(limited)):
    worker.jobs.put({"id": job_id, "payload": f"{tenant}:{payload}"})  # async: return right away
    return {"accepted": True, "jobId": job_id}


@app.get("/jobs/results")
def job_results(tenant: str = Depends(limited)):
    worker.jobs.join()  # wait until the queue is empty (demo only)
    return {"results": [r for r in worker.results if r.startswith(tenant.upper())]}
