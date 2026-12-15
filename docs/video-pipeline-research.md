---
title: Video Pipeline Research
description: Research findings and a phased plan for an end-to-end video creation workflow (idea to publish) across LinkedIn, Instagram, Telegram, and WhatsApp.
ms.date: 2026-12-15
ms.topic: reference
---

## Status and confidence

This is research, not a spec.
Overall confidence is medium-low on numbers and medium-high on architecture.
Most web evidence came from search snippets of vendor and SEO blogs that often contradict each other.
Primary platform pages were mostly not opened.
Treat every item marked UNVERIFIED as something to confirm against official documentation at build time, and keep all limits in config rather than in prompts or code.
Date of research: 2026-12-15.
No repo files were modified other than adding this document.
A skeptical review pass (2026-12-15) corrected repo-fact errors and added missing stages; changes are marked "REVIEW" where they alter a claim.

## 1. Verdict: existing research versus new research

### Already in the repo (reuse, do not redo)

* `content-patterns.md` (Pattern 1, Reels Hook + Payoff, plus Before/After and POV reel templates): 3-second pattern interrupt, 0-3s hook / 3-15s content / final CTA overlay, 10-20s length heuristic, mute-first text overlays, about 50% watch muted.
* `generation-worker/src/modules/viral-patterns/knowledge/platform-algorithms.md`: Reels weight watch time and completion; LinkedIn lists short-form video as a format winner and carousels as dwell-time winners.
* `generation-worker/src/modules/channel-adapter/knowledge/{instagram,linkedin,telegram,whatsapp}-rules.md`: caption limits (Instagram 2,200 chars and no clickable links, LinkedIn about 210 chars before "see more", Telegram and WhatsApp media captions 1,024 chars).
* Copywriting hooks, storytelling narrative structures, and typography readability modules: reusable as inputs to the script and caption stages (reuse mapping is by file name; the files were not all opened, so confirm).

### Gaps (the repo has no knowledge of these)

* No video file specs (codec, size caps, duration) for any channel.
* No video-specific rules for LinkedIn, Telegram, or WhatsApp.
* No YouTube Shorts or TikTok channels or adapters.
* No audio, captions, loudness, music licensing, AI disclosure, or QA guidance.
* No render infrastructure: `.github/workflows/` contains only `linkedin_bot.yml` and `deploy-pages.yml`.
* No video support in existing publishers (REVIEW, verified): `worker/src/integrations/telegram/index.ts` only calls `sendPhoto`, `sendDocument`, and `sendMediaGroup` (no `sendVideo`); a grep of `worker/src/integrations/` found no video or Reels code (only the Telegram file was read closely; confirm Instagram, LinkedIn, and WhatsApp).
* No Telegram approval bot exists (REVIEW, verified): Telegram appears in the repo only as a publish channel and formatting rules. Current approval is the GitHub Pages review dashboard (`frontend/src/features/review`) backed by the Google Sheet status column. Earlier text that said "existing Telegram bot approval pattern" was wrong.

### Newly researched here

Platform specs, scripting structure and schema, AI generation approaches, audio and caption stack, assembly architecture, and QA/compliance (six lenses).
Where this research conflicts with repo heuristics:

* The repo says 10-20s Reels maximize completion. Buffer's analysis of 2.7M Reels (vendor data) found longer videos (90s-3min) reached more. Treat duration as an A/B-tested variable, not a rule.
* The repo's LinkedIn rules are dwell time and comments in the first 60-90 minutes. Vendors say video completion rate dominates for video. Video posts need their own rule block.
* The repo's "up to 50% drop in first 3s" and "80% retention on 10s beats 30% on 60s" figures are unsourced; treat them as heuristics.

## 2. Recommended end-to-end pipeline

One master render, then per-channel derivation.
The script JSON (section 4) is the single source of truth for every stage.

| # | Stage | Input | Output | Runs in |
|---|-------|-------|--------|---------|
| 1 | Idea | Topic row (Google Sheet), persona, goal, existing post | Idea record (topic, angle, goal, channels) | generation-worker (or `worker/`; see section 6 on the two-worker split) |
| 2 | Script | Idea + knowledge modules (hooks, storytelling, viral-patterns, channel-adapter, new video-script) | `VideoScript` JSON, 2-3 hook variants | generation-worker (LLM, zod-validated, repair pass) |
| 2b | Script review (REVIEW: added) | Script JSON | Human edit or approval of the script and hook choice BEFORE any paid generation | Existing review dashboard |
| 3 | Script validation | Script JSON | Pass or fail with reasons (word budgets, one CTA, hook at or under 3s) | generation-worker (code) |
| 4 | Visuals | Scene `visual` blocks | Clips or stills in GCS (stock, AI image-to-video, screen recordings, kinetic text) | Higgsfield MCP or API, stock search, or Actions |
| 5 | Voice and music | Per-line voiceover text, music mood | Per-line TTS audio, music bed with license record | TTS API, licensed library |
| 6 | Alignment and captions | Final VO audio + script | Word timestamps JSON, `.ass` (burn-in), `.srt` (sidecar) | Actions job (WhisperX) |
| 7 | Assembly | Spec JSON + assets + captions | Master MP4 (1080x1920, H.264/AAC, faststart) | Actions job (FFmpeg, optionally Remotion) |
| 8 | Variants | Master MP4 | LinkedIn 4:5 crop, WhatsApp under 16 MB, Telegram, thumbnail | Same Actions job (FFmpeg only) |
| 9 | Automated QA | Master and variants | QA report JSON, pass or fail | Same Actions job (ffprobe, ffmpeg filters, vision LLM) |
| 10 | Human approval | Preview link + manifest summary | Approve, reject, or edit | Existing review dashboard (`frontend/src/features/review`) extended with a video player; a Telegram approval bot would be NEW build, not an existing pattern |
| 11 | Publish | Approved variants, per-channel captions | Published post URLs | `worker/src/integrations/*` (image/text only today; video upload is new work per channel) and `linkedin_bot.py` |
| 12 | Analytics loop | Platform retention data | Hook and variant performance logged, fed back to knowledge | Existing analytics, manual export at first |

Missing stages and cross-cutting concerns (REVIEW: added, not yet designed):

