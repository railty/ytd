import argparse
import json
import re
from pathlib import Path

# Target spoken units per second (energetic narration default)
LANG_TARGETS = {
    "zh": ("syl", 4.6),
    "ja": ("morae", 8.5),
    "ko": ("syl", 5.2),
    "en": ("syl", 4.5),
    "es": ("syl", 5.0),
    "fr": ("syl", 4.8),
    "de": ("syl", 4.5),
    "pt": ("syl", 4.8),
}

NON_SPEECH_RE = re.compile(r"\[(?:laughter|music|applause|cheering|sigh|cough|inaudible|__)\]", re.IGNORECASE)
SPEAKER_TAG_RE = re.compile(r"^\s*\[([A-Za-z0-9_\- ]{1,32})\]\s*")


def ts_to_ms(ts: str) -> int:
    h, m, s_ms = ts.split(":")
    s, ms = s_ms.split(",")
    return ((int(h) * 60 + int(m)) * 60 + int(s)) * 1000 + int(ms)


def ms_to_ts(ms: int) -> str:
    ms = max(0, int(round(ms)))
    h = ms // 3600000
    ms %= 3600000
    m = ms // 60000
    ms %= 60000
    s = ms // 1000
    ms %= 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def parse_speaker_and_clean(text: str) -> tuple[str | None, bool, str]:
    speaker = None
    has_chevron = False
    m = SPEAKER_TAG_RE.match(text)
    if m:
        tag = m.group(1).strip()
        if not NON_SPEECH_RE.fullmatch(f"[{tag}]"):
            speaker = tag
            text = text[m.end() :]
    if re.match(r"^\s*>>\s*", text):
        has_chevron = True
        text = re.sub(r"^\s*>>\s*", "", text)
    text = NON_SPEECH_RE.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    return speaker, has_chevron, text


def parse_srt(path: Path):
    raw = path.read_text(encoding="utf-8-sig")
    blocks = re.split(r"\r?\n\r?\n+", raw.strip())
    parsed = []
    short_transition_count = 0

    for b in blocks:
        lines = [l.rstrip() for l in b.splitlines()]
        if len(lines) < 3:
            continue
        m = re.match(r"(\d\d:\d\d:\d\d,\d\d\d)\s*-->\s*(\d\d:\d\d:\d\d,\d\d\d)", lines[1])
        if not m:
            continue
        start_ms = ts_to_ms(m.group(1))
        end_ms = ts_to_ms(m.group(2))
        if end_ms - start_ms <= 50:
            short_transition_count += 1
            continue
        parsed_lines = []
        cue_speaker = None
        cue_break = False
        for l in lines[2:]:
            spk, has_chev, cleaned = parse_speaker_and_clean(l)
            if spk and cue_speaker is None:
                cue_speaker = spk
            if has_chev:
                cue_break = True
            if cleaned:
                parsed_lines.append((spk, has_chev, cleaned))
        if not parsed_lines:
            continue
        parsed.append(
            {
                "start": start_ms,
                "end": end_ms,
                "lines": [x[2] for x in parsed_lines],
                "speaker": cue_speaker,
                "break": cue_break,
                "last_break": parsed_lines[-1][1],
            }
        )

    # Auto-detect YouTube rolling captions (many <=50ms cues or repeated prev line)
    overlap_repeats = 0
    for i in range(1, min(len(parsed), 40)):
        prev_last = parsed[i - 1]["lines"][-1]
        if len(parsed[i]["lines"]) >= 2 and parsed[i]["lines"][0] == prev_last:
            overlap_repeats += 1
    is_rolling = short_transition_count >= 5 or overlap_repeats >= 3

    chunks = []
    for item in parsed:
        new_text = item["lines"][-1] if is_rolling else " ".join(item["lines"])
        if not new_text:
            continue
        if chunks and chunks[-1]["text"] == new_text and chunks[-1]["speaker"] == item["speaker"]:
            continue
        chunks.append(
            {
                "start": item["start"],
                "end": item["end"],
                "text": new_text,
                "speaker": item["speaker"],
                "break": item["last_break"] if is_rolling else item["break"],
            }
        )
    return chunks, is_rolling


