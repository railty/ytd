#!/usr/bin/env python3
"""Transcribe and speaker-diarize audio with WhisperX + PyAnnote 3.1.

Outputs:
  1. Speaker-tagged SRT (e.g. `[SPEAKER_00] ...`, `[SPEAKER_01] ...`) split cleanly
     at word-level speaker boundaries.
  2. `speakers.json` + auto-extracted clean mono 48 kHz reference WAVs and exact
     transcripts for each detected speaker (for multi-voice VoxCPM2 dubbing).
"""
import argparse
import gc
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# PyAnnote checkpoints may require legacy torch.load behavior on PyTorch 2.6+
os.environ.setdefault("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
if os.environ.get("YTD_WHISPERX_MODELS_DIR"):
    os.environ["HF_HOME"] = os.environ["YTD_WHISPERX_MODELS_DIR"]
    os.environ["TORCH_HOME"] = os.environ["YTD_WHISPERX_MODELS_DIR"]


def ms_to_ts(ms: int) -> str:
    ms = max(0, int(round(ms)))
    h = ms // 3600000
    ms %= 3600000
    m = ms // 60000
    ms %= 60000
    s = ms // 1000
    ms %= 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def sec_to_ts(sec: float) -> str:
    return ms_to_ts(int(round(max(0.0, sec) * 1000.0)))


def join_words(words: list[dict]) -> str:
    text = " ".join(w["word"].strip() for w in words if w.get("word", "").strip())
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def build_speaker_cues(aligned_result: dict, max_cue_sec: float = 7.5) -> list[dict]:
    """Split WhisperX word-aligned segments strictly on speaker changes and sentence ends."""
    word_stream: list[dict] = []

    for seg in aligned_result.get("segments", []):
        seg_speaker = seg.get("speaker") or "SPEAKER_00"
        seg_words = seg.get("words") or []
        if not seg_words:
            txt = (seg.get("text") or "").strip()
            if txt:
                word_stream.append(
                    {
                        "word": txt,
                        "start": float(seg.get("start", 0.0)),
                        "end": float(seg.get("end", seg.get("start", 0.0) + 0.5)),
                        "speaker": seg_speaker,
                    }
                )
            continue

        # Backfill missing word-level timestamps / speaker labels within segment
        seg_start = float(seg.get("start", 0.0))
        seg_end = float(seg.get("end", seg_start + 0.5))
        known_speakers = [w.get("speaker") for w in seg_words if w.get("speaker")]
        default_spk = known_speakers[0] if known_speakers else seg_speaker

        prev_end = seg_start
        prev_spk = default_spk
        for idx, w in enumerate(seg_words):
            tok = (w.get("word") or "").strip()
            if not tok:
                continue
            spk = w.get("speaker") or prev_spk
            st = w.get("start")
            en = w.get("end")
            if st is None:
                st = prev_end
            if en is None:
                # Look ahead for next known start, else estimate
                next_st = None
                for nw in seg_words[idx + 1 :]:
                    if nw.get("start") is not None:
                        next_st = float(nw["start"])
                        break
                en = next_st if (next_st is not None and next_st > st) else min(seg_end, st + 0.25)
            st = float(st)
            en = max(st + 0.04, float(en))
            word_stream.append({"word": tok, "start": st, "end": en, "speaker": spk})
            prev_end = en
            prev_spk = spk

    cues: list[dict] = []
    buf: list[dict] = []

    def flush():
        nonlocal buf
        if not buf:
            return
        text = join_words(buf)
        if text:
            cues.append(
                {
                    "speaker": buf[0]["speaker"],
                    "start": buf[0]["start"],
                    "end": buf[-1]["end"],
                    "text": text,
                }
            )
        buf = []

    for w in word_stream:
        if buf:
            speaker_changed = w["speaker"] != buf[-1]["speaker"]
            long_pause = (w["start"] - buf[-1]["end"]) > 0.65
            if speaker_changed or long_pause:
                flush()

        buf.append(w)
        dur = buf[-1]["end"] - buf[0]["start"]
        tok = w["word"]
        is_sentence_end = bool(re.search(r"[.!?。！？][\"'\)]*$", tok)) and tok.lower() not in (
            "mr.",
            "mrs.",
            "ms.",
            "dr.",
            "vs.",
            "st.",
            "etc.",
            "e.g.",
            "i.e.",
        )
        is_comma = bool(re.search(r"[,;:，；：][\"'\)]*$", tok))

        if is_sentence_end and dur >= 1.2:
            flush()
        elif is_comma and dur >= 4.5:
            flush()
        elif dur >= max_cue_sec:
            flush()
    flush()

    # Enforce strictly non-overlapping timestamps
    for i in range(1, len(cues)):
        if cues[i]["start"] < cues[i - 1]["end"]:
            mid = (cues[i]["start"] + cues[i - 1]["end"]) / 2.0
            cues[i - 1]["end"] = mid
            cues[i]["start"] = mid

    return cues


def has_other_speaker_overlap(
    start: float, end: float, speaker: str, all_cues: list[dict], pad: float = 0.20
) -> bool:
    for c in all_cues:
        if c["speaker"] == speaker:
            continue
        if c["end"] > (start - pad) and c["start"] < (end + pad):
            return True
    return False


def extract_clean_ref_clip(
    audio_path: Path,
    spans: list[tuple[float, float]],
    out_wav: Path,
) -> float:
    """Extract one or more spans from audio_path into a clean mono 48 kHz reference WAV."""
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    if len(spans) == 1:
        st, en = spans[0]
        dur = max(0.5, en - st)
        fade_st = max(0.0, dur - 0.18)
        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-ss",
            f"{st:.3f}",
            "-t",
            f"{dur:.3f}",
            "-i",
            str(audio_path),
            "-ac",
            "1",
            "-ar",
            "48000",
            "-af",
            f"afade=t=in:st=0:d=0.05,afade=t=out:st={fade_st:.3f}:d=0.18,apad=pad_dur=0.20",
            str(out_wav),
        ]
        subprocess.run(cmd, check=True)
        return round(dur + 0.20, 2)

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        part_files: list[Path] = []
        total_dur = 0.0
        for idx, (st, en) in enumerate(spans):
            dur = max(0.5, en - st)
            total_dur += dur + 0.18
            fade_st = max(0.0, dur - 0.10)
            part = td_path / f"part_{idx:02d}.wav"
            cmd = [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-ss",
                f"{st:.3f}",
                "-t",
                f"{dur:.3f}",
                "-i",
                str(audio_path),
                "-ac",
                "1",
                "-ar",
                "48000",
                "-af",
                f"afade=t=in:st=0:d=0.04,afade=t=out:st={fade_st:.3f}:d=0.10,apad=pad_dur=0.18",
                str(part),
            ]
            subprocess.run(cmd, check=True)
            part_files.append(part)

        concat_txt = td_path / "concat.txt"
        concat_txt.write_text(
            "\n".join(f"file '{p.as_posix()}'" for p in part_files),
            encoding="utf-8",
        )
        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-ac",
            "1",
            "-ar",
            "48000",
            str(out_wav),
        ]
        subprocess.run(cmd, check=True)
        return round(total_dur, 2)


