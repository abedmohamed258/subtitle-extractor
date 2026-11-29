#!/usr/bin/env python3
"""
Local transcription helper (personal study).

Turns an audio or video file that YOU legitimately have (your own recording, a lesson file the
teacher gave you, a non-DRM lecture) into subtitles and text, fully offline on your own machine
with faster-whisper. It never touches a website, never records playback, and cannot open
DRM-protected streams. If a file is encrypted or protected it will simply fail to decode.

Usage:
  pip install faster-whisper
  python transcribe.py lecture.mp4 --lang ar --model small --out ./out
Outputs: lecture.srt, lecture.vtt, lecture.txt, lecture.md (2-minute section headers).
Models (accuracy vs speed): tiny, base, small, medium, large-v3. Arabic: use small or better.
"""
import argparse
import os
import sys


def ts(sec, comma):
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    sep = "," if comma else "."
    return "%02d:%02d:%02d%s%03d" % (h, m, s, sep, ms)


def to_srt(segs):
    out = []
    for i, (a, b, t) in enumerate(segs, 1):
        out.append("%d\n%s --> %s\n%s\n" % (i, ts(a, True), ts(b, True), t))
    return "\n".join(out)


def to_vtt(segs):
    out = ["WEBVTT\n"]
    for a, b, t in segs:
        out.append("%s --> %s\n%s\n" % (ts(a, False), ts(b, False), t))
    return "\n".join(out)


def to_txt(segs):
    return "\n".join(t for _, _, t in segs) + "\n"


def to_md(segs, title):
    out = ["# " + title, ""]
    block = -1
    for a, _, t in segs:
        b = int(a // 120)
        if b != block:
            block = b
            out += ["", "## %02d:%02d" % (b * 2 // 60, b * 2 % 60), ""]
        out.append(t)
    return "\n".join(out) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Transcribe a local audio/video file offline (personal study).")
    ap.add_argument("file")
    ap.add_argument("--lang", default=None, help="language code, e.g. ar, en. Default: auto-detect")
    ap.add_argument("--model", default="small")
    ap.add_argument("--out", default=".")
    ap.add_argument("--device", default="auto", help="auto, cpu or cuda")
    args = ap.parse_args(argv)
    if not os.path.isfile(args.file):
        sys.exit("File not found: " + args.file)
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        sys.exit("Install first: pip install faster-whisper")
    model = WhisperModel(args.model, device=args.device, compute_type="int8" if args.device in ("auto", "cpu") else "float16")
    it, info = model.transcribe(args.file, language=args.lang, vad_filter=True)
    segs = [(s.start, s.end, s.text.strip()) for s in it if s.text.strip()]
    if not segs:
        sys.exit("No speech found (or the file could not be decoded).")
    base = os.path.splitext(os.path.basename(args.file))[0]
    os.makedirs(args.out, exist_ok=True)
    for ext, body in (("srt", to_srt(segs)), ("vtt", to_vtt(segs)), ("txt", to_txt(segs)), ("md", to_md(segs, base))):
        with open(os.path.join(args.out, base + "." + ext), "w", encoding="utf-8") as f:
            f.write(body)
    print("language=%s segments=%d -> %s" % (info.language, len(segs), os.path.abspath(args.out)))


if __name__ == "__main__":
    main()
