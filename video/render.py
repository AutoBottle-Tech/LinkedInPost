"""Deterministic assembly: script JSON -> master MP4, channel variants, captions, QA, manifest.

FFmpeg only (no Remotion in Phase 1). Visuals: kinetic text over animated gradients,
still images with a slow push-in, and local stock clips.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

from . import __version__
from .captions import Word, audio_word_timings, build_ass, build_srt, chunk_words, word_timings
from .profiles import (
    LINKEDIN_CROP_H, LINKEDIN_CROP_Y, MASTER_FPS, MASTER_H, MASTER_W, PALETTE, PROFILES, LOUDNESS_TARGET_LUFS, WHATSAPP_MAX_BYTES,
)
from .qa import run_qa
from .schema import Scene, VideoScript
from .tts import synthesize
from .util import probe_duration, run, sha256_file, sha256_json
from .validate import has_errors, validate_script

CLIP_ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(MASTER_FPS), "-an"]


def _ff(args: list[str], cwd: Path | None = None) -> subprocess.CompletedProcess:
    return run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args], cwd=cwd)


def scene_clip(scene: Scene, idx: int, dur: float, base: Path, out: Path) -> None:
    v = scene.visual
    if v.type == "kinetic_text":
        c0, c1 = PALETTE[idx % len(PALETTE)]
        _ff(["-f", "lavfi", "-i",
             f"gradients=s={MASTER_W}x{MASTER_H}:r={MASTER_FPS}:c0={c0}:c1={c1}:speed=0.03:duration={dur:.3f}",
             *CLIP_ENC, str(out)])
    elif v.type == "still":
        src = (base / v.asset_path).resolve()
        if v.camera == "push_in":
            vf = (f"scale={MASTER_W * 2}:{MASTER_H * 2}:force_original_aspect_ratio=increase,"
                  f"crop={MASTER_W * 2}:{MASTER_H * 2},"
                  f"zoompan=z='min(1+0.0006*on,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={MASTER_W}x{MASTER_H}:fps={MASTER_FPS},"
                  "format=yuv420p")
        else:
            vf = f"scale={MASTER_W}:{MASTER_H}:force_original_aspect_ratio=increase,crop={MASTER_W}:{MASTER_H},format=yuv420p"
        _ff(["-loop", "1", "-framerate", str(MASTER_FPS), "-i", str(src), "-t", f"{dur:.3f}", "-vf", vf, *CLIP_ENC, str(out)])
    elif v.type == "stock":
        src = (base / v.asset_path).resolve()
        vf = f"scale={MASTER_W}:{MASTER_H}:force_original_aspect_ratio=increase,crop={MASTER_W}:{MASTER_H},fps={MASTER_FPS},format=yuv420p"
        _ff(["-stream_loop", "-1", "-i", str(src), "-t", f"{dur:.3f}", "-vf", vf, *CLIP_ENC, str(out)])
    else:
        raise ValueError(f"unsupported visual type {v.type}")


def loudnorm(src: Path, dst: Path) -> dict:
    """Two-pass EBU R128 normalisation to the channel target. Skips pure silence."""
    # Light compression first: peaky speech otherwise cannot reach the loudness target under
    # the true-peak ceiling and loudnorm silently falls back to dynamic mode (QA caught this).
    pre = "acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2,"
    base = f"loudnorm=I={LOUDNESS_TARGET_LUFS}:TP=-1.5:LRA=11"
    r = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(src), "-af", f"{pre}{base}:print_format=json", "-f", "null", "-"])
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", r.stderr, re.S)
    stats = json.loads(m.group(0)) if m else {}
    if not stats or stats.get("input_i") in ("-inf", None):
        shutil.copy(src, dst)
        return {"normalized": False, "reason": "silent or unmeasurable"}
    af = (f"{pre}{base}:measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:measured_LRA={stats['input_lra']}"
          f":measured_thresh={stats['input_thresh']}:offset={stats['target_offset']}:linear=true")
    _ff(["-i", str(src), "-af", af, "-ar", "44100", str(dst)])
    return {"normalized": True, "measured": stats, "linear": stats.get("normalization_type") == "linear"}


GENERATED_LICENSE = "generated-original-ffmpeg"


def generate_pad(dur: float, out: Path) -> None:
    """Original ambient bed (A minor triad with slow tremolo). Synthesised here, so no third-party licence."""
    d = f"{dur + 1:.3f}"
    _ff(["-f", "lavfi", "-i", f"sine=f=110:d={d}", "-f", "lavfi", "-i", f"sine=f=220:d={d}",
         "-f", "lavfi", "-i", f"sine=f=261.63:d={d}", "-f", "lavfi", "-i", f"sine=f=329.63:d={d}",
         "-filter_complex",
         f"amix=inputs=4:normalize=0,tremolo=f=0.25:d=0.35,lowpass=f=1400,aformat=sample_rates=44100:channel_layouts=mono,"
         f"afade=t=in:d=1.5,afade=t=out:st={max(0.0, dur - 1.5):.3f}:d=1.5",
         "-t", f"{dur:.3f}", str(out)])


def mix_music(voice: Path, music: Path, volume_db: float, dur: float, out: Path) -> None:
    fc = (f"[0:a]asplit=2[v1][v2];"
          f"[1:a]aloop=loop=-1:size=2000000000,atrim=0:{dur:.3f},asetpts=N/SR/TB,volume={volume_db}dB[m];"
          f"[m][v2]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=400[duck];"
          f"[v1][duck]amix=inputs=2:duration=first:normalize=0[o]")
    _ff(["-i", str(voice), "-i", str(music), "-filter_complex", fc, "-map", "[o]", "-ar", "44100", "-ac", "1", str(out)])


def render(script_path: Path, out_dir: Path, tts: str = "espeak", font: str = "DejaVu Sans", skip_qa: bool = False) -> dict:
    script_path = script_path.resolve()
    raw = json.loads(script_path.read_text())
    script = VideoScript.model_validate(raw)
    issues = validate_script(script)
    if has_errors(issues):
        raise ValueError("script failed validation:\n" + "\n".join(str(i) for i in issues if i.level == "error"))
    profile = PROFILES[script.profile]
    base = script_path.parent
    out_dir = out_dir.resolve()  # ffmpeg runs with cwd=work, so relative output paths must not leak in
    out_dir.mkdir(parents=True, exist_ok=True)
    work = out_dir / "work"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()

    # 1. Per-line TTS and real scene durations (a scene grows if its line does not fit).
    scenes_meta, wavs, scene_words, onscreen = [], [], [], []
    t = 0.0
    for i, sc in enumerate(script.scenes):
        declared = sc.end_s - sc.start_s
        wav = work / f"vo_{sc.id}.wav"
        vo_dur = synthesize(tts, sc.voiceover, wav, script.audio.voice.provider_voice_id) if sc.voiceover.strip() else 0.0
        dur = max(declared, vo_dur + 0.25) if vo_dur else declared
        padded = work / f"scene_audio_{sc.id}.wav"
        if vo_dur:
            _ff(["-i", str(wav), "-af", f"apad=whole_dur={dur:.3f}", "-t", f"{dur:.3f}", "-ar", "44100", "-ac", "1", str(padded)])
        else:
            _ff(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", f"{dur:.3f}", str(padded)])
        wavs.append(padded)
        scene_words.append(audio_word_timings(sc.voiceover, wav, t, vo_dur) if vo_dur else [])
        if sc.on_screen_text:
            onscreen.append((t, t + dur, sc.on_screen_text.text, sc.on_screen_text.position))
        clip = work / f"clip_{sc.id}.mp4"
        scene_clip(sc, i, dur, base, clip)
        scenes_meta.append({"id": sc.id, "declared_s": round(declared, 3), "actual_s": round(dur, 3),
                            "vo_s": round(vo_dur, 3), "grew": dur > declared + 0.01})
        t += dur
    total = t

    # 2. Concat audio and video.
    (work / "audio.txt").write_text("".join(f"file '{p.name}'\n" for p in wavs))
    _ff(["-f", "concat", "-safe", "0", "-i", "audio.txt", "-c", "copy", "voice.wav"], cwd=work)
    (work / "video.txt").write_text("".join(f"file 'clip_{sc.id}.mp4'\n" for sc in script.scenes))
    _ff(["-f", "concat", "-safe", "0", "-i", "video.txt", "-c", "copy", "video.mp4"], cwd=work)

    audio_src = work / "voice.wav"
    music = script.audio.music
    music_file: Path | None = None
    music_license = music.license_id
    if music.generated == "pad":
        music_file = work / "pad.wav"
        generate_pad(total, music_file)
        music_license = GENERATED_LICENSE
    elif music.asset_path:
        if not music.license_id:
            raise ValueError("audio.music.asset_path requires audio.music.license_id")
        music_file = (base / music.asset_path).resolve()
    if music_file:
        mix_music(audio_src, music_file, music.volume_db, total, work / "mix.wav")
        audio_src = work / "mix.wav"
    norm = loudnorm(audio_src, work / "final.wav")

    # 3. Captions (burned in; SRT written as a sidecar for channels that take one, never both).
    # Chunk per scene: a caption must never straddle a scene boundary, or words show before they are spoken.
    chunks = [c for words in scene_words for c in chunk_words(words, script.captions.max_words_per_line, profile.caption_max_chars)]
    (work / "captions.ass").write_text(build_ass(chunks, onscreen, script.captions.highlight == "word", font))
    (out_dir / "captions.srt").write_text(build_srt(chunks))

    # 4. Master.
    master = out_dir / "master.mp4"
    _ff(["-i", "video.mp4", "-i", "final.wav", "-vf", "ass=captions.ass", "-map", "0:v", "-map", "1:a",
         "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(MASTER_FPS),
         "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-shortest", str(master)], cwd=work)

    # 5. Variants derived from the master (never re-render per channel).
    variants: dict[str, str] = {"master": master.name}
    dur = probe_duration(master)
    if "whatsapp" in script.channels:
        total_kbps = int(WHATSAPP_MAX_BYTES * 0.9 * 8 / dur / 1000)
        vkbps = max(300, total_kbps - 96)
        wa = out_dir / "whatsapp.mp4"
        _ff(["-i", str(master), "-vf", "scale=720:1280", "-c:v", "libx264", "-preset", "medium", "-b:v", f"{vkbps}k",
             "-maxrate", f"{vkbps}k", "-bufsize", f"{vkbps * 2}k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k",
             "-movflags", "+faststart", str(wa)])
        variants["whatsapp"] = wa.name
    if "linkedin" in script.channels:
        li = out_dir / "linkedin_4x5.mp4"
        _ff(["-i", str(master), "-vf", f"crop={MASTER_W}:{LINKEDIN_CROP_H}:0:{LINKEDIN_CROP_Y}", "-c:v", "libx264",
             "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", str(li)])
        variants["linkedin"] = li.name
    if "telegram" in script.channels:
        tg = out_dir / "telegram.mp4"
        shutil.copy(master, tg)
        variants["telegram"] = tg.name
    thumb = out_dir / "thumbnail.jpg"
    _ff(["-ss", f"{min(1.5, dur / 2):.2f}", "-i", str(master), "-frames:v", "1", "-q:v", "2", str(thumb)])
    variants["thumbnail"] = thumb.name

    # 6. QA + manifest.
    qa = None if skip_qa else run_qa(out_dir, script, variants, expected_duration=total, tts_provider=tts)
    if qa is not None:
        (out_dir / "qa.json").write_text(json.dumps(qa, indent=2))
    manifest = {
        "pipeline_version": __version__,
        "script_id": script.id,
        "script_version": script.script_version,
        "script_sha256": sha256_json(raw),
        "profile": script.profile,
        "channels": script.channels,
        "tts_provider": tts,
        "synthetic_voice": True,
        "disclosure": script.disclosure.model_dump(),
        "validation_warnings": [str(i) for i in issues if i.level == "warn"],
        "scenes": scenes_meta,
        "duration_s": round(dur, 3),
        "loudnorm": norm,
        "assets": [
            {"scene": sc.id, "type": sc.visual.type, "path": sc.visual.asset_path, "license_id": sc.visual.license_id}
            for sc in script.scenes if sc.visual.type != "kinetic_text"
        ] + ([{"type": "music", "path": music.asset_path or "generated:pad", "license_id": music_license}] if music_file else []),
        "outputs": {k: {"file": v, "sha256": sha256_file(out_dir / v), "bytes": (out_dir / v).stat().st_size} for k, v in variants.items()},
        "qa_passed": None if qa is None else qa["passed"],
        "ffmpeg": run(["ffmpeg", "-version"]).stdout.splitlines()[0],
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return manifest
