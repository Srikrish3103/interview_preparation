# TOPIC: Queues, background workers, and idempotency.
# A producer puts jobs in a queue; a worker thread processes them.
# Idempotency: the same job delivered twice must only be processed once.
import queue
import threading

jobs: "queue.Queue[dict]" = queue.Queue()
processed_ids: set[str] = set()
results: list[str] = []
_lock = threading.Lock()


def handle(job: dict) -> None:
    with _lock:
        if job["id"] in processed_ids:
            return  # duplicate delivery: skip it
        processed_ids.add(job["id"])
        results.append(job["payload"].upper())  # the "work"


def run_worker() -> None:
    while True:
        job = jobs.get()
        try:
            handle(job)
        finally:
            jobs.task_done()


def start_worker() -> None:
    threading.Thread(target=run_worker, daemon=True).start()