* Asset ingestion and storage: fetching AI or stock clips, recording license and expiry (partly covered by the manifest in section 7).
* Cover or thumbnail selection and per-channel cover text.
* Scheduling: the repo already has cron and a scheduler; video publish must reuse it, not add a second one.
* Failure and rollback: deleting a posted video, and what happens if one channel publishes and another fails.
* Platform processing latency: Instagram and LinkedIn process uploaded video asynchronously; publish must poll for ready status, with timeouts.
* Secrets for new vendors (TTS, stock, video generation) and how they reach Actions versus the Worker.
* Cost tracking: a per-video budget ledger, not only per-call caps.

Key rules:

* Generate TTS per line, not per script, so a bad line can be re-rolled and timing is exact.
* Generate captions from the final mixed audio, not script timings.
* Keep all on-screen text, logos, and captions out of AI generation; render them in assembly.
* Cap QA-failure regeneration at 2-3 retries, then escalate to a human.

## 3. Per-platform spec table

Use a single master: 1080x1920, 9:16, 30 fps, H.264 High, yuv420p, AAC-LC 48 kHz stereo 128-192 kbps, MP4 with `+faststart`, about 8-12 Mbps video.
All figures below come from vendor sources unless marked; verify against official docs.

| Platform | Aspect and size | Duration | File size | Captions and text | Notes |
|----------|-----------------|----------|-----------|-------------------|-------|
| LinkedIn (native organic) | 4:5 (1080x1350) or 9:16; accepted 1:2.4 to 2.4:1 | 3s to 10-15 min (sources conflict); target 30-90s | up to 5 GB | About 210 chars before "see more" (repo); upload SRT where supported | Ads: 500 MB (some sources 200 MB), up to 30 min. UNVERIFIED: full-height 9:16 on desktop feed. |
| Instagram Reels | 9:16, 1080x1920 | Sources conflict (15 or 20 min cap; about 3 min shown to non-followers); target 15-45s default | Not confirmed | 2,200 chars, no clickable links (repo) | Graph API publish needs Business or Creator account and a publicly fetchable `video_url` (UNVERIFIED). Poll container status before `media_publish`. |
| YouTube Shorts | 9:16, 1080x1920 | Up to 3 min (since Oct 2024) | Not confirmed | SRT upload supported | Key metric "viewed vs swiped away". No repo coverage. |
| TikTok | 9:16, 1080x1920 | 3s to 10 min | Conflicting (iOS about 287.6 MB, Android 72 MB, API up to 4 GB; UNVERIFIED) | Not researched | Completion-rate behavior not found (UNVERIFIED). No repo channel. |
| Telegram | MP4 H.264 | 15-60s target | 50 MB on cloud Bot API; local Bot API server reportedly up to 2000 MB (UNVERIFIED) | Caption 1,024 chars | Send with `supports_streaming=true` and width, height, duration params. |
| WhatsApp (Cloud API) | MP4 or 3GP, H.264 + AAC, single or no audio stream | 15-60s target | 16 MB hard cap for video (post-encryption); 100 MB is the general media cap | Caption 1,024 chars | Binding constraint. Needs separate transcode and `faststart`. Status and Channels limits and API access NOT FOUND (UNVERIFIED). |

WhatsApp variant sizing: keep (video + audio bitrate) x duration under about 14 MB; for example, 30s gives roughly 3.5 Mbps total; scale to 720x1280 if needed.

Ranking signals converge on early retention, completion or watch time, and shares or sends.
Instagram: Mosseri (Jan 2025, via Social Media Today) named watch time, likes per reach, and sends per reach as top Reels signals; sends weigh more for non-followers.
Trial Reels go only to non-followers and underperform regular Reels, so compare trial to trial only.

## 4. Script schema

Add a `VideoScript` type (zod) emitted by a new `video-script` module.
Two profiles:

* `reel_short`: 12-30s, scene max 4s, 2.7 words per second, caption line max 28 chars, CTA send or save. Consumer, Instagram, Telegram, WhatsApp.
* `linkedin_b2b`: 30-75s, scene max 6s, 2.4 words per second, burned-in captions plus SRT, CTA comment or follow. Credibility-first hooks (specific number, role-addressed).

Beat templates:

* `reel_short` 20s: 0-3 hook, 3-6 stakes, 6-16 payoff in 3 beats, 16-20 CTA or loop line (6-8 scenes).
* `linkedin_b2b` 60s: 0-4 hook, 4-12 problem with stat, 12-48 three-point framework, 48-60 takeaway and CTA (10-15 scenes).

Schema (abbreviated; all fields shown are proposed):

```json
{
  "schema_version": "1.0",
  "id": "uuid",
  "idea": { "topic": "", "angle": "", "persona_id": "", "goal": "reach|save|click|lead", "source_post_id": null },
  "profile": "reel_short|linkedin_b2b",
  "channels": ["instagram", "linkedin", "telegram", "whatsapp"],
  "language": "en",
  "target": { "duration_s": 20, "aspect": "9:16", "fps": 30 },
  "hook": {
    "formula": "contrarian|number|pov|before_after|result_first|question|mistake|in_medias_res",
    "text": "", "voice": "", "visual": "",
    "variants": [{ "id": "B", "text": "", "formula": "" }]
  },
  "scenes": [{
    "id": 1,
    "role": "hook|context|beat|payoff|cta",
    "start_s": 0, "end_s": 3,
    "voiceover": "",
    "on_screen_text": { "text": "", "emphasis": [], "position": "center|lower_third|top", "animation": "pop|type|fade" },
    "visual": { "type": "ai_video|ai_image|stock|screen_rec|talking_head|kinetic_text|chart", "prompt": "", "search_query": "", "camera": "static|push_in|pan|handheld", "asset_ref": null },
    "transition": "cut|swipe|zoom|none",
    "sfx": [],
    "pattern_interrupt": true
  }],
  "audio": {
    "voice": { "provider_voice_id": "", "style": "conversational", "wpm": 160 },
    "music": { "mood": "", "bpm_range": [90, 120], "duck_db": -14, "volume_db": -22, "license_id": "" }
  },
  "captions": { "mode": "burned_in", "style_id": "", "max_words_per_line": 5, "highlight": "word" },
  "cta": { "type": "comment|send|save|follow|link", "text": "", "spoken": true, "scene_id": 5 },
  "publish": {
    "caption": { "linkedin": "", "instagram": "", "telegram": "", "whatsapp": "" },
    "hashtags": [], "alt_text": "", "cover_text": "", "schedule_hint": ""
  },
  "disclosure": { "ai_generated": false, "realistic_synthetic_media": false, "label_applied": false, "caption_line": "" },
  "qa": { "checks": ["hook<=3s", "vo_fits_scene", "no_scene_over_max", "captions_in_safe_zone", "single_cta"], "brand": { "palette_id": "", "font_id": "" } },
  "meta": { "module_versions": {}, "hook_variant_selected": "A", "script_version": 1, "created_at": "" }
}
```

