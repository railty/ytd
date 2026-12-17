---
name: voxcpm-video-dubbing
description: >-
  End-to-end local video dubbing and cross-lingual voice cloning pipeline using
  the app-managed VoxCPM add-in (GPU CUDA), Demucs vocal/BGM separation,
  SRT timestamp-aligned batch TTS (dub_srt.py), and lossless FFmpeg MP4 muxing.
  Use whenever the user asks to dub a video into another language from an .srt
  file, clone a video speaker's voice across a full video, or replace a video's
  voice track while preserving original BGM/SFX.
---

# Local Video Dubbing & Voice Cloning Pipeline (VoxCPM + Demucs + FFmpeg)

Dub any video in the user's workspace into another language while preserving the
original background music/SFX and cloning the original speaker's voice locally on GPU.

## Prerequisites

- Requires the **VoxCPM** add-in installed in **Settings → Add-ins** (provides `python`, `voxcpm`, `demucs`, and CUDA PyTorch on `PATH` with `HF_HOME` and `YTD_VOXCPM_MODEL` set).
- Requires managed `ffmpeg` / `ffprobe` from **Settings → Dependencies**.
- Keep all file paths relative to the user's workspace folder, and run one single-line PowerShell command per `run_powershell` call.
- **Windows note:** Do **not** pass `--compile` to `dub_srt.py` on Windows (Triton is not available natively on Windows).

---

## End-to-End Workflow (Single-Speaker vs. Multi-Speaker)

- **Single-speaker videos (podcasts, solo explainers):** Follow Steps 0–4 below using `--reference-audio`.
- **Multi-speaker videos (2+ people, conversations, interviews, brother/sister or gaming banter):**
  1. Run **Step 1 (Demucs)** FIRST to isolate clean `vocals.wav` and `bgm_full.wav`.
  2. Call `load_skill` for **`whisperx-diarize`** and run `diarize_srt.py` on `vocals.wav` (e.g., `--num-speakers 2`) to produce a speaker-tagged `dub_scratch/source.diarized.srt` (`[SPEAKER_00]`, `[SPEAKER_01]`) and `dub_scratch/speakers/speakers.json` (auto-extracted solo voice reference WAV + exact transcript per speaker).
  3. Call `load_skill` for **`srt-dubbing-translate`** on `dub_scratch/source.diarized.srt` — it preserves `[SPEAKER_XX]` tags on every translated cue.
  4. In **Step 2 & Step 3**, pass `--speaker-map 'dub_scratch/speakers/speakers.json'` to `dub_srt.py` instead of a single `--reference-audio` so every speaker is dubbed in their own cloned voice in a single VoxCPM2 model load.
  5. Finish with **Step 4 (Mix & Mux)**.

---

### Step 0 — Ensure Translated SRT Exists (Auto-Chain `srt-dubbing-translate`)

1. Check whether `<video_stem>.<target_lang>.srt` (e.g., `video.zh.srt`, `video.ja.srt`, `video.es.srt`) already exists in the workspace using `list_directory`.
2. **If it exists:** use it directly.
3. **If it does NOT exist** (only the source `.srt` such as `video.en.srt` exists): call `load_skill` for **`srt-dubbing-translate`** and follow it to clean, segment, and translate the source SRT into `<video_stem>.<target_lang>.srt`, then proceed to Step 1.

---

### Step 1 — Separate Vocals & BGM with Demucs

