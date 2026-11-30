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
    print(f"Downloading official Pathos installer from: {url}", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "PathosSeedFinder-CI/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(dest, "wb") as out:
        shutil.copyfileobj(resp, out)
    size_mb = os.path.getsize(dest) / (1024 * 1024)
    print(f"Downloaded {size_mb:.1f} MB to {dest}", flush=True)


def find_innounp():
    candidates = [
        shutil.which("innounp"),
        os.path.expanduser(r"~\scoop\shims\innounp.exe"),
        os.path.expanduser(r"~\scoop\apps\innounp\current\innounp.exe"),
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return None


def extract_installer(exe_path, extract_dir):
    # 1. Prefer modern innounp (v2.64+ supports Inno Setup 6.4+)
    innounp = find_innounp()
    if innounp:
        print(f"Extracting with innounp: {innounp}", flush=True)
        res = subprocess.run([innounp, "-x", "-y", "-q", f"-d{extract_dir}", exe_path])
        if res.returncode == 0 and any(os.scandir(extract_dir)):
            return
        print(f"innounp exited with code {res.returncode}; trying fallback...", flush=True)

    # 2. Windows native fallback: Inno Setup's own silent installer (future-proof for any IS version)
    if os.name == "nt":
        print("Extracting via native Inno Setup /VERYSILENT install...", flush=True)
        subprocess.run(
            [
                exe_path,
                "/SP-",
                "/VERYSILENT",
                "/SUPPRESSMSGBOXES",
                "/NORESTART",
                "/NOICONS",
                "/CLOSEAPPLICATIONS",
                f"/DIR={extract_dir}",
            ],
            check=True,
        )
        # Ensure PathosGame.exe didn't auto-launch as a post-install step
        subprocess.run(
            ["taskkill", "/F", "/IM", "PathosGame.exe"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        return

    # 3. Linux/macOS fallback: innoextract (requires modern build supporting Inno Setup 6.4+)
    innoextract = shutil.which("innoextract")
    if innoextract:
        print(f"Extracting with innoextract: {innoextract}", flush=True)
        subprocess.run([innoextract, "--silent", "--extract", "--output-dir", extract_dir, exe_path], check=True)
        return

    raise RuntimeError("No supported Inno Setup extractor found (innounp / Windows / innoextract).")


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

    with tempfile.TemporaryDirectory(prefix="pathos-ci-", ignore_cleanup_errors=True) as tmp:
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
            print(f"Copied DLL: {dll}", flush=True)

        for asset in REQUIRED_ASSETS:
            src = files.get(asset.lower())
            if not src:
                raise FileNotFoundError(f"Required asset not found in extracted installer: {asset}")
            shutil.copy2(src, os.path.join(assets_out, asset))
            print(f"Copied asset: {asset}", flush=True)

        for asset in OPTIONAL_ASSETS:
            src = files.get(asset.lower())
            if src:
                shutil.copy2(src, os.path.join(assets_out, asset))
                print(f"Copied optional asset: {asset}", flush=True)

    print(f"Successfully prepared CI Pathos runtime at: {out_dir}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
