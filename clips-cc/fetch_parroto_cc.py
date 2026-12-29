#!/usr/bin/env python3
"""Fetch English captions for Parroto popular clips (from the xlsx catalog).

Stores under clips-cc/parroto/<category-slug>/<clip-slug>/:
  clip.json + *.srt (or *.vtt)

Usage:
  python3 fetch_parroto_cc.py [/path/to/parroto-popular-clips.xlsx]
  python3 fetch_parroto_cc.py --limit 20          # first N YouTube rows
  python3 fetch_parroto_cc.py --category Kids
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

OUT = Path(__file__).resolve().parent / "parroto"
YT = "/opt/homebrew/bin/yt-dlp"
DEFAULT_XLSX = Path("/Users/jesada/Downloads/parroto-popular-clips.xlsx")


def slugify(text: str, max_len: int = 60) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return (s[:max_len] or "clip").rstrip("-")


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, text=True, capture_output=True)


def load_rows(xlsx: Path) -> list[dict]:
    try:
        import openpyxl
    except ImportError:
        # Prefer a local venv if present.
        venv_py = Path("/tmp/xlsx-venv/bin/python")
        if venv_py.exists():
            raise SystemExit(
                f"openpyxl missing in this interpreter; run with:\n"
                f"  {venv_py} {Path(__file__).name} ..."
            )
        raise

    wb = openpyxl.load_workbook(xlsx, read_only=False, data_only=True)
    rows: list[dict] = []
    for sheet in wb.sheetnames:
        if sheet == "Summary":
            continue
        ws = wb[sheet]
        header = None
        for i, row in enumerate(ws.iter_rows(min_row=1), start=1):
            vals = [c.value for c in row]
            if i == 1:
                header = vals
                continue
            if not vals or not vals[1]:
                continue
            title = str(vals[1]).strip()
            source = str(vals[4] or "").strip()
            # Exact YouTube only — "Audio (ไม่ใช่ YouTube)" also contains the word.
            if source != "YouTube":
                continue
            # Hyperlink on the search column (usually last / col I)
            search_url = ""
            for cell in row:
                if cell.hyperlink and cell.hyperlink.target:
                    search_url = cell.hyperlink.target
                    break
            query = title
            if search_url and "search_query=" in search_url:
                q = parse_qs(urlparse(search_url).query).get("search_query", [""])[0]
                if q:
                    query = unquote(q)
            rows.append(
                {
                    "category": sheet,
                    "index": vals[0],
                    "title": title,
                    "level": str(vals[2] or "").strip() or None,
                    "duration": str(vals[3] or "").strip() or None,
                    "source": source,
                    "pro": bool(vals[5]) if len(vals) > 5 else False,
                    "views": vals[6] if len(vals) > 6 else None,
                    "in_app": vals[7] if len(vals) > 7 else None,
                    "search_query": query,
                    "search_url": search_url,
                }
            )
    wb.close()
    return rows


def fetch_one(item: dict, attempt: int = 1) -> dict:
    cat = slugify(item["category"], 40)
    slug = slugify(f"{item.get('index') or ''}-{item['title']}")
    dest = OUT / cat / slug
    dest.mkdir(parents=True, exist_ok=True)

    existing_subs = list(dest.glob("*.srt")) + list(dest.glob("*.vtt"))
    meta_path = dest / "clip.json"
    if existing_subs and meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        meta["ok"] = True
        meta["skipped"] = "already_have_subs"
        print(f"SKIP [{item['category']}] {item['title']}", flush=True)
        return meta

    query = item["search_query"] or item["title"]
    print(
        f"\n=== [{item['category']}] #{item.get('index')} {item['title']} "
        f"(try {attempt}) ===",
        flush=True,
    )

    probe = run(
        [
            YT,
            "--skip-download",
            "--no-playlist",
            "--print",
            "%(id)s\t%(webpage_url)s\t%(title)s\t%(channel,uploader|)s\t%(duration|)s",
            f"ytsearch1:{query}",
        ]
    )
    if probe.returncode != 0:
        err = (probe.stderr or probe.stdout or "").strip()[-500:]
        print("PROBE FAIL:", err, flush=True)
        if "429" in err and attempt < 4:
            wait = 20 * attempt
            print(f"sleep {wait}s then retry…", flush=True)
            time.sleep(wait)
            return fetch_one(item, attempt + 1)
        return {**item, "ok": False, "error": err, "dest": str(dest)}

    line = (probe.stdout or "").strip().splitlines()[-1]
    parts = line.split("\t")
    if len(parts) < 3:
        return {**item, "ok": False, "error": f"bad probe: {line!r}", "dest": str(dest)}
    vid, url, title = parts[0], parts[1], parts[2]
    channel = parts[3] if len(parts) > 3 else ""
    duration = parts[4] if len(parts) > 4 else ""
    print(f"→ {title}\n  {url}", flush=True)

    meta = {
        **item,
        "youtube_id": vid,
        "resolved_title": title,
        "url": url,
        "channel": channel,
        "resolved_duration": int(duration) if str(duration).isdigit() else duration,
        "dest": str(dest),
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    for langs in ("en", "en-US", "en.*"):
        existing = list(dest.glob(f"{vid}.*.srt")) + list(dest.glob(f"{vid}.*.vtt"))
        if existing:
            break
        time.sleep(2)
        sub = run(
            [
                YT,
                "--skip-download",
                "--no-playlist",
                "--write-subs",
                "--write-auto-subs",
                "--sub-langs",
                langs,
                "--convert-subs",
                "srt",
                "-o",
                str(dest / "%(id)s"),
                url,
            ]
        )
        out = (sub.stdout or "") + (sub.stderr or "")
        if "429" in out:
            wait = 25 * attempt
            print(f"429 on subs ({langs}); sleep {wait}s", flush=True)
            time.sleep(wait)
            continue
        if sub.returncode != 0 and "Unable to download" in out:
            print(f"no subs for {langs}", flush=True)
            continue

    srts = sorted(dest.glob("*.srt"))
    vtts = sorted(dest.glob("*.vtt"))
    meta["ok"] = bool(srts or vtts)
    meta["subtitle_files"] = [p.name for p in srts + vtts]
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("subs:", meta["subtitle_files"] or "NONE", flush=True)
    return meta


def already_have_subs(item: dict) -> bool:
    cat = slugify(item["category"], 40)
    slug = slugify(f"{item.get('index') or ''}-{item['title']}")
    dest = OUT / cat / slug
    meta_path = dest / "clip.json"
    existing_subs = list(dest.glob("*.srt")) + list(dest.glob("*.vtt"))
    return bool(existing_subs and meta_path.exists())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx", nargs="?", default=str(DEFAULT_XLSX))
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--category", default="")
    ap.add_argument(
        "--category-order",
        default="",
        help="Comma-separated category names; process in that order (others last)",
    )
    ap.add_argument(
        "--missing-only",
        action="store_true",
        help="Only clips that do not already have .srt/.vtt on disk",
    )
    ap.add_argument("--sleep", type=float, default=8.0)
    args = ap.parse_args()

    xlsx = Path(args.xlsx)
    if not xlsx.exists():
        print("missing xlsx:", xlsx, file=sys.stderr)
        return 2

    OUT.mkdir(parents=True, exist_ok=True)
    catalog_copy = OUT / "parroto-popular-clips.xlsx"
    if xlsx.resolve() != catalog_copy.resolve():
        shutil.copy2(xlsx, catalog_copy)

    rows = load_rows(xlsx)
    if args.category:
        rows = [r for r in rows if r["category"] == args.category]
    if args.category_order.strip():
        order = [c.strip() for c in args.category_order.split(",") if c.strip()]
        rank = {name: i for i, name in enumerate(order)}
        rows = [
            r
            for _, r in sorted(
                enumerate(rows),
                key=lambda ir: (rank.get(ir[1]["category"], len(order)), ir[0]),
            )
        ]
    if args.missing_only:
        before = len(rows)
        rows = [r for r in rows if not already_have_subs(r)]
        print(f"missing-only: {len(rows)}/{before} still need captions", flush=True)
    if args.limit > 0:
        rows = rows[: args.limit]

    manifest = OUT / "manifest.json"
    manifest.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"catalog: {len(rows)} YouTube clips → {OUT}", flush=True)
    if args.category_order.strip():
        from collections import Counter

        print("order:", dict(Counter(r["category"] for r in rows)), flush=True)

    results = []
    for i, item in enumerate(rows):
        if i:
            time.sleep(args.sleep)
        results.append(fetch_one(item))

    summary = OUT / "summary-retry.json" if args.missing_only else OUT / "summary.json"
    summary.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    ok = sum(1 for r in results if r.get("ok"))
    print(f"\n==== DONE {ok}/{len(results)} with captions ====", flush=True)
    print(f"summary: {summary}", flush=True)
    return 0 if ok == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
