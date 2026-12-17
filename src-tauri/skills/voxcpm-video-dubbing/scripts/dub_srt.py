#!/usr/bin/env python3
"""Batch-dub an SRT file into a timestamp-aligned WAV using local VoxCPM."""
import argparse
import json
import os
import random
import re
import subprocess
import tempfile
import time
from dataclasses import dataclass

import numpy as np
import soundfile as sf
import torch


SPEAKER_TAG_RE = re.compile(r"^\s*\[([A-Za-z0-9_\- ]{1,32})\]\s*")


@dataclass
class SrtItem:
    index: int
    start: float
    end: float
    text: str
    speaker: str | None = None


def resolve_path(p: str | None) -> str | None:
    if not p:
        return None
    return os.path.abspath(os.path.expanduser(p))


def parse_ts(ts: str) -> float:
    h, m, s_ms = ts.strip().split(":")
    s, ms = s_ms.replace(".", ",").split(",")
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0


def parse_srt(path: str) -> list[SrtItem]:
    with open(path, "r", encoding="utf-8-sig") as f:
        raw = f.read().replace("\r\n", "\n")
    blocks = re.split(r"\n\s*\n", raw.strip())
    items: list[SrtItem] = []
    for block in blocks:
        lines = [ln.strip() for ln in block.split("\n") if ln.strip()]
        if len(lines) < 3:
            continue
        m = re.match(
            r"(\d{2}:\d{2}:\d{2}[,\.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,\.]\d{3})",
            lines[1],
        )
        if not m:
            continue
        idx = int(re.sub(r"\D", "", lines[0]) or len(items) + 1)
        start = parse_ts(m.group(1))
        end = parse_ts(m.group(2))
        text = " ".join(lines[2:]).strip()
        speaker = None
        sm = SPEAKER_TAG_RE.match(text)
        if sm:
            speaker = sm.group(1).strip()
            text = text[sm.end() :].strip()
        if text:
            items.append(SrtItem(idx, start, end, text, speaker=speaker))
    return items


def trim_silence(
    wav: np.ndarray, sr: int, db_thresh: float = -42.0, pad_ms: float = 40.0
) -> np.ndarray:
    if len(wav) == 0:
        return wav
    peak = float(np.max(np.abs(wav)))
    if peak <= 1e-6:
        return wav
    thresh = peak * (10.0 ** (db_thresh / 20.0))
    idx = np.where(np.abs(wav) > thresh)[0]
    if len(idx) == 0:
        return wav
    pad = int(sr * pad_ms / 1000.0)
    start = max(0, int(idx[0]) - pad)
    end = min(len(wav), int(idx[-1]) + pad)
    return wav[start:end]


def atempo_wav(wav: np.ndarray, sr: int, tempo: float) -> np.ndarray:
    if tempo <= 1.01:
        return wav
    with tempfile.TemporaryDirectory() as td:
        inp = os.path.join(td, "in.wav")
        out = os.path.join(td, "out.wav")
        sf.write(inp, wav, sr)
        filters = []
        rem = tempo
        while rem > 2.0:
            filters.append("atempo=2.0")
            rem /= 2.0
        filters.append(f"atempo={rem:.4f}")
        cmd = [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            inp,
            "-af",
            ",".join(filters),
            "-ar",
            str(sr),
            "-ac",
            "1",
            out,
        ]
        subprocess.run(cmd, check=True)
        res, _ = sf.read(out, dtype="float32")
        return res


