---
title: Video pipeline (Phase 1 MVP)
description: Script JSON to master MP4, channel variants, QA report and manifest, using FFmpeg only.
ms.date: 2026-12-15
ms.topic: how-to
---

## Usage

```bash
pip install -r video/requirements.txt
sudo apt-get install -y ffmpeg espeak-ng fonts-dejavu-core
python -m video validate video/examples/reel_short.example.json
python -m video render video/examples/reel_short.example.json --out video/out --tts espeak
python -m pytest video -q
```

`--tts espeak` is a robotic offline voice for dry runs only. See `docs/video-pipeline-research.md` section 11 for status and what is not done.

Outputs in `--out`: `master.mp4` (1080x1920), `whatsapp.mp4` (under 16 MB), `telegram.mp4`, `thumbnail.jpg`, `captions.srt`, `qa.json`, `manifest.json`.
Captions are burned into the video; use the SRT only on a channel that takes a sidecar, never both.
Print the script schema with `python -m video schema`.

## Bucket lifecycle

Renders are stored under `video-renders/` and linked with 7 day signed URLs. `python -m video bucket-lifecycle --print` (needs `GOOGLE_CREDENTIALS_JSON` and `GOOGLE_CLOUD_STORAGE_BUCKET`) lists the existing lifecycle rules and flags any Delete rule that could match `video-renders/`: a rule without `matchesPrefix` applies to the whole bucket and could delete renders early or the image archive. `--apply` adds a 14 day Delete rule for `video-renders/` only when no such rule exists (existing rules are preserved); `--force` overrides the refusal. The manual workflow `video_bucket_lifecycle.yml` defaults to a dry run.

`--tts google` uses Google Cloud Text-to-Speech with the `GOOGLE_CREDENTIALS_JSON` service account (no extra secret). Enable the Text-to-Speech API on the GCP project; pick the voice with `VIDEO_TTS_VOICE` (default `en-US-Neural2-D`). Unverified against the live API.
