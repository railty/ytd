---
name: voxcpm
description: Generate spoken audio (.wav) files from text, voice style descriptions, or voice cloning reference clips using the local VoxCPM add-in. Use when the user asks to generate speech, narrate text, create voiceovers, or clone a voice into an audio file.
---

# VoxCPM Local Text-to-Speech Skill

Use the dedicated `generate_speech` tool to synthesize `.wav` audio files locally inside the user's workspace using the app-managed VoxCPM add-in.

## Prerequisites

- VoxCPM is an optional local GPU add-in (requires an NVIDIA GPU with at least 8 GB VRAM).
- If `generate_speech` reports that VoxCPM is not installed, tell the user to open **Settings → Add-ins**, check their GPU compatibility, and click **Install VoxCPM**.
- Do **not** try to `pip install` or download VoxCPM manually via `run_powershell`.

## Using `generate_speech`

### 1. Direct Text-to-Speech / Voice Design
Call `generate_speech` with:
- `text`: The exact text to speak.
- `output_path`: Relative `.wav` filename inside the workspace (e.g. `speech.wav` or `audio/intro.wav`).
- `control` *(optional)*: Natural language voice description (e.g. `"Warm calm female narrator, clear pacing"`).

### 2. Voice Cloning
Call `generate_speech` with:
- `text`: The text to speak in the cloned voice.
- `output_path`: Relative `.wav` filename inside the workspace.
- `reference_audio`: Relative path to a clean reference audio clip in the workspace (e.g. `samples/voice.wav`).
- `reference_text` *(optional)*: Exact transcript of the reference audio for higher cloning fidelity.

## Chaining with `ffmpeg`

- `generate_speech` outputs uncompressed `.wav` audio.
- If the user wants `.mp3`, `.m4a`, or wants to overlay the generated narration onto a video, call `generate_speech` first, then load the `ffmpeg` skill to convert or mux the resulting `.wav` file.
