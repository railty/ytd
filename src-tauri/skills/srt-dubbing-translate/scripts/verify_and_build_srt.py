import argparse
import json
import re
from pathlib import Path

SMALL_KANA = set("ゃゅょぁぃぅぇぉャュョァィゥェォ")
SPEAKER_TAG_RE = re.compile(r"^\s*\[([A-Za-z0-9_\- ]{1,32})\]\s*")

# Language pacing thresholds: (unit_name, max_fast_rate, min_slow_rate)
THRESHOLDS = {
    "zh": ("syl/s", 6.5, 2.8),
    "ja": ("morae/s", 12.0, 4.5),
    "ko": ("syl/s", 7.5, 3.0),
    "en": ("syl/s", 6.5, 2.5),
    "es": ("syl/s", 7.0, 2.8),
    "fr": ("syl/s", 6.8, 2.8),
    "de": ("syl/s", 6.5, 2.5),
    "pt": ("syl/s", 6.8, 2.8),
}


def est_latin_syllables(word: str) -> int:
    w = word.lower()
    if len(w) <= 3 and w.isalpha() and not re.search(r"[aeiouy]", w):
        return len(w)  # acronym like VR, TTT, FPS
    if w.isdigit():
        return max(1, len(w))
    groups = re.findall(r"[aeiouy]+", w)
    count = len(groups)
    if w.endswith("e") and count > 1:
        count -= 1
    return max(1, count)


def est_spoken_units(text: str, lang: str) -> float:
    if lang == "ja":
        morae = 0.0
        for ch in text:
            if "\u3040" <= ch <= "\u30ff":
                if ch not in SMALL_KANA:
                    morae += 1.0
            elif "\u4e00" <= ch <= "\u9fff":
                morae += 1.65
        for tok in re.findall(r"[A-Za-z0-9]+", text):
            morae += max(2.0, est_latin_syllables(tok) * 2.0)
        return morae

    if lang == "zh":
        zh = len(re.findall(r"[\u4e00-\u9fff]", text))
        latin = sum(est_latin_syllables(t) for t in re.findall(r"[A-Za-z0-9]+", text))
        return zh + latin

    if lang == "ko":
        ko = len(re.findall(r"[\uac00-\ud7a3]", text))
        latin = sum(est_latin_syllables(t) for t in re.findall(r"[A-Za-z0-9]+", text))
        return ko + latin

    # Default syllable estimation for English & European languages
    return sum(est_latin_syllables(t) for t in re.findall(r"[A-Za-zÀ-ÿ0-9]+", text))


def main():
    ap = argparse.ArgumentParser(description="Verify TTS spoken pacing and build translated SRT.")
    ap.add_argument("--segments", required=True, help="Path to segments.json from clean_srt.py")
    ap.add_argument("--translations", required=True, help="Path to JSON dict mapping segment id -> translated text")
    ap.add_argument("--lang", required=True, help="Target language code (zh, ja, ko, en, es, fr, de, pt)")
    ap.add_argument("--out", required=True, help="Output .srt file path")
    ap.add_argument("--max-rate", type=float, default=None, help="Optional override for fast-cue threshold")
    args = ap.parse_args()

    lang = args.lang.lower()
    unit_label, fast_thresh, slow_thresh = THRESHOLDS.get(lang, ("syl/s", 6.5, 2.5))
    if args.max_rate is not None:
        fast_thresh = args.max_rate

    segments = json.loads(Path(args.segments).read_text(encoding="utf-8"))
    raw_trans = json.loads(Path(args.translations).read_text(encoding="utf-8"))
    trans = {int(k): v.strip() for k, v in raw_trans.items()}

    missing = [s["id"] for s in segments if s["id"] not in trans or not trans[s["id"]]]
    if missing:
        raise SystemExit(f"ERROR: Missing or empty translations for segment IDs: {missing[:20]}")

    rates = []
    too_fast = []
    too_slow = []
    srt_blocks = []

    for s in segments:
        sid = s["id"]
        raw_txt = trans[sid]
        # Strip any accidental speaker prefix before measuring spoken rate
        spoken_txt = SPEAKER_TAG_RE.sub("", raw_txt).strip()
        units = est_spoken_units(spoken_txt, lang)
        dur = max(0.3, float(s["dur"]))
        rate = units / dur
        rates.append(rate)
        if rate > fast_thresh:
            too_fast.append((sid, dur, round(units, 1), round(rate, 2), spoken_txt))
        elif rate < slow_thresh and dur >= 1.5:
            too_slow.append((sid, dur, round(units, 1), round(rate, 2), spoken_txt))
        speaker = s.get("speaker")
        out_txt = f"[{speaker}] {spoken_txt}" if speaker else spoken_txt
        srt_blocks.append(f"{sid}\n{s['start']} --> {s['end']}\n{out_txt}\n")

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(srt_blocks), encoding="utf-8")

    avg_rate = sum(rates) / len(rates) if rates else 0.0
    print(f"Wrote {len(srt_blocks)} cues to {out_path}")
    print(f"Average spoken rate: {avg_rate:.2f} {unit_label} (min={min(rates):.2f}, max={max(rates):.2f})")
    print(f"Too fast (>{fast_thresh} {unit_label}): {len(too_fast)}")
    for x in sorted(too_fast, key=lambda r: -r[3]):
        print(f"  FAST #{x[0]} ({x[1]}s, {x[2]}u, {x[3]} {unit_label}): {x[4]}")
    print(f"Too slow (<{slow_thresh} {unit_label}, >=1.5s): {len(too_slow)}")
    for x in sorted(too_slow, key=lambda r: r[3]):
        print(f"  SLOW #{x[0]} ({x[1]}s, {x[2]}u, {x[3]} {unit_label}): {x[4]}")


if __name__ == "__main__":
    main()