Validation rules in code (reject and repair before any paid generation):

* Sum of scene durations equals `target.duration_s` within 0.5s.
* `scenes[0].role` is `hook` and `end_s` is 3 or less; first scene on-screen text is non-empty (mute-first).
* Per scene, voiceover words divided by duration is at most `words_per_sec` x 1.1; no scene exceeds the profile maximum.
* Scene count is at most `ceil(total_s / 2.5)`; exactly one CTA, not before the payoff.
* `reel_short` on-screen text is at most 42 chars per scene; hook text at most 8 words; spoken hook at most 10 words.
* Ban list for the first 3s: greetings ("Hi guys"), "Today I'll", "In today's fast-paced world", logo stings.
* Any statistic requires a provenance field or an "illustrative" flag, since the LLM may hallucinate numbers.

Persist `script_version` and `hook_variant` so retention curves can be attributed per hook.
Use captions either burned in or via SRT upload per channel, not both on the same channel (double captions).

## 5. Tooling recommendation, alternatives, and costs

All prices are vendor-sourced and UNVERIFIED; re-check live pricing pages before committing.

| Stage | Recommended | Alternatives | Cost notes |
|-------|-------------|--------------|------------|
| Script | Existing generation-worker plus new `video-script` module, zod structured output | None needed | LLM cost only |
| AI visuals | Still-first: approved key-frame stills (identity locked), then image-to-video in 4-8s clips. Use for B-roll and hook visuals, not the whole video | Veo 3.1 (premium, native audio, about $2.5 per 8s clip via a third party), Kling 3.0 (best value, about $6.99/mo), Runway Gen-4.5 (control), Seedance 2.0 (identity lock), Wan (open weights) | Draft on cheap models, hero shots on premium. Set a per-video credit cap. Do not build on Sora 2 (reportedly shut down; dates conflict). |
| Higgsfield MCP | Optional visuals backend: generate_image, generate_video, generate_audio, Elements (reusable character and brand references), editing room tools | Direct vendor APIs | Not evaluated: model list, credit cost, rate limits, and whether output is fetchable from CI. May be usable only interactively. Check `editing_room_get_prices` and `workspace_credits` first. |
| Stock | Pexels, Pixabay (log licenses) | Storyblocks | Low |
| TTS | ElevenLabs (quality default) | OpenAI TTS (cheaper), Cartesia (low latency), Higgsfield `create_voice` | ElevenLabs about Free / $6 / $22 / $99 per month (UNVERIFIED). Compute from minutes per month. |
| Alignment | WhisperX (forced alignment, word timestamps) | faster-whisper, whisper.cpp, Deepgram, AssemblyAI | Free; CPU runtime on Actions unbenchmarked. Spell out numerals and currency before alignment (WhisperX leaves them untimed). |
| Music | Licensed library with commercial and social terms (Epidemic Sound, Artlist, Soundstripe, Uppbeat) | Meta Sound Collection (manual), AI music (check commercial terms) | Business accounts often cannot use the trending-sound library. |
| Assembly | FFmpeg as default (filtergraph + ASS captions) | Remotion for animated branded captions; MoviePy for prototyping only; Cloudflare Containers; Cloud Run Jobs; hosted APIs (Shotstack, Creatomate, not researched) | FFmpeg no per-render fee. Remotion license: free for individuals and small companies; companies need a paid license. Per-render pricing sources conflict, so confirm at remotion.dev/license. Remotion Lambda is AWS-only. |
| Render plane | GitHub Actions, ubuntu-latest, prebuilt Docker image (ffmpeg, fonts, Chromium if Remotion) | Cloudflare Containers (GA per April 2026 changelog; instance size and disk unverified) | Linux 2-core about $0.006/min after the January 2026 price cut; est. 2-5 runner minutes per 20s video, about $0.01-0.03 (my estimate, UNVERIFIED). REVIEW: this excludes WhisperX model download and transcription time, which on 2-core CPU runners may dominate; benchmark before relying on it. Also confirm whether the repo is private, which makes minutes billable. Public repos free. |
| QA | ffprobe, loudnorm, silencedetect, blackdetect, freezedetect, WhisperX WER, vision LLM on 1 fps frames | c2patool, hosted moderation APIs | Mostly free |
| Publish | Telegram Bot API (in repo), WhatsApp Cloud API, Instagram Graph API, LinkedIn Videos API, YouTube Data API, TikTok Content Posting API | Unified poster API as fallback | Several need app review or business accounts (UNVERIFIED) |

Audio settings (starting points, tune by ear):

* VO loudest; music bed 15-20 dB below VO, sidechain-ducked (release 250-400 ms); high-pass VO at about 80 Hz.
* Final mix two-pass `loudnorm=I=-14:TP=-1.0:LRA=7`. The -14 to -16 LUFS target is consensus of secondary sources, not an official platform spec; verify with test uploads.
* Burn-in captions: one to three words or a short phrase, large bold sans-serif, high-contrast outline, active-word highlight via ASS karaoke tags, minimum 0.7s per chunk, at most about 35 chars per chunk.
* Keep captions out of the bottom 20-25%, top about 14%, and right edge (approximate; verify per platform).

Example master encode:

```text
ffmpeg -i in.mp4 -vf "ass=captions.ass" -c:v libx264 -profile:v high -crf 18 -preset medium \
  -pix_fmt yuv420p -r 30 -c:a aac -b:a 192k -ar 48000 -movflags +faststart out.mp4
```

Normalize every input first (fps=30, even dimensions, `aresample=48000`) to avoid A/V drift from AI clips.

## 6. Architecture fit for this repo

Principle: the Cloudflare Worker cannot run FFmpeg or Chromium, so it stays a thin orchestrator. Rendering happens in GitHub Actions, with assets in GCS and job state in D1.

REVIEW: repo facts that constrain this design (verified in the repo):

