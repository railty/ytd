---
name: yt-dlp
description: Download videos, audio, playlists, subtitles, thumbnails, and metadata from YouTube and 1000+ other sites using managed yt-dlp in PowerShell. Use when the user provides a video/playlist URL or asks to download a video, extract MP3/WAV/FLAC audio, list available qualities/formats, download subtitles, or archive a playlist or channel.
---

# yt-dlp Media Downloader Skill

Use the app-managed `yt-dlp` executable via `run_powershell` to download media and metadata into the user's workspace folder.

## Prerequisites (Managed Binaries Only)

Before running `yt-dlp` for the first time in a task, verify the app-managed executables exist in `$env:YTD_BIN_DIR`:

```powershell
Test-Path "$env:YTD_BIN_DIR\yt-dlp.exe"
```

For YouTube downloads, merging video+audio streams, or extracting audio, also verify `ffmpeg.exe` and `deno.exe` if needed:

```powershell
Test-Path "$env:YTD_BIN_DIR\ffmpeg.exe"
Test-Path "$env:YTD_BIN_DIR\deno.exe"
```

- If any required managed executable is missing (`False`), **do not** download binaries manually or fall back to a system copy. Tell the user to open **Settings → Dependencies** and click **Download / Update Dependencies**, then retry once installed.
- When `True`, `$env:YTD_BIN_DIR` is already prepended to `PATH`, so `yt-dlp` automatically finds `ffmpeg`, `ffprobe`, and `deno` without extra path flags.

## PowerShell & URL Rules

1. **Always single-quote URLs, format selectors, and output templates** (`'...'`) so PowerShell never misinterprets `&`, `?`, `%`, `$`, `[`, or `]`.
2. **Normalize YouTube URLs** before running `yt-dlp`:
   - For a **single video**, strip tracking/extra query parameters (`&si=...`, `&t=...`, `&pp=...`, and `&list=...` unless the user wants the playlist) down to `'https://www.youtube.com/watch?v=<VIDEO_ID>'`.
   - For a **playlist**, normalize to `'https://www.youtube.com/playlist?list=<PLAYLIST_ID>'`.
   - This avoids `&` in commands and prevents accidental full-playlist downloads.
3. **Keep downloads inside the workspace** using relative paths (e.g., `-P 'downloads'` or `.`). Never write outside the workspace.
4. **Pass `--newline` on download/extract commands** so the app can stream live download progress percentages to the UI (intermediate progress lines are automatically filtered from tool output). Use `--no-progress` only for metadata/format inspection commands (`-F`, `--skip-download --print`).
5. **Run one single-line command per `run_powershell` call** — do **not** combine `Test-Path` and `yt-dlp` into a multi-line `if / else` block or `;`-chained script. Running them as separate single-line commands allows `Test-Path` to auto-approve and lets the user "Always Allow" `yt-dlp`.

## Common Tasks

### 1. Inspect Metadata or Formats (No Download)

List available formats and resolutions:

```powershell
yt-dlp --no-progress -F 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Quick title, uploader, duration, and thumbnail check:

```powershell
yt-dlp --no-progress --skip-download --print '%(title)s | %(uploader)s | %(duration_string)s | %(thumbnail)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

When presenting inspected video metadata to the user, include the video thumbnail as a Markdown image (when a valid `http://` or `https://` thumbnail URL is returned), e.g.:

```markdown
![Video Thumbnail](https://...)
```

If the user only pasted a URL without specifying what to do, briefly present the video metadata (with thumbnail) and offer clear options, including:
1. Video (MP4 — up to 1080p)
2. Video (Best available / 4K)
3. Audio only (MP3 with metadata & thumbnail)
4. Audio only (WAV / FLAC)
5. Video with subtitles embedded (English)
6. Subtitles only (SRT)
7. Download subtitles (SRT) & summarize the video

### 2. Download Video

Default good quality (up to 1080p MP4 — avoids huge 4K files unless requested):

```powershell
yt-dlp --newline -P 'downloads' -f 'bestvideo[height<=1080]+bestaudio/best[height<=1080]' --merge-output-format mp4 -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Specific max resolution (e.g., 720p):

```powershell
yt-dlp --newline -P 'downloads' -f 'bestvideo[height<=720]+bestaudio/best[height<=720]' --merge-output-format mp4 -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Best available quality (including 4K if available):

```powershell
yt-dlp --newline -P 'downloads' -f 'bestvideo+bestaudio/best' --merge-output-format mp4 -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Download by specific format IDs from `-F`:

```powershell
yt-dlp --newline -P 'downloads' -f '137+140' --merge-output-format mp4 'https://www.youtube.com/watch?v=VIDEO_ID'
```

### 3. Extract Audio Only

Best audio as MP3 (with embedded metadata and cover art):

```powershell
yt-dlp --newline -P 'downloads' -x --audio-format mp3 --audio-quality 0 --embed-metadata --embed-thumbnail -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Lossless FLAC or WAV (e.g., for transcription):

