"""Remote job mode: render a spec dispatched by the Worker, upload outputs, report back.

Flow (matches worker/src/render/handlers.ts):
  callback(rendering) -> render -> upload to GCS under output_prefix -> callback(ready | qa_failed)
  any exception -> callback(failed)
Callbacks are HMAC-signed (`t=<unix>,v1=<hex>` over `<t>.<body>`) with RENDER_CALLBACK_SECRET.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from datetime import timedelta
from pathlib import Path

SIGNED_URL_TTL = timedelta(days=7)
UPLOAD_FILES = ("master.mp4", "linkedin_4x5.mp4", "whatsapp.mp4", "telegram.mp4", "thumbnail.jpg", "captions.srt", "manifest.json", "qa.json")


def sign_callback(secret: str, body: str, now: int | None = None) -> str:
    t = int(time.time()) if now is None else now
    digest = hmac.new(secret.encode(), f"{t}.{body}".encode(), hashlib.sha256).hexdigest()
    return f"t={t},v1={digest}"


def post_callback(url: str, secret: str, payload: dict, session=None) -> None:
    import requests  # local import keeps the offline render path dependency-light

    body = json.dumps(payload, separators=(",", ":"))
    r = (session or requests).post(
        url,
        data=body,
        headers={"Content-Type": "application/json", "X-Render-Signature": sign_callback(secret, body)},
        timeout=30,
    )
    if r.status_code >= 400:
        raise RuntimeError(f"callback {payload.get('status')} failed: {r.status_code} {r.text[:300]}")


def upload_outputs(out_dir: Path, prefix: str, bucket) -> dict:
    """Upload deliverables and return {name: {file, sha256, bytes, gcs_uri, signed_url}}."""
    prefix = prefix.strip("/")
    if not prefix.startswith("video-renders/"):
        # Never write into the image archive prefix; its cleanup rules are different.
        raise ValueError("output prefix must start with 'video-renders/'")
    uploaded: dict = {}
    for name in UPLOAD_FILES:
        path = out_dir / name
        if not path.exists():
            continue
        blob = bucket.blob(f"{prefix}/{name}")
        blob.upload_from_filename(str(path))
        uploaded[name] = {
            "file": name,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "bytes": path.stat().st_size,
            "gcs_uri": f"gs://{bucket.name}/{prefix}/{name}",
            "signed_url": blob.generate_signed_url(version="v4", expiration=SIGNED_URL_TTL, method="GET"),
        }
    return uploaded


def _bucket_from_env():
    from google.cloud import storage

    creds = json.loads(os.environ["GOOGLE_CREDENTIALS_JSON"])
    client = storage.Client.from_service_account_info(creds)
    return client.bucket(os.environ["GOOGLE_CLOUD_STORAGE_BUCKET"])


def run_job(spec_text: str, job_id: str, prefix: str, out_dir: Path, tts: str, *, callback_url: str, secret: str,
            gha_run_id: str = "", bucket=None, render_fn=None, post=post_callback,
            topic: str = "", profile: str = "reel_short", llm=None) -> str:
    """Execute one dispatched job. Returns the final status sent to the Worker."""
    from .render import render as default_render

    render_fn = render_fn or default_render

    def notify(status: str, **extra) -> None:
        post(callback_url, secret, {"job_id": job_id, "status": status, "gha_run_id": gha_run_id, **extra})

    try:
        notify("rendering")
        spec_path = out_dir / "spec.json"
        out_dir.mkdir(parents=True, exist_ok=True)
        if topic.strip() and not spec_text.strip():
            # Topic-only job: draft a validated script first (failures are reported via the 'failed' callback).
            from .scriptgen import gemini_llm, generate_script

            script, _ = generate_script(topic.strip(), profile, llm=llm or gemini_llm())
            spec_text = script.model_dump_json(indent=2)
        spec_path.write_text(spec_text)
        manifest = render_fn(spec_path, out_dir / "result", tts=tts)
        outputs = upload_outputs(out_dir / "result", prefix, bucket or _bucket_from_env())
        qa = json.loads((out_dir / "result" / "qa.json").read_text()) if (out_dir / "result" / "qa.json").exists() else None
        status = "ready" if manifest.get("qa_passed") else "qa_failed"
        notify(status, outputs=outputs, qa=qa)
        return status
    except Exception as exc:  # report every failure so the job never sits in 'rendering'
        try:
            notify("failed", error=f"{type(exc).__name__}: {exc}"[:1800])
        except Exception:
            pass
        raise
