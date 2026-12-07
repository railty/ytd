---
name: ffmpeg
description: Process, convert, trim, compress, merge, and inspect local audio and video files using managed ffmpeg and ffprobe in PowerShell. Use when the user asks to cut/trim clips, change video resolution or format, compress videos, extract audio/frames/GIFs, remove audio, burn subtitles, or inspect media metadata.
---

# ffmpeg Media Processing Skill

Use the app-managed `ffmpeg` and `ffprobe` executables via `run_powershell` to inspect and process local media files inside the user's workspace.

## Prerequisites (Managed Binaries Only)

Before running `ffmpeg` or `ffprobe` for the first time in a task, verify the app-managed binaries exist in `$env:YTD_BIN_DIR`:

```powershell
Test-Path "$env:YTD_BIN_DIR\ffmpeg.exe"
```

- If it returns `False`, **do not** download binaries manually or fall back to a system copy. Tell the user to open **Settings → Dependencies** and click **Download / Update Dependencies**, then retry once installed.
- When `True`, `$env:YTD_BIN_DIR` is already prepended to `PATH`, so you can invoke `ffmpeg` and `ffprobe` directly.

## PowerShell Rules

1. **Always pass `-y`** (or `-n` if preserving existing files) so `ffmpeg` never hangs waiting for an interactive overwrite prompt.
2. **Always single-quote file paths and filter strings** (`'input.mp4'`, `'scale=-2:720'`) to prevent PowerShell from misinterpreting spaces, brackets `[...]`, `$`, or `;`. If a filename contains an apostrophe (`'`), escape it by doubling it inside single quotes (e.g. `'John Connor''s Scene.mp4'`).
3. **Keep all paths relative to the workspace folder** and avoid overwriting the input file in place (write to a new filename like `'output.mp4'`).
4. **Use `-hide_banner -loglevel warning -stats`** so stderr stays concise while still streaming live encoding progress (`time=...`) to the UI progress bar.
5. **Run one single-line command per `run_powershell` call** — do **not** combine `Test-Path` and `ffmpeg`/`ffprobe` into a multi-line `if / else` block or `;`-chained script. Running them as separate single-line commands allows `Test-Path` to auto-approve and lets the user "Always Allow" `ffmpeg`/`ffprobe`.

## Common Tasks

### 1. Inspect Media Metadata (`ffprobe`)

```powershell
ffprobe -v error -show_format -show_streams -of json 'input.mp4'
```

Quick duration & resolution check:

```powershell
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,codec_name,r_frame_rate -show_entries format=duration,size -of default=noprint_wrappers=1 'input.mp4'
```

### 2. Trim / Cut a Clip

Fast lossless cut (instant, snaps to nearest keyframe):

```powershell
ffmpeg -hide_banner -loglevel warning -y -ss 00:01:20 -to 00:02:00 -i 'input.mp4' -c copy 'clip.mp4'
```

Frame-accurate cut (re-encodes):

```powershell
ffmpeg -hide_banner -loglevel warning -y -ss 00:01:20 -to 00:02:00 -i 'input.mp4' -c:v libx264 -crf 20 -preset medium -c:a aac -b:a 192k -movflags +faststart 'clip.mp4'
```

### 3. Convert to Universally Compatible MP4 (H.264 + AAC)

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mkv' -c:v libx264 -pix_fmt yuv420p -crf 20 -preset medium -c:a aac -b:a 192k -movflags +faststart 'output.mp4'
```

### 4. Compress or Resize Video

Resize to 720p (preserving aspect ratio, ensuring even width) and compress (higher CRF = smaller file; 23 default, 26–28 smaller):

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mp4' -vf 'scale=-2:720' -c:v libx264 -crf 26 -preset medium -c:a aac -b:a 128k -movflags +faststart 'output_720p.mp4'
```

### 5. Extract Audio / Strip Audio

Extract MP3:

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mp4' -vn -c:a libmp3lame -q:a 2 'audio.mp3'
```

Extract WAV (e.g., for speech/transcription pipelines):

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mp4' -vn -acodec pcm_s16le -ar 16000 -ac 1 'audio.wav'
```

Remove audio track (mute video without re-encoding):

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mp4' -c:v copy -an 'muted.mp4'
```

### 6. Extract a Frame or Create a GIF

Single frame at `00:00:10`:

```powershell
ffmpeg -hide_banner -loglevel warning -y -ss 00:00:10 -i 'input.mp4' -frames:v 1 'frame.png'
```

High-quality GIF from a short clip:

```powershell
ffmpeg -hide_banner -loglevel warning -y -ss 00:00:05 -t 4 -i 'input.mp4' -vf 'fps=12,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse' 'clip.gif'
```

### 7. Normalize Audio Loudness (EBU R128)

```powershell
ffmpeg -hide_banner -loglevel warning -y -i 'input.mp3' -af 'loudnorm=I=-16:TP=-1.5:LRA=11' 'normalized.mp3'
```

### 8. Split Video by Scene Change Detection (Single Command)

1. Detect scene-change timestamps (threshold `0.3`–`0.4`; higher = fewer cuts) and write them to a temporary text file:

```powershell
ffmpeg -hide_banner -loglevel warning -stats -i 'downloads/input.mp4' -vf 'select=gt(scene\,0.35),metadata=print:file=scenes_raw.txt' -an -f null -
```

2. Read `scenes_raw.txt` with `read_file`, collect the `pts_time` values as a comma-separated list (e.g. `10.30,22.94,33.83,...`), create the output folder (e.g. `New-Item -ItemType Directory -Force -Path 'scenes/video1'`), and **split all scenes in one single `ffmpeg` command** using `-f segment` (never loop one `ffmpeg` call per scene):

```powershell
ffmpeg -hide_banner -loglevel warning -stats -y -i 'downloads/input.mp4' -f segment -segment_times '10.30,22.94,33.83' -reset_timestamps 1 -c copy 'scenes/video1/scene_%03d.mp4'
```

3. Remove the temporary `scenes_raw.txt` file with `delete_file` when finished.

## Reporting Results

After running `ffmpeg`, confirm the output file exists (e.g. with `list_directory` or `ffprobe`) and report the output filename and size to the user.
