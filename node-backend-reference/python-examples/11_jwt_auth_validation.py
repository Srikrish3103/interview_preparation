"""
TOPIC: Input validation (pydantic) + JWT login + password hashing (bcrypt).
Mirrors: apps/backend/src/modules/auth/auth.service.ts and auth.schemas.ts (zod in the TS project)

- Validate every request body before it reaches business code. Bad input -> 400 with the field names.
- Passwords: store a bcrypt hash, never the password. bcrypt is deliberately slow.
- JWT claims: sub = user id, tid = tenant id, role. The tenant comes from the token, never from the request body.
- Login gives the same error for "no such user" and "wrong password" (no user enumeration).
"""

import datetime as dt
import os
import re

import bcrypt
import jwt
from pydantic import BaseModel, Field, ValidationError, field_validator

JWT_SECRET = os.environ.get("JWT_SECRET", "change-me-to-a-long-random-value-32chars")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class SignupBody(BaseModel):
    tenant_name: str = Field(min_length=2, max_length=100)
    email: str
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalise_email(cls, v: str) -> str:
        v = v.strip().lower()
        if not EMAIL_RE.match(v):
            raise ValueError("not a valid email")
        return v


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=10)).decode()


def check_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode(), hashed.encode())


def issue_token(user_id: str, tenant_id: str, role: str, expires_in_minutes: int = 60) -> str:
    now = dt.datetime.now(dt.timezone.utc)
    claims = {"sub": user_id, "tid": tenant_id, "role": role, "iat": now, "exp": now + dt.timedelta(minutes=expires_in_minutes)}
    return jwt.encode(claims, JWT_SECRET, algorithm="HS256")


def verify_token(token: str) -> dict:
    # algorithms=[...] pins the algorithm: never accept whatever the token header says
    return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])


if __name__ == "__main__":
    try:
        SignupBody(tenant_name="A", email="not-an-email", password="1")
    except ValidationError as e:
        print("validation errors:", [err["loc"][0] for err in e.errors()])