def main() -> None:
    default_model = os.environ.get("YTD_VOXCPM_MODEL", "openbmb/VoxCPM2")
    parser = argparse.ArgumentParser(
        description="Dub an SRT file into a timestamp-aligned WAV with local VoxCPM."
    )
    parser.add_argument("--srt", required=True, help="Input .srt path")
    parser.add_argument("--output", "-o", required=True, help="Combined output .wav path")
    parser.add_argument(
        "--model",
        default=default_model,
        help=f"Hugging Face model ID (default: {default_model})",
    )
    parser.add_argument(
        "--lines-dir", default=None, help="Directory to save per-line WAVs (optional)"
    )
    parser.add_argument(
        "--reference-audio", "-ra", default=None, help="Reference speaker audio for cloning"
    )
    parser.add_argument(
        "--prompt-audio",
        "-pa",
        default=None,
        help="Prompt audio for high-fidelity cloning (requires --prompt-text)",
    )
    parser.add_argument(
        "--prompt-text", "-pt", default=None, help="Exact transcript of --prompt-audio"
    )
    parser.add_argument(
        "--lora-path", default=None, help="Path to trained LoRA checkpoint directory"
    )
    parser.add_argument(
        "--control", "-c", default=None, help="Optional voice/style control instruction"
    )
    parser.add_argument(
        "--speaker-map",
        default=None,
        help="Path to speakers.json mapping [SPEAKER_XX] tags to per-speaker reference/prompt audio",
    )
    parser.add_argument("--limit", type=int, default=None, help="Only process first N entries")
    parser.add_argument(
        "--max-seconds",
        type=float,
        default=None,
        help="Only process entries starting before this timestamp (e.g. 120 for first 2 min)",
    )
    parser.add_argument("--start-index", type=int, default=1, help="1-based start record index")
    parser.add_argument("--cfg-value", type=float, default=2.2)
    parser.add_argument("--steps", type=int, default=12)
    parser.add_argument("--seed", type=int, default=123)
    parser.add_argument(
        "--max-tempo", type=float, default=1.35, help="Max ffmpeg atempo speedup to fit slot"
    )
    parser.add_argument("--denoise", action="store_true", help="Denoise reference audio")
    parser.add_argument("--normalize", action="store_true", help="Enable text normalization")
    parser.add_argument(
        "--compile",
        action="store_true",
        help="Enable torch.compile (not recommended on Windows without Triton)",
    )
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Reuse existing per-line WAVs in --lines-dir if present",
    )
    parser.add_argument(
        "--online",
        action="store_true",
        help="Allow downloading model files if not cached locally",
    )
    args = parser.parse_args()

    srt_path = resolve_path(args.srt)
    out_path = resolve_path(args.output)
    assert srt_path and out_path
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    lines_dir = resolve_path(args.lines_dir) if args.lines_dir else None
    if lines_dir:
        os.makedirs(lines_dir, exist_ok=True)

    ref_audio = resolve_path(args.reference_audio)
    prompt_audio = resolve_path(args.prompt_audio)
    if prompt_audio and not args.prompt_text:
        parser.error("--prompt-audio requires --prompt-text")
    if prompt_audio and not ref_audio:
        ref_audio = prompt_audio

    speaker_voices: dict[str, dict] = {}
    default_speaker_key: str | None = None
    if args.speaker_map:
        smap_path = resolve_path(args.speaker_map)
        assert smap_path
        smap_dir = os.path.dirname(smap_path)
        with open(smap_path, "r", encoding="utf-8-sig") as sf_in:
            raw_map = json.load(sf_in)
        if isinstance(raw_map, dict) and "speakers" in raw_map and isinstance(raw_map["speakers"], dict):
            default_speaker_key = raw_map.get("default_speaker")
            entries = raw_map["speakers"]
        elif isinstance(raw_map, dict):
            entries = raw_map
        else:
            raise SystemExit("ERROR: --speaker-map must be a JSON object.")

        def resolve_voice_path(vp: str | None) -> str | None:
            if not vp:
                return None
            if os.path.isabs(vp):
                return vp
            cand_cwd = os.path.abspath(vp)
            if os.path.exists(cand_cwd):
                return cand_cwd
            return os.path.abspath(os.path.join(smap_dir, vp))

        for spk_key, cfg in entries.items():
            if not isinstance(cfg, dict):
                continue
            sp_ref = resolve_voice_path(cfg.get("reference_audio"))
            sp_prompt = resolve_voice_path(cfg.get("prompt_audio"))
            sp_prompt_text = (cfg.get("prompt_text") or "").strip() or None
            if sp_prompt and not sp_prompt_text:
                sp_prompt = None
            if sp_prompt and not sp_ref:
                sp_ref = sp_prompt
            speaker_voices[spk_key] = {
                "reference_audio": sp_ref,
                "prompt_audio": sp_prompt,
                "prompt_text": sp_prompt_text,
                "control": (cfg.get("control") or "").strip() or None,
            }
        if not default_speaker_key and speaker_voices:
            default_speaker_key = next(iter(speaker_voices.keys()))
        print(
            f"Loaded multi-speaker voice map ({len(speaker_voices)} speakers: {', '.join(speaker_voices.keys())})",
            flush=True,
        )

    items = parse_srt(srt_path)
    items = [it for it in items if it.index >= args.start_index]
    if args.max_seconds is not None:
        items = [it for it in items if it.start < args.max_seconds]
    if args.limit is not None:
        items = items[: args.limit]
    if not items:
        raise SystemExit("No SRT entries matched.")

    t0 = time.time()
    print("[YTD_PROGRESS] - | - | Loading VoxCPM model…", flush=True)
    from voxcpm import VoxCPM
    from voxcpm.model.voxcpm import LoRAConfig

    lora_cfg = None
    lora_dir = resolve_path(args.lora_path)
    if lora_dir:
        cfg_file = os.path.join(lora_dir, "lora_config.json")
        if os.path.exists(cfg_file):
            with open(cfg_file, "r", encoding="utf-8") as cf:
                lora_info = json.load(cf)
            lora_cfg_dict = lora_info.get("lora_config", {})
            if lora_cfg_dict:
                lora_cfg = LoRAConfig(**lora_cfg_dict)

    model = VoxCPM.from_pretrained(
        args.model,
        load_denoiser=args.denoise,
        optimize=args.compile,
        local_files_only=not args.online,
        lora_config=lora_cfg,
        lora_weights_path=lora_dir,
    )
    sr = model.tts_model.sample_rate

    rendered: list[tuple[SrtItem, np.ndarray, float, float]] = []
    total_items = len(items)
    gen_count = 0
    gen_elapsed = 0.0
    print(f"[YTD_PROGRESS] 0.0 | - | Dubbing 0/{total_items} lines…", flush=True)
    for i, item in enumerate(items):
        line_wav_path = (
            os.path.join(lines_dir, f"{item.index:04d}.wav") if lines_dir else None
        )
        if (
            args.resume
            and line_wav_path
            and os.path.exists(line_wav_path)
            and os.path.getsize(line_wav_path) > 1000
        ):
            wav, file_sr = sf.read(line_wav_path, dtype="float32")
            if file_sr == sr:
                rendered.append((item, wav, len(wav) / sr, 1.0))
                done_count = i + 1
                pct = (done_count / total_items) * 100.0
                remaining = total_items - done_count
                eta_token = (
                    str(max(0, int(round((gen_elapsed / gen_count) * remaining))))
                    if gen_count > 0
                    else "-"
                )
                print(
                    f"[YTD_PROGRESS] {pct:.1f} | {eta_token} | Dubbing line {done_count}/{total_items}",
                    flush=True,
                )
                print(
                    f"[{item.index:04d}] RESUMED ({len(wav)/sr:4.2f}s) | {item.text}",
                    flush=True,
                )
                continue

        line_t0 = time.time()

        if args.seed is not None:
            random.seed(args.seed)
            np.random.seed(args.seed)
            torch.manual_seed(args.seed)
            if torch.cuda.is_available():
                torch.cuda.manual_seed_all(args.seed)

        spk_cfg = None
        if speaker_voices:
            if item.speaker and item.speaker in speaker_voices:
                spk_cfg = speaker_voices[item.speaker]
            elif default_speaker_key and default_speaker_key in speaker_voices:
                spk_cfg = speaker_voices[default_speaker_key]

        line_ref = (spk_cfg["reference_audio"] if spk_cfg else None) or ref_audio
        line_prompt = (spk_cfg["prompt_audio"] if spk_cfg else None) or (
            None if spk_cfg else prompt_audio
        )
        line_prompt_text = (spk_cfg["prompt_text"] if spk_cfg else None) or (
            None if spk_cfg else args.prompt_text
        )
        line_control = (spk_cfg["control"] if spk_cfg else None) or args.control

        text = item.text
        if line_control and not text.startswith("("):
            text = f"({line_control}){text}"

        gen_kwargs = dict(
            text=text,
            cfg_value=args.cfg_value,
            inference_timesteps=args.steps,
            normalize=args.normalize,
            denoise=args.denoise,
        )
        if line_ref:
            gen_kwargs["reference_wav_path"] = line_ref
        if line_prompt and line_prompt_text:
            gen_kwargs["prompt_wav_path"] = line_prompt
            gen_kwargs["prompt_text"] = line_prompt_text

        wav = model.generate(**gen_kwargs).astype(np.float32)
        wav = trim_silence(wav, sr)
        raw_dur = len(wav) / sr

        if i + 1 < len(items):
            avail = max(0.3, items[i + 1].start - item.start - 0.04)
        else:
            avail = max(0.3, item.end - item.start + 0.25)

        tempo = 1.0
        if raw_dur > avail:
            tempo = min(raw_dur / avail, args.max_tempo)
            wav = atempo_wav(wav, sr, tempo)

        final_dur = len(wav) / sr
        if lines_dir:
            sf.write(os.path.join(lines_dir, f"{item.index:04d}.wav"), wav, sr)

        rendered.append((item, wav, raw_dur, tempo))
        gen_elapsed += time.time() - line_t0
        gen_count += 1
        done_count = i + 1
        pct = (done_count / total_items) * 100.0
        remaining = total_items - done_count
        eta_secs = max(0, int(round((gen_elapsed / gen_count) * remaining)))
        print(
            f"[YTD_PROGRESS] {pct:.1f} | {eta_secs} | Dubbing line {done_count}/{total_items}",
            flush=True,
        )
        spk_label = f" [{item.speaker}]" if item.speaker else ""
        print(
            f"[{item.index:04d}]{spk_label} {item.start:6.2f}s->{item.end:6.2f}s (avail {avail:4.2f}s) | "
            f"raw {raw_dur:4.2f}s | tempo {tempo:.2f}x | final {final_dur:4.2f}s | {item.text}",
            flush=True,
        )

    print("[YTD_PROGRESS] 99.0 | 1 | Assembling dubbed audio…", flush=True)

    total_sec = max(
        items[-1].end + 0.5,
        max(it.start + len(w) / sr for it, w, _, _ in rendered) + 0.5,
    )
    canvas = np.zeros(int(np.ceil(total_sec * sr)), dtype=np.float32)
    cursor_end = 0
    for item, wav, _, _ in rendered:
        start_sample = max(int(round(item.start * sr)), cursor_end + int(0.02 * sr))
        end_sample = start_sample + len(wav)
        if end_sample > len(canvas):
            canvas = np.pad(canvas, (0, end_sample - len(canvas)))
        canvas[start_sample:end_sample] += wav
        cursor_end = end_sample

    peak = float(np.max(np.abs(canvas)))
    if peak > 0.98:
        canvas = canvas * (0.98 / peak)

    sf.write(out_path, canvas, sr)
    elapsed = time.time() - t0
    print(
        f"OK: {out_path} ({len(canvas)/sr:.2f}s @ {sr}Hz, {len(rendered)} lines, took {elapsed:.1f}s)"
    )


if __name__ == "__main__":
    main()
