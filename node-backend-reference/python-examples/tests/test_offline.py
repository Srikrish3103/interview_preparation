"""Runs without any service: retry, circuit breaker, Lambda partial batch, JWT/validation."""

import importlib
import json

import pytest

retry = importlib.import_module("01_retry_backoff")
cb_mod = importlib.import_module("02_circuit_breaker")
lam = importlib.import_module("10_lambda_sqs_handler")
auth = importlib.import_module("11_jwt_auth_validation")


def test_backoff_doubles_and_is_capped():
    no_jitter = lambda: 0.5  # rand()*2-1 == 0 -> no jitter
    assert retry.backoff_delay(1, 200, rand=no_jitter) == 200
    assert retry.backoff_delay(2, 200, rand=no_jitter) == 400
    assert retry.backoff_delay(3, 200, rand=no_jitter) == 800
    assert retry.backoff_delay(20, 200, max_ms=30_000, rand=no_jitter) == 30_000


def test_jitter_stays_within_20_percent():
    for r in (0.0, 0.99):
        d = retry.backoff_delay(3, 200, rand=lambda: r)
        assert 640 <= d <= 960


def test_with_retry_succeeds_after_transient_failures():
    class Flaky(Exception):
        pass

    calls = []

    def fn(attempt):
        calls.append(attempt)
        if attempt < 3:
            raise Flaky()
        return "ok"

    assert retry.with_retry(fn, max_attempts=5, base_ms=1, sleep=lambda s: None) == "ok"
    assert calls == [1, 2, 3]


def test_with_retry_stops_on_non_retryable_error():
    calls = []

    def fn(attempt):
        calls.append(attempt)
        raise ValueError("permanent")

    with pytest.raises(ValueError):
        retry.with_retry(fn, max_attempts=5, base_ms=1, should_retry=lambda e: False, sleep=lambda s: None)
    assert calls == [1]


def test_circuit_opens_after_threshold_then_half_opens():
    now = [0.0]
    cb = cb_mod.CircuitBreaker(failure_threshold=2, cooldown_s=10, now=lambda: now[0])

    def broken():
        raise ConnectionError()

    for _ in range(2):
        with pytest.raises(ConnectionError):
            cb.call(broken)
    assert cb.current_state == "OPEN"
    with pytest.raises(cb_mod.CircuitOpenError):
        cb.call(lambda: "never runs")

    now[0] = 11.0
    assert cb.current_state == "HALF_OPEN"
    assert cb.call(lambda: "recovered") == "recovered"
    assert cb.current_state == "CLOSED"


def test_lambda_returns_only_failed_message_ids():
    event = {"Records": [
        {"messageId": "m1", "body": json.dumps({"tenantId": "t1"})},
        {"messageId": "m2", "body": "{not json"},
        {"messageId": "m3", "body": json.dumps({"no": "tenant"})},
    ]}
    assert lam.handler(event) == {"batchItemFailures": [{"itemIdentifier": "m2"}, {"itemIdentifier": "m3"}]}


def test_password_hash_round_trip():
    h = auth.hash_password("correct horse")
    assert auth.check_password("correct horse", h)
    assert not auth.check_password("wrong", h)


def test_token_round_trip_and_claims():
    token = auth.issue_token("u1", "t1", "admin")
    claims = auth.verify_token(token)
    assert claims["sub"] == "u1" and claims["tid"] == "t1" and claims["role"] == "admin"


def test_signup_validation_rejects_bad_email_and_short_password():
    from pydantic import ValidationError

    with pytest.raises(ValidationError) as err:
        auth.SignupBody(tenant_name="Acme", email="nope", password="short")
    fields = {e["loc"][0] for e in err.value.errors()}
    assert fields == {"email", "password"}


def test_signup_normalises_email():
    body = auth.SignupBody(tenant_name="Acme", email="  Ops@Example.COM ", password="longenough")
    assert body.email == "ops@example.com"