* There are two Workers. `worker/` (`linkedin-bot-api`) owns the D1 binding `PIPELINE_DB`, KV, cron, the GCS bucket config, the channel integrations, and the existing GitHub `repository_dispatch` call (`worker/src/index.ts`). `generation-worker/` owns the knowledge modules and has its own D1 migrations. The proposed `render_jobs` table, `/render` endpoints, and dispatch most naturally belong in `worker/`, but the earlier text did not say which. Decide before building.
* `repository_dispatch` already exists for `trigger-draft` and `trigger-publish` in `.github/workflows/linkedin_bot.yml`, which also runs hourly. Reuse that dispatch helper and token handling; do not add a second GitHub token path.
* The Worker reaches GCS through service-account auth in code. "Workload identity federation for Actions" is a new CI auth path and is UNVERIFIED as feasible with the existing GCP setup; existing repository secrets are the lower-risk fallback.
* Large video bodies must not be proxied through the Worker (UNVERIFIED Workers body and CPU limits; check current docs). Move video GCS to platform via signed URL or from Actions.

Proposed additions:

| Path | Purpose |
|------|---------|
| `generation-worker/src/modules/video-script/knowledge/hook-formulas.md` | Hook types mapped to existing `copywriting/hooks.md` |
| `generation-worker/src/modules/video-script/knowledge/pacing-and-structure.md` | Beat templates, scene pacing, CTA placement; reference (not duplicate) `content-patterns.md` |
| `generation-worker/src/modules/video-script/knowledge/profiles.md` | `reel_short` and `linkedin_b2b` values (config, not hardcoded) |
| `generation-worker/src/modules/video-script/` (TS) | `VideoScript` zod type, validators, repair pass |
| `generation-worker/src/modules/video-audio/knowledge/{audio-mix,caption-style,tts-voice}.md` | Loudness, caption, and voice specs |
| `generation-worker/src/modules/channel-adapter/knowledge/*-rules.md` | Add a video section to Instagram and LinkedIn; Telegram and WhatsApp reuse `reel_short` plus size caps |
| `generation-worker/src/modules/viral-patterns/knowledge/platform-algorithms.md` | Add video-specific LinkedIn rule block |
| `.github/workflows/video_render.yml` | Render workflow (`repository_dispatch` event `render_video`) |
| `video/` (Docker image, templates, ffmpeg scripts, QA scripts) | Deterministic render and QA code |
| Worker endpoints | `POST /render` (create job and dispatch), `POST /render/callback` (HMAC-verified), `GET /render/:id` |
| D1 table `render_jobs` | `job_id`, `spec_hash`, `template_id`, `status`, `attempts`, `gha_run_id`, `output_uri`, `qa_report_json`, `channel_variants_json`, `created_at` |

Render job design:

* Worker writes the job row and spec JSON, then POSTs `repos/<owner>/LinkedInPost/dispatches` with `{event_type: "render_video", client_payload: {job_id, spec_uri}}`.
* Actions job: restore cache, authenticate to GCP via workload identity federation (no long-lived JSON keys), download spec and assets, render, run QA, upload to `gs://<bucket>/renders/<hash>.mp4`, callback with HMAC.
* Content-addressed outputs: key is sha256(spec + template version + asset hashes); skip re-render if it exists. Idempotent retries (max 2), dead-letter alert (channel to be chosen; no Telegram alerting exists today), one concurrency group per job, 15 minute timeout. Content addressing is only safe if TTS and AI generation outputs are first stored as assets and hashed; those calls are non-deterministic, so only the deterministic assembly step is cacheable.
* GCS lifecycle rule: delete intermediates after about 7-14 days, keep masters (storage cost of masters not estimated); the existing bucket is an image archive, so use a separate prefix or bucket and make sure lifecycle rules cannot delete existing images; use signed URLs for Instagram `video_url` pulls and channel uploads.
* Job states: queued, rendering, qa_failed, ready, approved, published, failed.
* Per-video manifest JSON stored beside the asset (see section 7).

Cost control: use FFmpeg-only templates for most videos, reserve Remotion for animated-caption templates, cap at 20-30s, render 1080x1920 only, derive variants with FFmpeg, never re-render per channel.

## 7. QA and compliance checklist

Three gates: automated QA (blocking), human approval (default for MVP), then publish.
Never auto-publish photoreal AI video or anything with a real person's face or voice in the MVP.

### Automated gates (thresholds are starting values, tune per channel)

* [ ] Format: 9:16, 1080x1920, H.264 High, AAC, yuv420p, MP4 faststart, constant 30 fps (ffprobe JSON).
* [ ] Duration within per-channel min and max (config); size under the channel cap (WhatsApp under 16 MB, Telegram under 50 MB).
* [ ] Audio present; integrated loudness within -16 to -12 LUFS (target -14), true peak at or below -1 dBTP.
* [ ] Silence: no unplanned gap over about 1s (`silencedetect=noise=-50dB:d=1.0`).
* [ ] No black frames over about 0.2s at start or end; first frame not black (hook visible at t=0); no freeze over 1s (`blackdetect`, `freezedetect`).
* [ ] Caption sync: median offset under 150-250 ms, max under 500 ms, WER versus script under about 10%; captions inside safe zone, two lines max, about 32-42 chars per line.
* [ ] Frame sampling at 1 fps through a vision model: artifacts (hands, garbled text), other-tool watermarks, real-person faces, unsafe content, text legibility. Failures route to human review.
* [ ] Hook visible by t of 1s or less; single CTA; no scene over profile maximum.
* [ ] Accessibility: captions present, contrast at least 4.5:1, transcript in caption or alt text, no flashing over 3 per second.
* [ ] Claims: LLM check for unverified stats, competitor disparagement, medical or financial promises, minors, hateful or political content.

### Human review (review dashboard with video, manifest summary, Approve, Reject, Edit; a Telegram message only if that bot is built)

* [ ] Facts and claims correct; brand voice; CTA appropriate.
* [ ] Disclosure decision made and logged.
* [ ] Music, stock, and font license IDs present.
* [ ] No real-person likeness or cloned voice without a stored written release.
* [ ] Timeout means do not publish.

### Rights and disclosure

