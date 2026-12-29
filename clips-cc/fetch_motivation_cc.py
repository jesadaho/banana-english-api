#!/usr/bin/env python3
"""Fetch English captions for the Motivation clips (Goalcast speeches).

Stores under clips-cc/motivation/<n-slug>/: clip.json + <id>.en*.srt
Prefers human captions; falls back to auto captions only if none exist.

Usage (on the Mac, needs yt-dlp):
  python3 clips-cc/fetch_motivation_cc.py
"""
from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path

OUT = Path(__file__).resolve().parent / "motivation"
YT = "/opt/homebrew/bin/yt-dlp"

# (youtube_id, title, level) — picked 2026-11-13, all Goalcast, 1:42–3:13,
# human English captions, embeddable.
CLIPS = [
    ("392zROdPBm4", "Why Fear Doesn't Hold Me Back | Charlie Day", "B1"),
    ("HuCKRRWjzVE", "How Failure Leads To Success | Denzel Washington", "A2"),
    ("Qx-zU9S5oOw", "The Most Important Life Lesson | Jack Ma", "A2"),
    ("m0xijHHvN2I", "What Lies on the Other Side of Fear | Will Smith", "A2"),
    ("ejXjssd1RPg", "Power Through Adversity | Sylvester Stallone", "A2"),
    ("IHHF8h-zcas", "How to Be Bigger Than Yourself | Jim Carrey", "A2"),
    ("s4_11ApT26k", "Most Inspiring Speech | Arnold Schwarzenegger", "A2"),
    ("L6Dnmz-TRx8", "Motivational Speech To Overcome All Obstacles", "B1"),
    ("7aIOTxy2pII", "How To Do The Thing You're Afraid To Do | Elliott Hulse", "B1"),
    ("ewmjXZCn24A", "What You Need to Make Your Dreams Come True | Tyler Perry", "A2"),
]


def slugify(text: str, max_len: int = 60) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return (s[:max_len] or "clip").rstrip("-")


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, text=True, capture_output=True)


def fetch(i: int, vid: str, title: str, level: str) -> dict:
    dest = OUT / slugify(f"{i}-{title}")
    dest.mkdir(parents=True, exist_ok=True)
    url = f"https://www.youtube.com/watch?v={vid}"
    print(f"\n=== {i}. {title} ({vid})", flush=True)
    if not list(dest.glob("*.srt")):
        # Human captions first; auto captions only as a fallback.
        for flags in (["--write-subs"], ["--write-auto-subs"]):
            r = run([YT, "--skip-download", "--no-playlist", *flags,
                     "--sub-langs", "en.*,en", "--convert-subs", "srt",
                     "-o", str(dest / "%(id)s"), url])
            if "429" in (r.stdout + r.stderr):
                print("429 — sleeping 30s", flush=True)
                time.sleep(30)
            if list(dest.glob("*.srt")):
                break
            time.sleep(3)
    srts = sorted(p.name for p in dest.glob("*.srt"))
    meta = {
        "category": "motivation",
        "index": i,
        "title": title,
        "level": level,
        "source": "YouTube",
        "youtube_id": vid,
        "url": url,
        "channel": "Goalcast",
        "subtitle_files": srts,
        "ok": bool(srts),
    }
    (dest / "clip.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("subs:", srts or "NONE", flush=True)
    return meta


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    results = [fetch(i, *c) for i, c in enumerate(CLIPS, start=1)]
    (OUT / "summary.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    ok = sum(1 for r in results if r["ok"])
    print(f"\nDone: {ok}/{len(results)} with captions → {OUT}")
    return 0 if ok == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
