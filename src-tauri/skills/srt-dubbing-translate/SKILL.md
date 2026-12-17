---
name: srt-dubbing-translate
description: >-
  Clean, segment, and translate an .srt subtitle file into another language while
  matching each cue's spoken duration/syllable budget for downstream TTS voiceover
  and video dubbing sync. Use whenever the user asks to translate an SRT for TTS,
  dubbing, voice replacement, or matching voice length/syllables to video timestamps.
---

# SRT Dubbing Translation (Duration-Matched for TTS)

Translate any `.srt` subtitle file (including YouTube rolling-caption SRTs) into a
target language so each cue is a complete, natural spoken utterance sized to fit its
exact timestamp window for TTS generation (e.g. VoxCPM) and video alignment.

## Quick Clarifications (Ask Only If Unspecified)

Before translating a long file, confirm only what isn't already obvious from the prompt:
1. **Target language & tone** (e.g., Simplified vs. Traditional Chinese; energetic gaming commentary vs. calm explainer).
2. **Proper nouns / brand names** (keep well-known English names like `VR`, `Beat Saber`, `YouTube` as-is, or localize/transliterate for pure single-language TTS).

## Workflow

Keep all input, scratch, and output paths relative to the user's workspace folder, and run one single-line PowerShell command per `run_powershell` call.

### Step 1: Clean & Segment the Source SRT

Run `clean_srt.py` to strip YouTube rolling-caption duplicates and 10 ms transition cues,
remove non-speech tags (`[laughter]`, `[music]`, `>>`), and merge broken fragments into
complete, non-overlapping sentences with interpolated timestamps:

```powershell
python "$env:YTD_SKILLS_DIR\srt-dubbing-translate\scripts\clean_srt.py" --input 'source.en.srt' --lang 'zh' --out-dir 'dub_scratch'
```

- Supported `--lang` codes: `zh`, `ja`, `ko`, `en`, `es`, `fr`, `de`, `pt` (others fall back to syllable estimation).
- Read `dub_scratch/segments_compact.txt` (`id|dur|target_budget|source_text`, or `id|speaker|dur|target_budget|source_text` for multi-speaker diarized SRTs) with `read_file`.
- **Multi-speaker preservation:** If the source SRT contains `[SPEAKER_00]` / `[SPEAKER_01]` tags (e.g., from `whisperx-diarize`), `clean_srt.py` preserves speaker boundaries and records `"speaker"` in `segments.json`. Do **not** include `[SPEAKER_XX]` inside `translations_<lang>.json` — `verify_and_build_srt.py` automatically re-attaches `[SPEAKER_XX]` to each cue in the output `.srt`!

### Step 2: Translate with Duration & Tone Matching

Read `dub_scratch/segments_compact.txt` and write `dub_scratch/translations_<lang>.json`
(using `write_file`) mapping each string cue ID (`"1"`, `"2"`, ...) to its translated spoken line:

- **Match the time window, not literal word count**: Aim for the target spoken budget shown in `segments_compact.txt` so TTS fits without aggressive time-stretching.
- **Fix obvious auto-caption errors** using surrounding context (e.g., misheard proper nouns or game terms).
- **Keep TTS-clean punctuation**: Use natural target-language punctuation (`，。？！` / `、。？！` / `, . ? !`) for prosody; omit stage directions, brackets, or speaker arrows (`>>`, `[laughter]`).
- **Match the original energy & register** (e.g., casual gaming slang, comedic pauses, abrupt cut-offs).
- **Custom Glossary / Dictionary:** Check if `glossary.json` exists in the current chat folder or workspace root (`workspace:/glossary.json`), or if the user specified glossary rules in chat (e.g. `sister = 姐姐 (never 妹妹)`, `Gilla = 吉拉`, `keep Slat as-is`). Save any user-provided rules to `dub_scratch/glossary.json` in this format so `verify_and_build_srt.py` can enforce them automatically:
  ```json
  {
    "sister": { "prefer": "姐姐", "avoid": ["妹妹"] },
    "Gilla": "吉拉",
    "Slat": "Slat"
  }
  ```

### Step 3: Verify Spoken Pacing & Build the Output SRT

Run `verify_and_build_srt.py` to validate completeness, estimate spoken rate per cue,
flag any cues that are too fast (risk of TTS overflow), verify glossary rules (if `--glossary` is passed), and write the output `.srt`:

```powershell
python "$env:YTD_SKILLS_DIR\srt-dubbing-translate\scripts\verify_and_build_srt.py" --segments 'dub_scratch/segments.json' --translations 'dub_scratch/translations_zh.json' --lang 'zh' --out 'output.zh.srt' --glossary 'dub_scratch/glossary.json'
```

*(Omit `--glossary` when no custom dictionary is used.)*

### Target Spoken-Rate Guidelines

| Language | Unit | Natural / Energetic Target | Tighten If Above |
| :--- | :--- | :--- | :--- |
| Chinese (`zh`) | syllables/sec | 4.3 – 5.3 syl/s | > 6.5 syl/s |
| Japanese (`ja`) | morae/sec | 7.5 – 9.5 morae/s | > 12.0 morae/s |
| Korean (`ko`) | syllables/sec | 4.8 – 6.0 syl/s | > 7.5 syl/s |
| English / European (`en`, `es`, `fr`, `de`, `pt`) | syllables/sec | 4.0 – 5.2 syl/s | > 6.5 syl/s |

### Step 4: Tighten Fast Outliers & Final Check

1. For every cue flagged as `FAST` or `GLOSSARY` by `verify_and_build_srt.py`, tighten wording or fix the terminology while preserving meaning and tone.
2. Re-run `verify_and_build_srt.py` until **0 cues exceed the fast threshold** and **0 glossary violations** remain (sparse `SLOW` cues are fine when the original video has natural pauses or outro cards).
3. Spot-check the beginning and end of the generated `.srt` with `read_file` (`start_line`/`end_line`) to confirm valid UTF-8 encoding, sequential IDs, and non-overlapping timestamps.