Never use raw video audio containing background music/SFX as a voice cloning reference.
First extract the source audio (if starting from `.mp4`), then separate vocals and BGM with Demucs:

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'video.mp4' -vn -acodec pcm_s16le -ar 44100 -ac 2 'dub_scratch/source_audio.wav'
```

```powershell
python -m demucs.separate -n htdemucs --two-stems=vocals -o 'dub_scratch/demucs' 'dub_scratch/source_audio.wav'
```

- Copy `dub_scratch/demucs/htdemucs/source_audio/no_vocals.wav` to `dub_scratch/bgm_full.wav` for the final mix.
- Extract a **10–15 s clean, normal-speaking** mono 48 kHz voice reference clip from `vocals.wav`, ending cleanly with a short fade-out + 0.20 s silence pad:

```powershell
ffmpeg -hide_banner -loglevel warning -y -ss 00:00:15 -t 12 -i 'dub_scratch/demucs/htdemucs/source_audio/vocals.wav' -ac 1 -ar 48000 -af 'afade=t=out:st=11.7:d=0.25,apad=pad_dur=0.20' 'dub_scratch/ref_vocals_12s.wav'
```

---

### Step 2 — Preview Test (First N Lines or First N Minutes)

Before dubbing a full-length video—or whenever the user asks for a partial preview (e.g., *"dub the first 4 lines"* or *"dub the first 2 minutes"*)—run `dub_srt.py` with `--limit N` or `--max-seconds S` (e.g. `--max-seconds 120`):

- **Always write per-line WAVs into `<lang>_lines` with `--resume`.** If the user approves the preview and asks to dub the full video, Step 3 automatically reuses every already-generated line with zero wasted GPU time!

```powershell
# Single-speaker preview (first 2 minutes)
python "$env:YTD_SKILLS_DIR\voxcpm-video-dubbing\scripts\dub_srt.py" --srt 'video.zh.srt' --reference-audio 'dub_scratch/ref_vocals_12s.wav' --lines-dir 'dub_scratch/zh_lines' --output 'dub_scratch/video.zh_preview_voice.wav' --max-seconds 120 --cfg-value 2.2 --steps 12 --seed 123 --resume
```

```powershell
# Multi-speaker preview (uses speakers.json from whisperx-diarize)
python "$env:YTD_SKILLS_DIR\voxcpm-video-dubbing\scripts\dub_srt.py" --srt 'video.zh.srt' --speaker-map 'dub_scratch/speakers/speakers.json' --lines-dir 'dub_scratch/zh_lines' --output 'dub_scratch/video.zh_preview_voice.wav' --max-seconds 120 --cfg-value 2.2 --steps 12 --seed 123 --resume
```

*(Optional: for high-fidelity cloning when you have the exact transcript of the reference clip, pass `--prompt-audio 'dub_scratch/ref_vocals_12s.wav' --prompt-text '<exact transcript>'`. If you have a trained LoRA checkpoint directory, pass BOTH `--lora-path '<dir>'` AND `--reference-audio 'dub_scratch/ref_vocals_12s.wav'`.)*

---

### Step 3 — Full SRT Voice Generation

Run `dub_srt.py` across the full translated `.srt` with `--resume` (loads the VoxCPM model once and skips any lines already generated in the preview):

```powershell
# Single-speaker full dub
python "$env:YTD_SKILLS_DIR\voxcpm-video-dubbing\scripts\dub_srt.py" --srt 'video.zh.srt' --reference-audio 'dub_scratch/ref_vocals_12s.wav' --lines-dir 'dub_scratch/zh_lines' --output 'dub_scratch/video.zh_voice.wav' --cfg-value 2.2 --steps 12 --seed 123 --resume
```

```powershell
# Multi-speaker full dub
python "$env:YTD_SKILLS_DIR\voxcpm-video-dubbing\scripts\dub_srt.py" --srt 'video.zh.srt' --speaker-map 'dub_scratch/speakers/speakers.json' --lines-dir 'dub_scratch/zh_lines' --output 'dub_scratch/video.zh_voice.wav' --cfg-value 2.2 --steps 12 --seed 123 --resume
```

- **Re-rolling a single bad line:** Delete just `dub_scratch/zh_lines/0042.wav` with `delete_file`, then re-run `dub_srt.py` with `--resume` and a different `--seed` (e.g. `--seed 456`) to regenerate only that line and re-assemble the full timeline WAV.

---

### Step 4 — Mix with Original BGM & Mux Lossless MP4

1. Mix mono 48 kHz dubbed voice (`volume=1.15`) over stereo `bgm_full.wav` (`volume=0.65`) with peak limiting:

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'dub_scratch/video.zh_voice.wav' -i 'dub_scratch/bgm_full.wav' -filter_complex '[0:a]pan=stereo|c0=c0|c1=c0,volume=1.15[v];[1:a]aresample=48000,volume=0.65[b];[v][b]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[aout]' -map '[aout]' -ar 48000 -ac 2 'dub_scratch/video.zh_mix.wav'
```

2. Mux losslessly (`-c:v copy`, zero video re-encoding) with 192 kbps 48 kHz stereo AAC:

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'video.mp4' -i 'dub_scratch/video.zh_mix.wav' -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -ar 48000 -ac 2 -shortest -movflags +faststart 'video.zh.mp4'
```

3. Verify the output MP4 with `ffprobe`:

```powershell
ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height,sample_rate,channels -of default=noprint_wrappers=1 'video.zh.mp4'
```