def select_best_reference_for_speaker(
    speaker: str,
    cues: list[dict],
    audio_path: Path,
    out_wav: Path,
    min_sec: float = 8.0,
    max_sec: float = 14.0,
) -> tuple[str, float]:
    """Select the cleanest solo speech span(s) for a speaker and extract reference WAV."""
    # Group consecutive cues by the same speaker with small gaps (<= 0.8s)
    runs: list[dict] = []
    cur: list[dict] = []

    def flush_run():
        nonlocal cur
        if not cur:
            return
        st = cur[0]["start"]
        en = cur[-1]["end"]
        txt = " ".join(c["text"] for c in cur).strip()
        if not has_other_speaker_overlap(st, en, speaker, cues, pad=0.15):
            runs.append({"start": st, "end": en, "dur": en - st, "text": txt, "cues": list(cur)})
        cur = []

    for c in cues:
        if c["speaker"] != speaker:
            flush_run()
            continue
        if cur and (c["start"] - cur[-1]["end"]) > 0.8:
            flush_run()
        cur.append(c)
    flush_run()

    # 1. Prefer a single contiguous solo run inside [min_sec, max_sec]
    ideal = [r for r in runs if min_sec <= r["dur"] <= max_sec]
    if ideal:
        # Prefer clips not at the very shouted intro (start > 10s if possible) and closest to 11s
        ideal.sort(key=lambda r: (0 if r["start"] >= 10.0 else 1, abs(r["dur"] - 11.0)))
        best = ideal[0]
        dur = extract_clean_ref_clip(audio_path, [(best["start"], best["end"])], out_wav)
        return best["text"], dur

    # 2. If a single run is longer than max_sec, take a clean sub-window of cues <= max_sec
    longer = [r for r in runs if r["dur"] > max_sec]
    if longer:
        longer.sort(key=lambda r: (0 if r["start"] >= 10.0 else 1, -r["dur"]))
        chosen_run = longer[0]
        sub: list[dict] = []
        for c in chosen_run["cues"]:
            if not sub:
                sub.append(c)
            elif (c["end"] - sub[0]["start"]) <= max_sec:
                sub.append(c)
            else:
                break
        st, en = sub[0]["start"], sub[-1]["end"]
        txt = " ".join(c["text"] for c in sub).strip()
        dur = extract_clean_ref_clip(audio_path, [(st, en)], out_wav)
        return txt, dur

    # 3. Otherwise stitch the best 2–4 clean solo runs up to ~12s
    clean_runs = [r for r in runs if r["dur"] >= 1.5]
    if not clean_runs:
        # Fallback: use any cues by this speaker
        spk_cues = [c for c in cues if c["speaker"] == speaker]
        clean_runs = [
            {"start": c["start"], "end": c["end"], "dur": c["end"] - c["start"], "text": c["text"]}
            for c in spk_cues
            if (c["end"] - c["start"]) >= 0.6
        ]

    clean_runs.sort(key=lambda r: (0 if r["start"] >= 10.0 else 1, -r["dur"]))
    picked: list[dict] = []
    acc = 0.0
    for r in clean_runs:
        if acc >= min_sec and acc + r["dur"] > max_sec:
            break
        picked.append(r)
        acc += r["dur"]
        if acc >= 11.0 or len(picked) >= 4:
            break

    if not picked:
        return "", 0.0

    picked.sort(key=lambda r: r["start"])
    spans = [(r["start"], r["end"]) for r in picked]
    txt = " ".join(r["text"] for r in picked).strip()
    dur = extract_clean_ref_clip(audio_path, spans, out_wav)
    return txt, dur


