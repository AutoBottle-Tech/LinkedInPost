# Video profiles

Source of truth in code: `video/profiles.py`. This file mirrors it for LLM prompts. Numbers are working defaults; speaking rates and safe zones are general practice, not sourced.

## reel_short (Instagram, Telegram, WhatsApp)

* Duration 12-30s, 9:16, 1080x1920, 30 fps.
* Scene max 4s, at most ceil(duration / 2.5) scenes.
* Speaking rate 2.7 words per second (a scene may carry at most 1.1x that).
* On-screen text at most 42 characters per scene. Captions at most 5 words and 28 characters per line.
* Hook text at most 8 words, spoken hook at most 10 words, hook scene ends by 3.0s.
* CTA: send or save, one only, in the last scene.

## linkedin_b2b

* Duration 30-75s. Scene max 6s. Speaking rate 2.4 words per second.
* On-screen text at most 60 characters. Captions at most 6 words and 36 characters per line.
* Credibility-first hooks (specific number, role-addressed). CTA: comment or follow.
* Phase 1 renders only the 9:16 master; a 4:5 LinkedIn variant is not built yet.

## Hard rules for every script

* First scene role is `hook` and has on-screen text (most viewers may watch muted; the share is unsourced here).
* No greetings or throat-clearing in the first 3 seconds ("Hi guys", "Today I'll", "Welcome back").
* Any numeric claim needs an entry in `stats[]` with a source, or `illustrative: true`. Never invent statistics.
* Stock or still assets need a `license_id`. Music needs a `license_id`.
* TTS is synthetic: keep `disclosure.synthetic_voice` true and follow each platform's disclosure rules.
