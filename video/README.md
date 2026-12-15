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
