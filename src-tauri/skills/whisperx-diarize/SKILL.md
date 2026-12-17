---
name: whisperx-diarize
description: >-
  Generate high-accuracy, word-aligned, speaker-labeled SRT transcripts
  ([SPEAKER_00], [SPEAKER_01], ...) and per-speaker voice reference clips
  (speakers.json) locally on GPU using the WhisperX + PyAnnote 3.1 add-in.
  Use whenever a video has 2+ speakers (conversations, interviews, gaming banter,
  podcasts with guests) or has no subtitles and needs a clean, speaker-diarized
  SRT for multi-voice dubbing.
---

# WhisperX + PyAnnote 3.1 Transcription & Speaker Diarization

Use this skill to generate a clean, speaker-tagged `.srt` file and automatically extract the cleanest solo voice reference clip (plus its exact transcript) for every speaker in a video.

## Prerequisites

- Requires the **WhisperX** add-in installed in **Settings → Add-ins** (provides `$env:YTD_WHISPERX_PYTHON`, `$env:YTD_WHISPERX_MODELS_DIR`, and `$env:HF_TOKEN`).
- Requires a **Hugging Face access token** saved in **Settings → Add-ins → WhisperX** with license terms accepted for both `pyannote/speaker-diarization-3.1` and `pyannote/segmentation-3.0`.
- For best accuracy on videos with music or game sound effects, **always run Demucs first** (from `voxcpm-video-dubbing`) and pass `vocals.wav` as `--audio`.

Verify the add-in is installed before running:

```powershell
Test-Path "$env:YTD_WHISPERX_PYTHON"
```

If `False`, tell the user to open **Settings → Add-ins**, paste their Hugging Face token in the **WhisperX** card, and click **Install WhisperX**.

---

## Command Usage

### 2-Person Video (Recommended: pass `--num-speakers 2`)

```powershell
& $env:YTD_WHISPERX_PYTHON "$env:YTD_SKILLS_DIR\whisperx-diarize\scripts\diarize_srt.py" --audio 'dub_scratch/demucs/htdemucs/source_audio/vocals.wav' --output-srt 'dub_scratch/source.diarized.srt' --out-dir 'dub_scratch/speakers' --num-speakers 2
```

### Unknown Number of Speakers (Auto-detect within bounds)

```powershell
& $env:YTD_WHISPERX_PYTHON "$env:YTD_SKILLS_DIR\whisperx-diarize\scripts\diarize_srt.py" --audio 'dub_scratch/demucs/htdemucs/source_audio/vocals.wav' --output-srt 'dub_scratch/source.diarized.srt' --out-dir 'dub_scratch/speakers' --min-speakers 2 --max-speakers 4
```

### Optional Flags
- `--language en` — Pin the source language instead of auto-detecting.
- `--model large-v3` — Override the Whisper model (defaults to `$env:YTD_WHISPERX_MODEL` / `large-v3`).
- `--batch-size 8` — Lower if VRAM is tight on an 8 GB GPU (default: `16`).
- `--no-diarize` — Run WhisperX transcription + alignment without PyAnnote (useful if no HF token is configured and the video has only 1 speaker).

---

## Outputs

1. **`dub_scratch/source.diarized.srt`** — Every cue is prefixed with its speaker tag:
   ```srt
   1
   00:00:00,120 --> 00:00:02,840
   [SPEAKER_00] Wait, take me instead! Take me instead!

   2
   00:00:02,960 --> 00:00:04,310
   [SPEAKER_01] Any last words?
   ```
2. **`dub_scratch/speakers/speakers.json`** — Maps each `SPEAKER_XX` to:
   - `reference_audio` / `prompt_audio`: auto-extracted clean 10–14 s solo mono 48 kHz clip (`ref_SPEAKER_00.wav`, `ref_SPEAKER_01.wav`, …)
   - `prompt_text`: exact Whisper transcript of that reference clip (enables VoxCPM2's highest-fidelity cloning mode automatically)
   - `sample_lines`, `cue_count`, `total_speech_sec`: lets you inspect who is who (e.g., `SPEAKER_00` = boy/host, `SPEAKER_01` = girl/sister).

---

## Next Step (Multi-Speaker Dubbing)

1. Pass `dub_scratch/source.diarized.srt` to **`srt-dubbing-translate`** — it preserves `[SPEAKER_XX]` tags on every translated cue.
2. Pass the translated `.srt` AND `--speaker-map 'dub_scratch/speakers/speakers.json'` to **`dub_srt.py`** (from **`voxcpm-video-dubbing`**) so each speaker is dubbed in their own cloned voice.
