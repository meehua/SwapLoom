#!/usr/bin/env python3
"""Validate repository metadata and build the SwapLoom module zip.

Usage:
    python3 scripts/build.py [--tag v1.2.3]

Outputs (under dist/):
    swaploom-<tag>.zip          installable module package (deterministic)
    swaploom-<tag>.zip.sha256   SHA-256 checksum
    release-notes.md            CHANGELOG section for the release
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = "meehua/SwapLoom"
MODULE_ID = "swaploom"
DEFAULT_ZIP_TIME = (2026, 1, 1, 0, 0, 0)
UPDATE_JSON_URL = f"https://raw.githubusercontent.com/{REPO}/main/update.json"

RUNTIME_FILES = [
    "module.prop",
    "customize.sh",
    "service.sh",
    "action.sh",
    "uninstall.sh",
    "swaploom",
    "icon/icon.png",
    "webroot/index.html",
    "webroot/style.css",
    "webroot/app.js",
    "webroot/favicon.svg",
    "README.md",
]


def fail(message: str) -> "NoReturn":
    print(f"build failed: {message}", file=sys.stderr)
    raise SystemExit(1)


def parse_module_prop(path: Path) -> dict[str, str]:
    props: dict[str, str] = {}
    for lineno, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            fail(f"module.prop:{lineno}: expected key=value")
        key, value = line.split("=", 1)
        props[key.strip()] = value.strip()
    return props


def semver_code(tag: str) -> tuple[int, int, int, int]:
    match = re.fullmatch(r"v?(\d{1,5})\.(\d{1,2})\.(\d{1,2})", tag)
    if not match:
        fail(f"version/tag '{tag}' must look like vMAJOR.MINOR.PATCH (minor/patch < 100)")
    major, minor, patch = (int(part) for part in match.groups())
    return major, minor, patch, major * 10000 + minor * 100 + patch


def zip_timestamp() -> tuple[int, int, int, int, int, int]:
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if not epoch:
        return DEFAULT_ZIP_TIME
    try:
        dt = datetime.fromtimestamp(int(epoch), tz=timezone.utc)
    except (ValueError, OverflowError, OSError):
        fail(f"invalid SOURCE_DATE_EPOCH: {epoch}")
    return (max(dt.year, 1980), dt.month, dt.day, dt.hour, dt.minute, dt.second)


def extract_changelog(version: str) -> str:
    path = ROOT / "CHANGELOG.md"
    if not path.is_file():
        fail("CHANGELOG.md is missing")
    lines = path.read_text(encoding="utf-8").splitlines()
    heading = re.compile(r"^##\s+\[?" + re.escape(version) + r"\]?(?:\s|$)")
    out: list[str] = []
    inside = False
    for line in lines:
        if heading.match(line):
            inside = True
            continue
        if inside and re.match(r"^##\s+", line):
            break
        if inside:
            out.append(line)
    notes = "\n".join(out).strip()
    if not notes:
        fail(f"CHANGELOG.md has no section for {version}")
    return notes + "\n"


def build_zip(out_zip: Path, date_time: tuple[int, int, int, int, int, int]) -> None:
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    tmp_zip = out_zip.with_suffix(out_zip.suffix + ".tmp")
    with zipfile.ZipFile(tmp_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in RUNTIME_FILES:
            src = ROOT / rel
            data = src.read_bytes()
            info = zipfile.ZipInfo(rel, date_time=date_time)
            info.create_system = 3  # Unix permissions are honored by module managers
            exe = rel == "swaploom" or rel.endswith(".sh")
            mode = 0o100755 if exe else 0o100644
            info.external_attr = mode << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, data)
    tmp_zip.replace(out_zip)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the SwapLoom module package")
    parser.add_argument("--tag", help="Git tag to build (must match module.prop version)")
    args = parser.parse_args()

    for rel in RUNTIME_FILES:
        if not (ROOT / rel).is_file():
            fail(f"missing runtime file: {rel}")

    props = parse_module_prop(ROOT / "module.prop")
    if props.get("id") != MODULE_ID:
        fail(f"module.prop id must be {MODULE_ID}, got {props.get('id')!r}")
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9._-]+", props.get("id", "")):
        fail("module.prop id does not match the module id convention")
    version = props.get("version", "")
    version_code = props.get("versionCode", "")
    major, minor, patch, expected_code = semver_code(version)
    if not version.startswith("v"):
        fail("module.prop version must start with 'v'")
    if not version_code.isdigit():
        fail("module.prop versionCode must be an integer")
    if int(version_code) != expected_code:
        fail(
            f"versionCode {version_code} does not match version {version} "
            f"(expected {expected_code} = major*10000 + minor*100 + patch)"
        )
    if props.get("updateJson") != UPDATE_JSON_URL:
        fail(
            f"module.prop 'updateJson' must be {UPDATE_JSON_URL!r}, "
            f"got {props.get('updateJson')!r}"
        )

    tag = args.tag or version
    if tag != version:
        fail(f"tag {tag} does not match module.prop version {version}")
    semver_code(tag)

    update_file = ROOT / "update.json"
    if not update_file.is_file():
        fail("update.json is missing")
    try:
        update = json.loads(update_file.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"update.json is not valid JSON: {exc}")
    expected_update = {
        "version": version,
        "versionCode": int(version_code),
        "zipUrl": f"https://github.com/{REPO}/releases/download/{tag}/{MODULE_ID}-{tag}.zip",
        "changelog": f"https://github.com/{REPO}/releases/download/{tag}/release-notes.md",
    }
    for key in sorted(set(update) | set(expected_update)):
        if update.get(key) != expected_update.get(key):
            fail(f"update.json '{key}' must be {expected_update.get(key)!r}, got {update.get(key)!r}")

    notes = extract_changelog(version)

    dist = ROOT / "dist"
    out_zip = dist / f"{MODULE_ID}-{tag}.zip"
    date_time = zip_timestamp()
    build_zip(out_zip, date_time)

    digest = hashlib.sha256(out_zip.read_bytes()).hexdigest()
    sha_file = dist / f"{MODULE_ID}-{tag}.zip.sha256"
    sha_file.write_text(f"{digest}  {out_zip.name}\n", encoding="utf-8")
    (dist / "release-notes.md").write_text(notes, encoding="utf-8")

    print(f"version: {version} (versionCode {version_code})")
    print(f"tag:     {tag}")
    print(f"package: {out_zip.relative_to(ROOT)} ({out_zip.stat().st_size} bytes)")
    print(f"sha256:  {digest}")
    with zipfile.ZipFile(out_zip) as zf:
        for info in zf.infolist():
            mode = (info.external_attr >> 16) & 0o777
            print(f"  {oct(mode)}  {info.file_size:>7}  {info.filename}")


if __name__ == "__main__":
    main()
