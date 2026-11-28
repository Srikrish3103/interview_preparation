# TOPIC: Testing an API (no real server needed; TestClient calls the app directly).
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def login(email="alice@demo.dev", password="password123") -> dict:
    token = client.post("/login", json={"email": email, "password": password}).json()["accessToken"]
    return {"Authorization": f"Bearer {token}"}


def test_health():
    assert client.get("/health").json() == {"status": "ok"}


def test_wrong_password_is_rejected():
    assert client.post("/login", json={"email": "alice@demo.dev", "password": "x"}).status_code == 401


def test_notes_need_a_token():
    assert client.get("/notes").status_code == 401


def test_create_and_list_note():
    client.post("/notes", json={"title": "buy milk"}, headers=login())
    titles = [n["title"] for n in client.get("/notes", headers=login()).json()]
    assert "buy milk" in titles


def test_validation_rejects_empty_title():
    assert client.post("/notes", json={"title": ""}, headers=login()).status_code == 422


def test_tenant_isolation():
    client.post("/notes", json={"title": "alice secret"}, headers=login())
    bob_titles = [n["title"] for n in client.get("/notes", headers=login("bob@demo.dev", "secret456")).json()]
    assert "alice secret" not in bob_titles


def test_rate_limit_returns_429():
    headers = login("bob@demo.dev", "secret456")
    codes = [client.get("/notes", headers=headers).status_code for _ in range(25)]
    assert 429 in codes


def test_job_is_processed_once_even_if_sent_twice():
    headers = {**login(), "Idempotency-Key": "job-1"}
    client.post("/jobs", params={"payload": "hi"}, headers=headers)
    client.post("/jobs", params={"payload": "hi"}, headers=headers)  # duplicate
    results = client.get("/jobs/results", headers=login()).json()["results"]
    assert results.count("TENANT-A:HI") == 1
