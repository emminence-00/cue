#!/usr/bin/env python3
"""Regenerate lib/motion-catalog.ts from motiontemplates/all catalog.json.

Usage: python3 scripts/generate-motion-catalog.py
No third-party dependencies. Run from anywhere inside the project.
"""

import json
import re
import urllib.request
from pathlib import Path

SOURCE = "https://raw.githubusercontent.com/motiontemplates/all/refs/heads/main/catalog.json"
ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "lib" / "motion-catalog.ts"

# Catalog repository IDs that have a native Cue recipe in lib/templates.ts.
RECIPES = {
    "385712": "mg-385712",
    "336980": "mg-336980",
    "314486": "mg-314486",
    "358192": "mg-358192",
    "304634": "mg-304634",
    "553346": "mg-553346",
    "762139": "mg-762139",
    "257987": "mg-257987",
    "173723": "mg-173723",
    "880856": "mg-880856",
    "252912": "mg-252912",
    "638039": "mg-638039",
}


def localized(value):
    if isinstance(value, dict):
        return str(value.get("en") or value.get("zh") or "")
    return str(value or "")


def clean(value):
    return re.sub(r"\s+", " ", value).strip()


def main():
    with urllib.request.urlopen(SOURCE, timeout=30) as response:
        catalog = json.load(response)

    entries = []
    seen = set()
    for item in catalog["templates"]:
        repo_id = str(item.get("repositoryId") or "")
        base_id = f"mg-{repo_id}-{item.get('templateId')}-{item.get('orientation') or 'landscape'}"
        entry_id = base_id
        suffix = 2
        while entry_id in seen:
            entry_id = f"{base_id}-{suffix}"
            suffix += 1
        seen.add(entry_id)

        download = item.get("download") or {}
        urls = download.get("urls") or {}
        entries.append(
            {
                "id": entry_id,
                "title": clean(localized(item.get("title"))),
                "summary": clean(localized(item.get("summary"))),
                "group": str(item.get("group") or "other"),
                "orientation": str(item.get("orientation") or "landscape"),
                "ratio": str(item.get("ratio") or ""),
                "width": int(item.get("width") or 0),
                "height": int(item.get("height") or 0),
                "fps": float(item.get("fps") or 0),
                "version": str(item.get("version") or ""),
                "website": str(item.get("website") or ""),
                "repository": str(item.get("repository") or ""),
                "poster": str(item.get("poster") or ""),
                "demo": str(item.get("demo") or ""),
                "availability": str(download.get("availability") or "unknown"),
                "downloadUrl": urls.get("en") or urls.get("zh") or None,
                "recipeId": RECIPES.get(repo_id),
            }
        )

    fields = [
        "id", "title", "summary", "group", "orientation", "ratio", "width",
        "height", "fps", "version", "website", "repository", "poster", "demo",
        "availability", "downloadUrl", "recipeId",
    ]
    types = {
        "width": "number", "height": "number", "fps": "number",
        "downloadUrl": "string | null", "recipeId": "string | null",
    }
    js = lambda value: json.dumps(value, ensure_ascii=False)

    lines = [
        "// Generated from github.com/motiontemplates/all (catalog.json).",
        "// Static metadata only: Cue does not open or render .motion packages.",
        "// Regenerate with scripts/generate-motion-catalog.py when the upstream catalog changes.",
        "",
        "export interface MotionTemplateEntry {",
    ]
    lines += [f"  {field}: {types.get(field, 'string')};" for field in fields]
    lines += [
        "}",
        "",
        "export const MOTION_GROUPS = ["
        + ", ".join(js(g) for g in sorted({entry["group"] for entry in entries}))
        + "] as const;",
        "",
        "export const MOTION_CATALOG: MotionTemplateEntry[] = [",
    ]
    for entry in entries:
        lines.append("  { " + ", ".join(f"{k}: {js(entry[k])}" for k in fields) + " },")
    lines += ["];", ""]
    OUTPUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {len(entries)} entries to {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