```powershell
yt-dlp --newline -P 'downloads' -x --audio-format wav -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

### 4. Subtitles & Thumbnails

Download video with embedded English subtitles (including auto-generated fallback):

```powershell
yt-dlp --newline -P 'downloads' -f 'bestvideo[height<=1080]+bestaudio/best[height<=1080]' --merge-output-format mp4 --write-subs --write-auto-subs --sub-langs 'en,-en-orig' --embed-subs -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Download subtitles only (converted to SRT, no video):

```powershell
yt-dlp --newline -P 'downloads' --skip-download --write-subs --write-auto-subs --sub-langs 'en,-en-orig' --convert-subs srt -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
```

Download subtitles (SRT) and summarize the video:
1. Download the SRT file into `downloads` using the subtitles-only command above (or check available languages with `--list-subs` first if a non-English language is requested or English is unavailable).
2. Find the saved `.srt` file via `list_directory` and read its contents with `read_file`.
3. Provide a clear, concise summary of the video (overview, key points/highlights with approximate timestamps where helpful, and main takeaway), and mention the saved `.srt` path.

### 5. Playlists & Batch Downloads

Download a playlist with archive tracking (skips already-downloaded videos on re-runs) and polite rate limiting:

```powershell
yt-dlp --no-progress -P 'downloads' --download-archive 'downloads/archive.txt' --sleep-interval 3 --max-sleep-interval 8 -o '%(playlist)s/%(playlist_index)03d - %(title)s.%(ext)s' 'https://www.youtube.com/playlist?list=PLAYLIST_ID'
```

Download specific playlist items (e.g., items 1–5):

```powershell
yt-dlp --no-progress -P 'downloads' --playlist-items '1:5' -o '%(playlist)s/%(playlist_index)03d - %(title)s.%(ext)s' 'https://www.youtube.com/playlist?list=PLAYLIST_ID'
```

Download from a text file of URLs (`urls.txt` in workspace):

```powershell
yt-dlp --no-progress -P 'downloads' -a 'urls.txt' --download-archive 'downloads/archive.txt' --sleep-interval 3 --max-sleep-interval 8
```

## Post-Processing Composition

If the user also wants to **trim/cut clips, compress/resize, extract frames/GIFs, burn subtitles, or normalize audio** after downloading, call `load_skill` with `name: 'ffmpeg'` and use the `ffmpeg` skill on the downloaded file.

## Troubleshooting (Windows)

- **YouTube `"Sign in to confirm you're not a bot"` / `LOGIN_REQUIRED` on public videos**:
  1. **Before asking the user for cookies or login**, automatically retry the command with the `web_embedded` player client (uses `deno.exe` and requires no cookies):
     ```powershell
     yt-dlp --newline --extractor-args 'youtube:player_client=web_embedded' -P 'downloads' -f 'bestvideo[height<=1080]+bestaudio/best[height<=1080]' --merge-output-format mp4 -o '%(title)s.%(ext)s' 'https://www.youtube.com/watch?v=VIDEO_ID'
     ```
     (Add `--extractor-args 'youtube:player_client=web_embedded'` to metadata/format checks like `-F` or subtitle downloads too. Note: some formats may be `m3u8` rather than separate `https` streams, which `yt-dlp` downloads and muxes fine with `ffmpeg`.)
  2. If `web_embedded` still fails, tell the user to open **Settings → Dependencies** and click **Download / Update Dependencies** to get the latest `yt-dlp.exe`.
  3. Only ask for browser cookies or `cookies.txt` if both the retry and update fail (or the video is genuinely private, age-gated, or members-only).
- **YouTube HTTP 403 / extractor errors / missing formats**:
  1. Ensure `deno.exe` is installed in `$env:YTD_BIN_DIR` (required for YouTube JS player extraction).
  2. Tell the user to open **Settings → Dependencies** and click **Download / Update Dependencies** to get the latest `yt-dlp.exe` (YouTube frequently changes its player).
- **Login-required, private, or age-gated videos** (only after `web_embedded` fails):
  - On Windows, `--cookies-from-browser chrome` (and `edge`) often fail due to browser cookie locking / App-Bound Encryption. Prefer `--cookies-from-browser firefox` or ask the user to export a `cookies.txt` file into the workspace and pass `--cookies 'cookies.txt'`.
- **Interrupted downloads**: Simply re-run the same command — `yt-dlp` automatically resumes partial `.part` files.
- **Timeout on very large downloads**: Remind the user they can increase `powershellTimeoutSecs` in `settings.json` (default 300s).

## Reporting Results

After downloading, verify the output file(s) exist (e.g. via `list_directory`) and report the saved relative path(s) and file size(s) to the user.
