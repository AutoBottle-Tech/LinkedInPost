# Pacing and structure

See `content-patterns.md` (Reels Hook + Payoff) for the existing guidance; this file adds scene-level structure for the VideoScript schema (`video/schema.py`).

## reel_short, about 20s (6-8 scenes)

| Time | Role | Purpose |
|---|---|---|
| 0-3s | hook | Promise or pattern interrupt |
| 3-6s | context | Why it matters (stakes) |
| 6-16s | beat / payoff | Three beats, one idea each |
| 16-20s | cta | One ask: save or send. Can loop back to the hook line |

## linkedin_b2b, about 60s (10-15 scenes)

| Time | Role | Purpose |
|---|---|---|
| 0-4s | hook | Credible, specific opener |
| 4-12s | context | Problem, with a sourced stat if any |
| 12-48s | beat / payoff | Three-point framework |
| 48-60s | cta | Takeaway, then one ask |

Pacing rules:

* A new visual or text change at least every 2.5 seconds.
* Each scene: one voiceover line, one on-screen text of a few words, one visual.
* Voiceover must fit the scene at the profile speaking rate; the renderer lengthens a scene that does not fit and records it in the manifest, but fix the script instead.
* Keep on-screen text and captions out of the platform UI zones: captions sit in the lower-middle safe area, never the bottom edge.
* Exactly one CTA, after the payoff.
