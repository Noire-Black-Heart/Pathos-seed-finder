#!/usr/bin/env python3
"""
Downloads the official Pathos Windows installer (PathosSetup.exe) at CI build time
and extracts only the engine DLLs and data assets needed to publish PathosSeedFinder.WebWasm.
Nothing extracted here is committed to Git.
"""
import argparse
import html
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

OFFICIAL_SITE = "https://pathos-game.onrender.com/"
REQUIRED_DLLS = [
    "Inv.Library.dll",
    "PathosLibrary.dll",
    "PathosEngine.dll",
    "PathosOfficial.dll",
]
REQUIRED_ASSETS = [
    "Pathos.Codex",
    "Atlas.Index",
    "sonyvanda.Atlas",
]
OPTIONAL_ASSETS = [
    "zh-Simplified.Dictionary",
    "classic.Atlas",
    "geoduck.Atlas",
]


def find_installer_url():
    req = urllib.request.Request(OFFICIAL_SITE, headers={"User-Agent": "PathosSeedFinder-CI/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        page = resp.read().decode("utf-8", errors="replace")

    match = re.search(r'href=["\'](https://[^"\']*PathosSetup\.exe[^"\']*)["\']', page, re.IGNORECASE)
    if not match:
        raise RuntimeError(f"Could not locate PathosSetup.exe download link on {OFFICIAL_SITE}")
    return html.unescape(match.group(1))


def download_file(url, dest):
    print(f"Downloading official Pathos installer from: {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "PathosSeedFinder-CI/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(dest, "wb") as out:
        shutil.copyfileobj(resp, out)
    size_mb = os.path.getsize(dest) / (1024 * 1024)
    print(f"Downloaded {size_mb:.1f} MB to {dest}")


def extract_installer(exe_path, extract_dir):
    innoextract = shutil.which("innoextract")
    innounp = shutil.which("innounp")

    if innoextract:
        print(f"Extracting with innoextract: {innoextract}")
        subprocess.run([innoextract, "--silent", "--extract", "--output-dir", extract_dir, exe_path], check=True)
    elif innounp:
        print(f"Extracting with innounp: {innounp}")
        subprocess.run([innounp, "-x", "-y", f"-d{extract_dir}", exe_path], check=True)
    else:
        raise RuntimeError("Neither 'innoextract' nor 'innounp' was found in PATH.")


def index_extracted_files(extract_dir):
    found = {}
    for root, _, files in os.walk(extract_dir):
        for f in files:
            key = f.lower()
            if key not in found:
                found[key] = os.path.join(root, f)
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="Destination directory for extracted Pathos DLLs and Assets/")
    args = parser.parse_args()

    out_dir = os.path.abspath(args.out)
    assets_out = os.path.join(out_dir, "Assets")
    os.makedirs(assets_out, exist_ok=True)

    url = find_installer_url()

    with tempfile.TemporaryDirectory(prefix="pathos-ci-") as tmp:
        exe_path = os.path.join(tmp, "PathosSetup.exe")
        extract_dir = os.path.join(tmp, "extracted")
        os.makedirs(extract_dir, exist_ok=True)

        download_file(url, exe_path)
        extract_installer(exe_path, extract_dir)
        files = index_extracted_files(extract_dir)

        for dll in REQUIRED_DLLS:
            src = files.get(dll.lower())
            if not src:
                raise FileNotFoundError(f"Required DLL not found in extracted installer: {dll}")
            shutil.copy2(src, os.path.join(out_dir, dll))
            print(f"Copied DLL: {dll}")

        for asset in REQUIRED_ASSETS:
            src = files.get(asset.lower())
            if not src:
                raise FileNotFoundError(f"Required asset not found in extracted installer: {asset}")
            shutil.copy2(src, os.path.join(assets_out, asset))
            print(f"Copied asset: {asset}")

        for asset in OPTIONAL_ASSETS:
            src = files.get(asset.lower())
            if src:
                shutil.copy2(src, os.path.join(assets_out, asset))
                print(f"Copied optional asset: {asset}")

    print(f"Successfully prepared CI Pathos runtime at: {out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