* Music: licensed for commercial and social use; keep the receipt in the manifest. Do not use trending or personal-library tracks from a business account.
* AI generator terms: record tier and plan (free tiers often forbid commercial use or watermark).
* Disclosure: if realistic synthetic people, voices, places, or events appear, set the platform AI label (YouTube altered or synthetic question, TikTok toggle, Meta label) and add a plain caption line such as "Made with AI". Obviously stylized animation and AI scriptwriting generally do not need it; log the decision anyway.
* Provenance: preserve C2PA and IPTC metadata through export where possible; do not strip it in the final encode. Platforms auto-label detected AI media regardless of self-disclosure.
* EU AI Act Article 50: transparency duties apply from 2 Aug 2026 (deepfake disclosure by deployers, machine-marking by providers); code of practice and guidelines reportedly published June to July 2026 (secondary sources). This is not legal advice; consult counsel.
* Voice cloning only with documented consent; one consistent brand voice.

### Manifest fields

`id`, `channel`, `script_hash`, `tools[{name, version, prompt}]`, `assets[{type, source, license, url, expiry}]`, `consents[]`, `disclosure{required, label_applied, caption_line}`, `qa{loudness, duration, blackframes, caption_offset, vision_flags}`, `approved_by`, `approved_at`, `published_urls[]`.

### Metrics and testing

* Log per video: 3-second hold, average view duration and percent watched, replays, shares and saves per reach, follows per view, CTR, and for LinkedIn dwell and comment quality.
* Judge against your own 30-day median, not absolute vendor benchmarks (20-25% hook rate and 60% 3s retention are single-blog claims).
* A/B: change one variable at a time (hook line, first frame, caption style, length, CTA); same time slot and audience; evaluate 3s hold and completion at 24-72h; require repeats before promoting a winner into the knowledge modules.
* Write winning and losing hooks back to `content-patterns.md` and the viral-patterns module.

## 8. Phased implementation plan

### Phase 0: decisions and verification (days)

* Time estimates in this plan are guesses with no team-size basis; Phase 2 is likely optimistic given four new publisher implementations and app-review lead times.

* Resolve open questions in section 9 (platform access, Remotion license, Higgsfield CI access, per-channel limits from official docs).
* Choose the first channels. Recommended: Instagram Reels, Telegram, and WhatsApp (consumer, `reel_short`), then LinkedIn.

### Phase 1: MVP, script to approved file, no AI footage (1-2 weeks)

* Add `video-script` module, `VideoScript` zod schema, validators, and profiles in config.
* Visuals limited to stock clips, still images with Ken Burns, and kinetic text (zero AI-video cost and risk).
* TTS per line, WhisperX alignment, ASS captions, FFmpeg master plus WhatsApp and Telegram variants.
* `video_render.yml` with manual `workflow_dispatch` first; output to GCS; automated ffprobe, loudness, and silence gates.
* Human approval through the existing review dashboard (add a video preview) or manually; manual publish for the MVP. The existing Telegram integration is image-only, so even Telegram publish needs a new `sendVideo` path.
* Per-video manifest.

### Phase 2: automation and publishing (2-3 weeks)

* D1 `render_jobs`, Worker endpoints, `repository_dispatch`, HMAC callback, content-addressed caching, retries and alerts.
* Instagram Graph API publish and LinkedIn Videos API upload from signed GCS URLs (new code in `worker/src/integrations/{instagram,linkedin}`; Telegram needs `sendVideo`, WhatsApp needs a video message type). LinkedIn video upload is a multi-part asynchronous flow and may need extra API access (UNVERIFIED).
* Captions and QA extended: caption sync and WER check, vision frame review, blackdetect and freezedetect.
* Video sections added to channel-adapter rules and platform-algorithms.

### Phase 3: AI visuals and optimization (ongoing)

* Still-first AI image-to-video for hook shots and B-roll via Higgsfield or a direct vendor, with Elements as the character and brand store, credit caps, and 2-4 candidates per shot gated by QA.
* Remotion template for animated branded captions if licensing allows.
* Hook A/B testing, retention analytics ingestion, feedback into knowledge modules.
* Add YouTube Shorts (and TikTok if wanted) adapters.

## 9. Open questions and unverified claims

### Open questions

* Which channels first, and are Instagram Business and LinkedIn API access (app review) already in place?
* Is Remotion needed at all, and does the company license apply? Confirm at remotion.dev/license.
* Can Higgsfield MCP output be fetched from GitHub Actions or the Worker, and what are credit costs and models? It may be interactive-only.
* Voice: whose voice, or a stock TTS voice? Is a cloned voice required, and is consent available?
* Brand: faces and avatars in video, or faceless only (stock, kinetic text, AI B-roll)?
* Language: English only, or multilingual captions (fonts and alignment)?
* Where do retention analytics come from (manual export or API)?

### Unverified claims (do not hardcode)

* LinkedIn max duration (10 vs 15 min), 9:16 desktop treatment, whether it penalizes or rewards vertical video, LinkedIn caption upload via API.
* Instagram max Reel length (15 vs 20 min), no sidecar SRT via Graph API, any API duration cap, claimed de-ranking of unlabeled realistic AI media, the 40-60% original-content boost.
* TikTok file size limits and completion-rate behavior.
* ~~Telegram 2000 MB limit on a self-hosted Bot API server.~~ Verified in Phase 0 (section 11).
* WhatsApp Status and Channels video limits and whether business automation can post to them.
* Platform loudness targets (-14 LUFS is a convention; Instagram and TikTok figures conflict).
* Safe-zone percentages, caption timing tolerances, 2.4-2.7 words per second speaking rate (general practice, not from searched sources).
* AI model rankings, prices, clip-length limits, Sora 2 shutdown dates, and the 60-70% text-only consistency claim (Luma).
* ElevenLabs, OpenAI, and Cartesia prices and model names; the Cartesia cost claim.
* GitHub Actions per-minute prices and job limits; Cloudflare Containers instance size and disk. (Worker CPU, memory and request-body limits verified in Phase 0, section 11.)
* The "79% watch on mute" and "85% on LinkedIn" figures (secondhand vendor claims); the repo's own "about 50% watch muted" is likewise unsourced.
* Buffer's 2.7M-Reels analysis and the Mosseri signal claims are secondary; the repo-conflict conclusions in section 1 rest on them.
* Many URLs in section 10 (including future-dated 2026 posts and changelogs) were seen only as search results and not opened; treat them as leads, not citations.
* EU Article 50 code of practice and guideline publication dates (secondary sources); YouTube auto-labeling from May 2026; LinkedIn AI-label behavior (sources conflict).
* "A person visible within 3s improves retention" is Facebook Reels data; transfer to Instagram and LinkedIn is unverified.
* Repo reuse mapping for copywriting, storytelling, and typography modules is by file name; those modules exist under `generation-worker/src/modules/` but their contents were not opened.
* Higgsfield assessment is based on tool names and server instructions only; no generations or price queries were run.
* WhisperX runtime on Actions CPU runners (unbenchmarked).

