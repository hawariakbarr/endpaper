#!/usr/bin/env python3
"""Repeatable PDF-to-EPUB quality probe for comparing before/after engine upgrades."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

import pymupdf

EPUBCHECK_DEFAULT = Path(__file__).resolve().parents[1] / "lib" / "epubcheck.jar"


def _strip_tags(raw: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", raw)).strip()


def _run_epubcheck(epub_path: Path, jar_path: Path) -> int | None:
    if not jar_path.is_file():
        return None
    res = subprocess.run(
        ["java", "-jar", str(jar_path), str(epub_path)],
        capture_output=True,
        text=True,
        timeout=120,
    )
    if res.returncode == 0:
        return 0
    combined = f"{res.stdout}\n{res.stderr}"
    errors = len(re.findall(r"^(?:ERROR|FATAL)\b", combined, re.M))
    return max(1, errors)


def probe_pair(
    pdf_path: Path,
    epub_path: Path,
    *,
    label: str | None = None,
    epubcheck_jar: Path = EPUBCHECK_DEFAULT,
    skip_epubcheck: bool = False,
) -> dict[str, object]:
    doc = pymupdf.open(str(pdf_path))
    try:
        pdf_pages = len(doc)
        pdf_toc_count = len(doc.get_toc(simple=True) or [])
    finally:
        doc.close()

    pdf_bytes = pdf_path.stat().st_size
    epub_bytes = epub_path.stat().st_size

    with zipfile.ZipFile(epub_path) as zf:
        names = zf.namelist()
        opf_names = [n for n in names if n.endswith(".opf")]
        opf_text = zf.read(opf_names[0]).decode("utf-8", "ignore") if opf_names else ""
        is_fixed_layout = "pre-paginated" in opf_text

        xhtmls = sorted(
            n for n in names if n.endswith(".xhtml") and not n.endswith("nav.xhtml")
        )
        imgs = [
            n
            for n in names
            if "/images/" in n
            or n.startswith("images/")
            or n.endswith((".jpg", ".jpeg", ".png", ".webp"))
        ]
        img_bytes = sum(zf.getinfo(n).file_size for n in imgs)

        total_p = 0
        short_p = 0
        digit_only_p = 0
        broken_hyphens = 0
        soft_hyphens = 0
        em_tags = 0
        strong_tags = 0
        repeated_lines: Counter[str] = Counter()
        first_prose_samples: list[str] = []

        for ch_name in xhtmls:
            raw = zf.read(ch_name).decode("utf-8", "ignore")
            em_tags += len(re.findall(r"<em>", raw))
            strong_tags += len(re.findall(r"<strong>", raw))
            for p_raw in re.findall(r"<p[^>]*>(.*?)</p>", raw, re.S):
                txt = _strip_tags(p_raw)
                if not txt:
                    continue
                total_p += 1
                if len(txt) < 45:
                    short_p += 1
                if re.fullmatch(r"\d{1,4}", txt):
                    digit_only_p += 1
                broken_hyphens += len(re.findall(r"[A-Za-z]-\s+[a-z]", txt))
                soft_hyphens += txt.count("\u00ad")
                norm = re.sub(r"\d+", "", txt).strip().lower()
                if 4 <= len(norm) <= 60:
                    repeated_lines[norm] += 1
                if len(first_prose_samples) < 3 and len(txt) >= 20:
                    first_prose_samples.append(txt[:90])

        watermark_hits = sum(
            count
            for text, count in repeated_lines.items()
            if count >= max(5, pdf_pages // 10)
            and any(
                tok in text
                for tok in (".com", ".net", ".org", "blogspot", "chapter", "harry potter")
            )
        )

    epubcheck_errors = None if skip_epubcheck else _run_epubcheck(epub_path, epubcheck_jar)

    return {
        "label": label or pdf_path.stem,
        "pdf_pages": pdf_pages,
        "pdf_toc_entries": pdf_toc_count,
        "pdf_kb": round(pdf_bytes / 1024, 1),
        "epub_kb": round(epub_bytes / 1024, 1),
        "size_ratio": round(epub_bytes / max(1, pdf_bytes), 2),
        "layout": "fixed" if is_fixed_layout else "reflowable",
        "chapters": len(xhtmls),
        "images": len(imgs),
        "images_kb": round(img_bytes / 1024, 1),
        "paragraphs": total_p,
        "short_p_pct": round((short_p / total_p) * 100, 1) if total_p else 0.0,
        "digit_only_p": digit_only_p,
        "broken_hyphens": broken_hyphens,
        "soft_hyphens": soft_hyphens,
        "em_tags": em_tags,
        "strong_tags": strong_tags,
        "repeated_noise": watermark_hits,
        "epubcheck_errors": epubcheck_errors,
        "samples": first_prose_samples,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe PDF-to-EPUB conversion quality.")
    parser.add_argument(
        "pairs",
        nargs="+",
        help="Pairs in label=pdf_path:epub_path format",
    )
    parser.add_argument("--json", action="store_true", help="Print JSON output")
    parser.add_argument("--skip-epubcheck", action="store_true")
    args = parser.parse_args()

    results = []
    for item in args.pairs:
        if "=" in item:
            label, paths = item.split("=", 1)
        else:
            label, paths = None, item
        pdf_s, epub_s = paths.split(":", 1)
        results.append(
            probe_pair(
                Path(pdf_s),
                Path(epub_s),
                label=label,
                skip_epubcheck=args.skip_epubcheck,
            )
        )

    if args.json:
        print(json.dumps(results, indent=2, ensure_ascii=False))
        return 0

    for r in results:
        print(
            f"[{r['label']}] {r['layout']} | PDF {r['pdf_kb']}KB ({r['pdf_pages']}p) -> "
            f"EPUB {r['epub_kb']}KB ({r['size_ratio']}x) | ch={r['chapters']} imgs={r['images']} ({r['images_kb']}KB) | "
            f"p={r['paragraphs']} (short={r['short_p_pct']}%, digits={r['digit_only_p']}) | "
            f"hyphs={r['broken_hyphens']}+{r['soft_hyphens']}shy | em={r['em_tags']} strong={r['strong_tags']} | "
            f"noise={r['repeated_noise']} | epubcheck={r['epubcheck_errors']}"
        )
        for s in r["samples"]:
            print(f"    sample: {s}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