def main() -> None:
    default_model = os.environ.get("YTD_WHISPERX_MODEL", "large-v3")
    ap = argparse.ArgumentParser(
        description="Transcribe & speaker-diarize audio into a speaker-tagged SRT + speakers.json."
    )
    ap.add_argument("--audio", required=True, help="Input audio/video path (prefer Demucs vocals.wav)")
    ap.add_argument("--output-srt", required=True, help="Output speaker-tagged .srt path")
    ap.add_argument("--out-dir", required=True, help="Output directory for speakers.json and ref WAVs")
    ap.add_argument("--model", default=default_model, help=f"Whisper model (default: {default_model})")
    ap.add_argument("--language", default=None, help="Optional ISO language code (e.g. en, zh, ja)")
    ap.add_argument("--num-speakers", type=int, default=None, help="Exact number of speakers (e.g. 2)")
    ap.add_argument("--min-speakers", type=int, default=None, help="Minimum speakers")
    ap.add_argument("--max-speakers", type=int, default=None, help="Maximum speakers")
    ap.add_argument("--hf-token", default=None, help="Hugging Face token (defaults to $HF_TOKEN)")
    ap.add_argument("--batch-size", type=int, default=16, help="WhisperX batch size (default: 16)")
    ap.add_argument("--compute-type", default="float16", help="faster-whisper compute type (default: float16)")
    ap.add_argument("--no-diarize", action="store_true", help="Skip PyAnnote diarization (single speaker)")
    args = ap.parse_args()

    audio_path = Path(args.audio).resolve()
    out_srt = Path(args.output_srt).resolve()
    out_dir = Path(args.out_dir).resolve()
    if not audio_path.is_file():
        raise SystemExit(f"ERROR: Audio file not found: {audio_path}")

    out_srt.parent.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    hf_token = (args.hf_token or os.environ.get("HF_TOKEN") or "").strip()
    if not args.no_diarize and not hf_token:
        raise SystemExit(
            "ERROR: Hugging Face token is required for PyAnnote 3.1 speaker diarization. "
            "Please add your HF token in Settings -> Add-ins -> WhisperX (or pass --hf-token)."
        )

    import torch
    import whisperx

    device = "cuda" if torch.cuda.is_available() else "cpu"
    compute_type = args.compute_type if device == "cuda" else "int8"

    t0 = time.time()
    print("[YTD_PROGRESS] 5.0 | - | [1/4] Transcribing audio with WhisperX…", flush=True)
    print(f"[1/4] Loading WhisperX ({args.model}) on {device} ({compute_type})...", flush=True)
    audio = whisperx.load_audio(str(audio_path))
    model = whisperx.load_model(
        args.model,
        device=device,
        compute_type=compute_type,
        language=args.language,
    )
    result = model.transcribe(audio, batch_size=args.batch_size, language=args.language)
    detected_lang = result.get("language") or args.language or "en"
    print(
        f"      Transcribed {len(result.get('segments', []))} raw segments (lang={detected_lang}) in {time.time() - t0:.1f}s",
        flush=True,
    )

    # Free Whisper VRAM before alignment + diarization
    del model
    gc.collect()
    if device == "cuda":
        torch.cuda.empty_cache()

    t1 = time.time()
    print("[YTD_PROGRESS] 40.0 | - | [2/4] Aligning word timestamps…", flush=True)
    print(f"[2/4] Running word-level forced alignment ({detected_lang})...", flush=True)
    align_model, align_meta = whisperx.load_align_model(language_code=detected_lang, device=device)
    aligned = whisperx.align(
        result["segments"],
        align_model,
        align_meta,
        audio,
        device,
        return_char_alignments=False,
    )
    print(f"      Alignment done in {time.time() - t1:.1f}s", flush=True)

    del align_model
    gc.collect()
    if device == "cuda":
        torch.cuda.empty_cache()

    if not args.no_diarize:
        t2 = time.time()
        print("[YTD_PROGRESS] 65.0 | - | [3/4] Running speaker diarization…", flush=True)
        print("[3/4] Running PyAnnote 3.1 speaker diarization...", flush=True)
        try:
            from whisperx.diarize import DiarizationPipeline
        except ImportError:
            DiarizationPipeline = whisperx.DiarizationPipeline

        diarize_model = DiarizationPipeline(use_auth_token=hf_token, device=device)
        diarize_kwargs = {}
        if args.num_speakers is not None:
            diarize_kwargs["min_speakers"] = args.num_speakers
            diarize_kwargs["max_speakers"] = args.num_speakers
        else:
            if args.min_speakers is not None:
                diarize_kwargs["min_speakers"] = args.min_speakers
            if args.max_speakers is not None:
                diarize_kwargs["max_speakers"] = args.max_speakers

        diarize_segments = diarize_model(audio, **diarize_kwargs)
        aligned = whisperx.assign_word_speakers(diarize_segments, aligned)
        print(f"      Diarization done in {time.time() - t2:.1f}s", flush=True)

        del diarize_model
        gc.collect()
        if device == "cuda":
            torch.cuda.empty_cache()
    else:
        print("[3/4] Skipping diarization (--no-diarize).", flush=True)

    cues = build_speaker_cues(aligned)
    if not cues:
        raise SystemExit("ERROR: No speech cues detected in audio.")

    # Write speaker-tagged SRT
    srt_lines: list[str] = []
    for idx, c in enumerate(cues, start=1):
        srt_lines.append(
            f"{idx}\n{sec_to_ts(c['start'])} --> {sec_to_ts(c['end'])}\n[{c['speaker']}] {c['text']}\n"
        )
    out_srt.write_text("\n".join(srt_lines), encoding="utf-8")

    # Compute speaker stats and extract clean solo voice reference clip per speaker
    print("[YTD_PROGRESS] 90.0 | - | [4/4] Extracting speaker voice references…", flush=True)
    print("[4/4] Extracting clean solo voice reference clips per speaker...", flush=True)
    speaker_stats: dict[str, dict] = {}
    for c in cues:
        spk = c["speaker"]
        st = speaker_stats.setdefault(
            spk, {"total_speech_sec": 0.0, "cue_count": 0, "sample_lines": []}
        )
        st["total_speech_sec"] += max(0.0, c["end"] - c["start"])
        st["cue_count"] += 1
        if len(st["sample_lines"]) < 5 and len(c["text"]) >= 12:
            st["sample_lines"].append(c["text"])

    ordered_speakers = sorted(
        speaker_stats.keys(),
        key=lambda s: -speaker_stats[s]["total_speech_sec"],
    )

    cwd = Path.cwd().resolve()

    def rel_or_abs(p: Path) -> str:
        try:
            return p.relative_to(cwd).as_posix()
        except ValueError:
            return str(p)

    speakers_map: dict[str, dict] = {}
    for spk in ordered_speakers:
        ref_wav = out_dir / f"ref_{spk}.wav"
        prompt_text, ref_dur = select_best_reference_for_speaker(spk, cues, audio_path, ref_wav)
        ref_rel = rel_or_abs(ref_wav)
        speakers_map[spk] = {
            "reference_audio": ref_rel,
            "prompt_audio": ref_rel if prompt_text else None,
            "prompt_text": prompt_text or None,
            "ref_duration_sec": ref_dur,
            "total_speech_sec": round(speaker_stats[spk]["total_speech_sec"], 1),
            "cue_count": speaker_stats[spk]["cue_count"],
            "sample_lines": speaker_stats[spk]["sample_lines"],
        }
        print(
            f"      {spk}: {speaker_stats[spk]['cue_count']} cues, "
            f"{speaker_stats[spk]['total_speech_sec']:.1f}s speech -> {ref_rel} ({ref_dur}s)",
            flush=True,
        )

    speakers_json_path = out_dir / "speakers.json"
    speakers_payload = {
        "language": detected_lang,
        "source_srt": rel_or_abs(out_srt),
        "default_speaker": ordered_speakers[0],
        "speakers": speakers_map,
    }
    speakers_json_path.write_text(
        json.dumps(speakers_payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("[YTD_PROGRESS] 100.0 | 0 | Diarization complete", flush=True)
    print(f"Done in {time.time() - t0:.1f}s!", flush=True)
    print(f"Wrote diarized SRT ({len(cues)} cues): {out_srt}", flush=True)
    print(f"Wrote speaker map: {speakers_json_path}", flush=True)


if __name__ == "__main__":
    main()