## 11. Phase 0 results and Phase 1 status

### Phase 0: verified against official docs (fetched 2026-12-15)

| Claim | Result | Source |
|---|---|---|
| Telegram upload limits | Default Bot API: 50 MB for files; local Bot API server: up to 2000 MB. `sendVideo` exists. | core.telegram.org/bots/api |
| Instagram publishing | Container with `media_type=REELS` and a **public** `video_url`; resumable upload via `rupload.facebook.com`; poll `status_code` before publish; 100 API-published posts per 24h. Max Reel length not stated on the page: still unverified. | developers.facebook.com content-publishing guide |
| LinkedIn video upload | Videos API: initialize upload, PUT parts of about 4 MB, finalize with part ETags; captions file and thumbnail supported; scope `w_member_social`. Max duration not found on the page: still unverified. | learn.microsoft.com Videos API |
| Worker limits | Paid: 5 min CPU, 128 MB memory; request body 100 MB (Free, Pro). Confirms the Worker must not proxy video bodies. | developers.cloudflare.com Workers limits |
| FFmpeg filters needed | `ass`, `loudnorm`, `silencedetect`, `blackdetect`, `freezedetect`, `gradients`, `zoompan`, `sidechaincompress` all present in FFmpeg 6.1.1. | local check |

Still open (cannot be resolved from this sandbox or needs a human decision):

* Remotion license: the license page is only an index, the pricing pages were not read. Phase 1 does not use Remotion.
* Higgsfield from CI: only an interactive MCP surface was seen; no evidence of a non-interactive API key path. Not needed until Phase 3.
* Instagram and LinkedIn app review and API access, TTS vendor and price, voice consent, faceless vs avatar: need the owner's decision.
* WhisperX on Actions: model downloads are not reachable from the dev sandbox, so it was not benchmarked. MVP uses TTS-duration word timing instead (approximate).

### Live-channel video publishers: review status (2026-12-15)

The official docs on developers.facebook.com, learn.microsoft.com and core.telegram.org could not be fetched in this sandbox (host not allowed), so the publishers were NOT re-verified against them. Only change made: Instagram container polling also requests `status` so an ERROR carries Meta's error subcode (listed in Meta's IG Container reference, seen via search snippet only). Still unverified: Reel size/duration limits and whether to poll once per minute, LinkedIn part size, ETag format, `uploadedPartIds` and status values, WhatsApp 16 MB / codec limits, Telegram's separate limit for URL-fetched media, and whether blocking polling (up to 5 min) should move to an alarm-driven step.

### Phase 1: built

Code is in `video/` (Python, run in GitHub Actions):

* `schema.py` / `validate.py`: `VideoScript` (pydantic) and the validation rules from section 4 (hook by 3s, words per second, one CTA, stat provenance, asset and music licenses, disclosure).
* `tts.py`: per-line TTS (`espeak` offline for dry runs, `silent`, `openai` untested, `google` unverified live: Cloud Text-to-Speech REST authenticated with the existing `GOOGLE_CREDENTIALS_JSON` service account, voice from `VIDEO_TTS_VOICE`, default `en-US-Neural2-D`; the Text-to-Speech API (texttospeech.googleapis.com) must be enabled on the GCP project).
* `captions.py`: word timing, karaoke ASS (burned in) and SRT sidecar.
* `render.py`: kinetic-text, still and stock scenes, optional ducked music, two-pass loudness, master plus WhatsApp, Telegram and thumbnail variants, manifest.
* `qa.py`: codec, resolution, fps, duration, faststart, per-channel size, loudness, true peak, silence, black frames, frozen video.
* `.github/workflows/video_render.yml`: manual `workflow_dispatch`, uploads the render as an artifact.
* `generation-worker/src/modules/video-script/knowledge/*.md`: profiles, hook formulas, pacing, for the Phase 2 LLM script stage (not wired into TypeScript yet).

Verified locally: 16 tests pass; the example script renders in about 30s and passes QA. QA caught a real defect during development: peaky speech could not reach -14 LUFS under the true-peak ceiling, so loudnorm fell back to dynamic mode (-16 LUFS). A compressor stage was added before normalization.

Not done in Phase 1 (by design or not possible here):

* The workflow file has not run on a real GitHub runner.
* The `google` TTS provider is covered by mocked-HTTP unit tests only; it has not been called against the live API, and the Text-to-Speech API must be enabled on the project first. The `openai` TTS provider is untested; `espeak` output is robotic and must not be published.
* Word timing is measured from the real per-line audio (`video/alignment.py`: ffmpeg silencedetect finds leading/trailing silence and internal pauses; words are spread over the voiced segments by syllable weight, with breaks snapped to the pauses; karaoke tags hold across pauses). Falls back to length-proportional timing for silent audio. Inside a voiced segment it is still an estimate, not forced alignment.
* The 4:5 LinkedIn variant, upload to GCS, D1 job table, dashboard video preview and any publishing are Phase 2.
* Human approval is manual for now: download the artifact, review, post by hand.

The first run of `video_render.yml` on a real GitHub runner failed: a relative `--out` path broke FFmpeg calls that run from the work directory. Local tests only used absolute paths. Fixed (output dir is resolved) with a regression test, so the "not run on a real runner" caveat above is now resolved for the manual path.

### Phase 2a: built (render jobs, video publishers, approval gate)

Worker (`worker/src/render/`, `worker/src/integrations/*/video.ts`, migration `0011_render_jobs.sql`):

* `POST /internal/render-jobs` (scheduler secret): validates a `VideoScript`, hashes the canonical spec, reuses an identical in-flight job unless `force`, inserts a `render_jobs` row and sends `repository_dispatch` event `render_video` through the existing `triggerGithubAction` (no second GitHub token path). A dispatch failure marks the job `failed`.
* `POST /internal/render-callback`: HMAC-SHA256 signed (`t=<unix>,v1=<hex>` over `<t>.<body>`, 5 minute window). A state machine allows only valid moves; clients may only report `rendering`, `ready`, `qa_failed`, `failed`, never `approved` or `published`.
* `POST /internal/render-publish` (scheduler secret): needs `approve: true` on a `ready` job (the human approval gate), publishes each requested channel at most once (`publish_json`, so retries never double-post), records per-channel failures, and sets `published` only when every requested channel succeeded.
* `POST /internal/render-job-status`.
* Publishers: Telegram `sendVideo` (50 MB check, long captions sent as a follow-up message), Instagram Reels (`REELS` container, waits for `FINISHED`, refuses to publish on timeout or `ERROR`), WhatsApp video by link, LinkedIn Videos API (initialize, PUT parts with ETags, finalize, wait for `AVAILABLE`, then post).