def split_into_sentences(chunks, lang: str):
    unit_name, target_rate = LANG_TARGETS.get(lang, ("syl", 4.5))
    words = []
    for ch in chunks:
        toks = ch["text"].split()
        if not toks:
            continue
        dur = max(1, ch["end"] - ch["start"])
        total_chars = sum(len(t) for t in toks) or 1
        cur = ch["start"]
        for i, tok in enumerate(toks):
            w_dur = dur * (len(tok) / total_chars)
            w_end = ch["end"] if i == len(toks) - 1 else cur + w_dur
            words.append(
                {
                    "w": tok,
                    "start": cur,
                    "end": w_end,
                    "speaker": ch.get("speaker"),
                    "break": bool(ch.get("break")) and i == 0,
                }
            )
            cur = w_end

    segments = []
    buf = []

    def flush():
        nonlocal buf
        if not buf:
            return
        text = " ".join(x["w"] for x in buf)
        start = int(round(buf[0]["start"]))
        end = int(round(buf[-1]["end"]))
        dur_s = (end - start) / 1000.0
        seg = {
            "id": len(segments) + 1,
            "start_ms": start,
            "end_ms": end,
            "start": ms_to_ts(start),
            "end": ms_to_ts(end),
            "dur": round(dur_s, 2),
            "src": text,
            "target_units": max(2, round(dur_s * target_rate)),
            "unit": unit_name,
        }
        if buf[0].get("speaker"):
            seg["speaker"] = buf[0]["speaker"]
        segments.append(seg)
        buf = []

    for w in words:
        if buf:
            speaker_changed = w.get("speaker") != buf[-1].get("speaker")
            if speaker_changed or w.get("break") or (w["start"] - buf[-1]["end"]) > 600:
                flush()
        buf.append(w)
        tok = w["w"]
        dur_so_far = (buf[-1]["end"] - buf[0]["start"]) / 1000.0
        is_sentence_end = bool(re.search(r"[.!?。！？][\"'\)]*$", tok)) and tok.lower() not in (
            "mr.", "mrs.", "ms.", "dr.", "vs.", "st.", "etc.", "e.g.", "i.e."
        )
        is_comma = bool(re.search(r"[,;:，；：][\"'\)]*$", tok))
        if is_sentence_end:
            flush()
        elif is_comma and dur_so_far >= 4.5:
            flush()
        elif dur_so_far >= 7.5:
            flush()
    flush()

    # Guarantee strictly non-overlapping timestamps
    for i in range(1, len(segments)):
        if segments[i]["start_ms"] < segments[i - 1]["end_ms"]:
            mid = (segments[i]["start_ms"] + segments[i - 1]["end_ms"]) // 2
            segments[i - 1]["end_ms"] = mid
            segments[i - 1]["end"] = ms_to_ts(mid)
            segments[i - 1]["dur"] = round((segments[i - 1]["end_ms"] - segments[i - 1]["start_ms"]) / 1000.0, 2)
            segments[i - 1]["target_units"] = max(2, round(segments[i - 1]["dur"] * target_rate))
            segments[i]["start_ms"] = mid
            segments[i]["start"] = ms_to_ts(mid)
            segments[i]["dur"] = round((segments[i]["end_ms"] - segments[i]["start_ms"]) / 1000.0, 2)
            segments[i]["target_units"] = max(2, round(segments[i]["dur"] * target_rate))

    return segments


def main():
    ap = argparse.ArgumentParser(description="Clean and segment an SRT file for TTS dubbing translation.")
    ap.add_argument("--input", required=True, help="Path to source .srt file")
    ap.add_argument("--lang", default="zh", help="Target language code (zh, ja, ko, en, es, fr, de, pt)")
    ap.add_argument("--out-dir", required=True, help="Directory for segments.json and segments_compact.txt")
    args = ap.parse_args()

    src_path = Path(args.input)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    chunks, is_rolling = parse_srt(src_path)
    segments = split_into_sentences(chunks, args.lang.lower())

    seg_json = out_dir / "segments.json"
    seg_txt = out_dir / "segments_compact.txt"
    has_speakers = any(s.get("speaker") for s in segments)
    seg_json.write_text(json.dumps(segments, ensure_ascii=False, indent=2), encoding="utf-8")
    if has_speakers:
        seg_txt.write_text(
            "\n".join(
                f"{s['id']}|{s.get('speaker', 'SPEAKER_00')}|{s['dur']}s|~{s['target_units']}{s['unit']}|{s['src']}"
                for s in segments
            ),
            encoding="utf-8",
        )
    else:
        seg_txt.write_text(
            "\n".join(f"{s['id']}|{s['dur']}s|~{s['target_units']}{s['unit']}|{s['src']}" for s in segments),
            encoding="utf-8",
        )

    print(f"Detected rolling captions: {is_rolling}")
    if has_speakers:
        unique_spks = sorted({s.get("speaker") for s in segments if s.get("speaker")})
        print(f"Detected speakers ({len(unique_spks)}): {', '.join(unique_spks)}")
    print(f"Raw chunks: {len(chunks)} -> Clean segments: {len(segments)}")
    if segments:
        print(f"Timeline: {segments[0]['start']} --> {segments[-1]['end']}")
    print(f"Wrote: {seg_json}")
    print(f"Wrote: {seg_txt}")


if __name__ == "__main__":
    main()
