# TOPIC: Authentication with a signed token (like a simple JWT).
# Login gives you a token; the server checks the signature on every request.
import hashlib
import hmac

from fastapi import Header, HTTPException

SECRET = b"change-me-in-real-life"
USERS = {"alice@demo.dev": ("password123", "tenant-a"), "bob@demo.dev": ("secret456", "tenant-b")}


def make_token(tenant_id: str) -> str:
    sig = hmac.new(SECRET, tenant_id.encode(), hashlib.sha256).hexdigest()
    return f"{tenant_id}.{sig}"


def check_login(email: str, password: str) -> str | None:
    user = USERS.get(email)
    if user is None or user[0] != password:
        return None  # same answer for "no such user" and "wrong password"
    return make_token(user[1])


def current_tenant(authorization: str | None = Header(default=None)) -> str:
    """FastAPI dependency: returns the tenant id, or rejects the request with 401."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="missing token")
    token = authorization.removeprefix("Bearer ")
    tenant_id, _, sig = token.partition(".")
    if not hmac.compare_digest(sig, make_token(tenant_id).split(".", 1)[1]):
        raise HTTPException(status_code=401, detail="bad token")
    return tenant_id