Actions (`video/remote.py`, `video_render.yml`, `video_ci.yml`):

* `repository_dispatch` `render_video` runs `python -m video job`: callback `rendering`, render, upload to GCS under `video-renders/<job_id>/` (refuses any other prefix), signed 7 day URLs, callback `ready` or `qa_failed` (or `failed` on any exception). The spec reaches Python only through an environment variable.
* CI on pull requests: video pytest, Worker typecheck and vitest.

Verified here: 33 Worker tests (real SQL on an in-memory SQLite, including the migration) and 22 video tests pass, `tsc` is clean, and a cross-language test proves the Python and TypeScript HMAC signatures match.

Not verified and not done:

* The four publishers are tested only against mocked HTTP. No live Telegram, Instagram, WhatsApp or LinkedIn call was made (no credentials here). The LinkedIn and Instagram video flows follow the official docs but are the likeliest to need adjustment on first live run.
* Dispatch to a real runner, GCS upload with signed URLs and the signed callback have not run end to end: they need the setup below.
* Video publishing uses the shared workspace credentials only, not per-user tokens.
* No dashboard UI for video preview or approval yet (approval is the `approve: true` call).
* Music: `audio.music.generated: "pad"` produces an original synthesised bed (licence id `generated-original-ffmpeg`, no third-party rights) mixed under the voice with sidechain ducking; tested. Licensed files still need `asset_path` + `license_id`.
* The LinkedIn variant is a 1080x1350 centre crop of the master (`linkedin_4x5.mp4`, used for LinkedIn posts); top text and captions are positioned to survive the crop. Captions are chunked per scene so they never straddle a scene boundary (regression-tested).
* Idea to script: `video/scriptgen.py` (`python -m video generate --topic ...`, also a `topic` input on the manual workflow) drafts a `VideoScript` with Gemini using the knowledge files, then validates it and feeds exact validation errors back for up to 3 repair attempts; nothing unvalidated reaches the render stage. Tested with a mocked LLM (9 tests); the Gemini REST call itself is untested (no key here), and the default model name is an assumption: set `GOOGLE_MODEL`.
* WhisperX forced alignment (true per-word times) and a real TTS voice (needs a vendor decision) are still open.

To turn it on (needs an owner):

1. Apply migration `0011_render_jobs.sql` to the D1 database.
2. Set the same random `RENDER_CALLBACK_SECRET` as a Worker secret and as a GitHub Actions secret.
3. Confirm `VITE_WORKER_URL`, `GOOGLE_CREDENTIALS_JSON` and `GOOGLE_CLOUD_STORAGE_BUCKET` exist for the `video_render.yml` environment, and that bucket lifecycle rules cannot touch the `video-renders/` prefix or the existing image prefix.
4. Choose a TTS provider and set `VIDEO_TTS_PROVIDER` (default `espeak` is a robotic test voice).

### Review gaps (audit of the render pipeline)

Fixed, each with a test:

* Jobs stuck in `queued`/`rendering` (runner crash, dropped callback): the Worker cron (`scheduled`) now calls `sweepStaleJobs`, marking jobs with no update for 45 minutes `failed` with a "Timed out" error. A late `ready` callback for a swept job is rejected with 409 (`failed` only goes back to `queued`); re-render instead.
* Signed URL expiry: GCS signed URLs last 7 days. `publish` now reads `X-Goog-Date`/`X-Goog-Expires` from the URL and records a per-channel failure ("expired ... re-render") instead of handing a dead URL to a platform.

Reviewed, no change needed: callback replay (HMAC with a 5 minute window; same-status replays are harmless, out-of-order ones return 409), spec size limit (413 with the byte limit in the message, shown by the Videos page error path), frontend polling stops on non-active statuses.

Open, not fixed:

* Fixed: a runner `failed` callback can no longer overwrite a job that is already ready, qa_failed-retried, approved or published (returns 409).
* Fixed: each signed callback is accepted once (`render_callback_nonces`, migration 0012, pruned by cron), so a captured signature cannot be replayed.
* Fixed: the stale-job threshold is configurable with the `RENDER_STALE_MINUTES` Worker variable (5 to 720, default 45); real runner timing data would still help tune it.
* Expiry detection relies on the GCS v4 query parameters; behaviour against real signed URLs was not exercised here.

### Bucket lifecycle safety

`python -m video bucket-lifecycle --print|--apply` (`video/bucket_lifecycle.py`) builds a Delete rule for `video-renders/` at 14 days (signed URLs last 7) and checks existing rules first: any Delete rule without `matchesPrefix` (whole bucket, could delete renders early or the image archive) or with an overlapping prefix is flagged, and `--apply` refuses unless `--force`. Existing rules are preserved and the call is idempotent. Manual workflow `video_bucket_lifecycle.yml` (input `apply`, default dry run). Verified: unit tests with fake bucket objects. Not verified: a run against the real bucket (no credentials here); rule shape follows the google-cloud-storage `lifecycle_rules` dicts.

## 10. Sources

Repo files (read):

* `content-patterns.md` (Pattern 1 Reels Hook + Payoff, Before/After and POV reel templates)
* `generation-worker/src/modules/viral-patterns/knowledge/platform-algorithms.md`
* `generation-worker/src/modules/channel-adapter/knowledge/{instagram,linkedin,telegram,whatsapp}-rules.md`
* `.github/workflows/` (directory listing only)

Platforms and specs (mostly vendor or secondary unless noted):

* <https://www.linkedin.com/help/linkedin/answer/85306> (LinkedIn help, official)
* <https://quso.ai/blog/linkedin-video-specs>
* <https://blog.hubspot.com/sales/linkedin-video-specs>
* <https://www.visla.us/blog/guides/linkedin-video-in-2026-whats-working-and-how-to-make-it/>
* <https://ligosocial.com/en/blog/linkedin-video-post-best-practices>
* <https://buffer.com/library/instagram-reels-length>
* <https://metricool.com/instagram-reels-guide/>
* <https://www.socialmediatoday.com/news/instagram-shares-algorithm-2025/738034/>
* <https://www.planoly.com/blog/which-trial-reel-metrics-matter>
* <https://dev.to/stklen/instagram-reels-algorithm-2026-the-3-official-ranking-factors-mme>
* <https://vidiq.com/blog/post/youtube-shorts-algorithm/>
* <https://www.adobe.com/express/learn/blog/youtube-shorts-length-study>
* <https://wyzowl.com/social-media-video-specs/>
* <https://www.heyorca.com/blog/tiktok-media-specs-best-practices-2026>
* <https://www.shopify.com/blog/tiktok-video-size>
* <https://core.telegram.org/bots/api/methods/sendvideo.md> (official)
* <https://github.com/tdlib/telegram-bot-api/issues/671>
* <https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/video-messages> (official)
* <https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media> (official)
* <https://www.twilio.com/docs/whatsapp/guidance-whatsapp-media-messages.md>

Scripting:

* <https://www.opus.pro/blog/ideal-linkedin-video-length-format-for-retention>
* <https://www.opus.pro/blog/linkedin-video-hooks-formulas>
* <https://www.opus.pro/blog/linkedin-video-caption-subtitle-best-practices>
* <https://www.opus.pro/blog/instagram-reels-hook-formulas>
* <https://dev.to/bulkdl/hook-engineering-the-science-of-the-first-3-seconds-in-short-form-video-2026-2jp9>
* <https://playplay.com/blog/video-hooks/>
* <https://www.oktopost.com/blog/b2b-short-form-video-engagement/>
* <https://kapwing.com/resources/linkedin-video-size-guide-aspect-ratios-resolution-length-and-best-practices-3>
* <https://clipchamp.com/en/blog/linkedin-guide/>
* <https://shootsta.com/blog/linkedin-video-best-practices-b2b-teams>
* <https://www.marketingdive.com/news/instagram-reels-tips-3-minutes-unfiltered-nyc/742335/>

AI generation:

* <https://dev.to/tekmag/veo-31-vs-runway-gen-45-vs-kling-30-best-ai-video-generator-compared-2026-14bl>
* <https://dev.to/genra_ai/top-6-ai-video-generators-in-2026-feb-update-log>
* <https://higgsfield.ai/blog/best-ai-video-generators-2026>
* <https://www.wavespeed.ai/blog/posts/best-ai-video-generator-2026/>
* <https://aimlapi.com/blog/best-ai-video-generators>
* <https://fal.ai/learn/tools/ai-video-generators>
* <https://runwayml.com/resources/ai-character-references-tips>
* <https://runwayml.com/resources/create-consistent-ai-characters>
* <https://www.renderforest.com/blog/maintain-character-consistency-ai-videos>
* <https://capcut.com/create/character-consistency-ai-video-clips-reference-images>
* <https://invideo.io/faq/how-many-reference-images-do-you-need-for-consistent-ai/>
* <https://lumalabs.ai/news/ai-character-prompts>
* <https://dev.to/julykk/how-to-keep-characters-consistent-in-ai-video-generation-1nad>
* Higgsfield MCP tool list and server instructions in the session environment (not independently verified)

Audio and captions:

* <https://github.com/m-bain/whisperx> and <https://arxiv.org/abs/2303.00747> (WhisperX, primary)
* <https://pypi.org/project/whisperx>
* <https://elevenlabs.io/blog/elevenlabs-vs-openai> (vendor)
* <https://elevenlabs.io/blog/openai-tts-alternatives> (vendor)
* <https://fast.io/resources/best-ai-text-to-speech-tools-2026/>
* <https://dev.to/leanvox/tts-api-pricing-in-2026-i-went-through-every-provider-so-you-dont-have-to-bem>
* <https://openclip.app/learn/audio-normalization>
* <https://www.forasoft.com/learn/audio-for-video/articles-audio/lufs-targets-per-platform-2026>
* <https://dev.to/arthurvalle1_a2586dd2b4bc/mastering-for-reels-tiktok-and-youtube-shorts-the-lufs-14-standard-2ck5>
* <https://developers.facebook.com/docs/instagram-platform/content-publishing/audio-api/> (Meta, official)
* <https://www.soundstripe.com/blogs/instagram-music-library>
* <https://mubert.com/blog/instagram-ai-label-realistic-content-recommendations>

Assembly:

* <https://www.remotion.dev/docs/ssr>
* <https://www.remotion.dev/docs/license/faq>
* <https://www.remotion.dev/docs/lambda>
* <https://developers.cloudflare.com/containers/pricing/>
* <https://developers.cloudflare.com/changelog/post/2026-02-25-higher-container-resource-limits/>
* <https://developers.cloudflare.com/changelog/post/2026-04-13-containers-sandbox-ga/>
* <https://developers.facebook.com/documentation/video-api/guides/reels-publishing> (Meta, official)
* <https://help.instagram.com/1038071743007909> (Instagram help, official)
* <https://adaptlypost.com/blog/instagram-reels-api-max-length-file-size>
* <https://github.blog/changelog/2025-12-16-coming-soon-simpler-pricing-and-a-better-experience-for-github-actions/>
* <https://resources.github.com/actions/2026-pricing-changes-for-github-actions/>
* <https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions>

QA and compliance:

* <https://metricool.com/how-to-label-ai-content/>
* <https://blog.youtube/news-and-events/improving-ai-labels-viewers-creators/>
* <https://thenextweb.com/news/youtube-will-now-automatically-label-ai-generated-videos-whether-creators-disclose-them-or-not>
* <https://www.socialpilot.co/blog/eu-ai-act-social-media-compliance>
* <https://iptc.org/news/ai-disclosure-on-social-media-a-work-in-progress/>
* <https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content> (EU, official)
* <https://www.orrick.com/en/Insights/2026/08/EU-AI-Act-Transparency-OBLIGATIONS-for-AI-Generated-Content-Article-50>
* <https://techpolicy.press/the-eus-ai-transparency-code-of-practice-explained>
* <https://merlin.obs.coe.int/article/10565>
* <https://workflow.frame.io/guide/loudness-for-youtube>
* <https://dev.to/masonwritescode/two-pass-loudness-normalization-with-ffmpeg-loudnorm-the-right-way-1nm3>
* <https://opus.pro/blog/best-loudness-normalizers>
