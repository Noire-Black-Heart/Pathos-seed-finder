#!/usr/bin/env python3
"""
Downloads an official Pathos Windows installer (PathosSetup.exe) at CI build time
and extracts only the engine DLLs and data assets needed to publish PathosSeedFinder.WebWasm.
Supports both the Global PC channel (Dropbox) and China Mainland PC channel (Tencent COS).
Nothing extracted here is committed to Git.
"""
import argparse
import email.utils
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import time
from datetime import datetime, timezone

OFFICIAL_SITE = "https://pathos-game.onrender.com/"
FALLBACK_CHINA_URL = "https://2-1256858229.file.myqcloud.com/PathosSetup.exe"

REQUIRED_DLLS = [
    "Inv.Library.dll",
    "PathosLibrary.dll",
    "PathosEngine.dll",
    "PathosOfficial.dll",
]
OPTIONAL_DLLS = [
    "Newtonsoft.Json.dll",
    "Microsoft.Bcl.Numerics.dll",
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
    "absurd.Atlas",
]


def find_installer_urls():
    req = urllib.request.Request(OFFICIAL_SITE, headers={"User-Agent": "PathosSeedFinder-CI/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        page = resp.read().decode("utf-8", errors="replace")

    links = [
        html.unescape(m.group(1))
        for m in re.finditer(r'href=["\'](https://[^"\']*PathosSetup\.exe[^"\']*)["\']', page, re.IGNORECASE)
    ]

    global_url = None
    china_url = None
    for url in links:
        lower = url.lower()
        if "myqcloud.com" in lower or "china" in lower:
            if not china_url:
                china_url = url
        else:
            if not global_url:
                global_url = url

    if not china_url:
        china_url = FALLBACK_CHINA_URL

    return global_url, china_url


def parse_last_modified(raw_value):
    if not raw_value:
        return ""
    try:
        dt = email.utils.parsedate_to_datetime(raw_value.strip())
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        return raw_value.strip()


def download_file(url, dest, retries=5):
    print(f"Downloading official Pathos installer from: {url}", flush=True)
    curl_bin = shutil.which("curl.exe") or shutil.which("curl")
    last_err = None

    for attempt in range(1, retries + 1):
        try:
            if curl_bin:
                hdr_path = dest + ".headers"
                cmd = [
                    curl_bin,
                    "-fSL",
                    "--connect-timeout", "30",
                    "--max-time", "300",
                    "--retry", "2",
                    "--retry-delay", "5",
                    "-A", "PathosSeedFinder-CI/1.0",
                    "-D", hdr_path,
                    "-o", dest,
                ]
                # On Windows SChannel, ignore offline CRL/OCSP revocation server errors (e.g. Tencent COS)
                if os.name == "nt":
                    cmd.append("--ssl-revoke-best-effort")
                # On even attempts, force IPv4 to bypass broken cross-region IPv6 routes
                if attempt % 2 == 0:
                    cmd.append("-4")
                # Resume partial download if previous attempt dropped mid-transfer
                if os.path.exists(dest) and os.path.getsize(dest) > 0:
                    cmd.extend(["-C", "-"])
                cmd.append(url)

                print(f"Attempt {attempt}/{retries} via curl ({'IPv4' if attempt % 2 == 0 else 'auto'})...", flush=True)
                subprocess.run(cmd, check=True)

                last_modified = ""
                if os.path.isfile(hdr_path):
                    hdr_text = open(hdr_path, "r", encoding="utf-8", errors="replace").read()
                    matches = re.findall(r"^last-modified:\s*(.+)$", hdr_text, re.IGNORECASE | re.MULTILINE)
                    if matches:
                        last_modified = parse_last_modified(matches[-1])
                    try:
                        os.remove(hdr_path)
                    except OSError:
                        pass

                size_mb = os.path.getsize(dest) / (1024 * 1024)
                print(f"Downloaded {size_mb:.1f} MB to {dest} (Last-Modified: {last_modified or 'unknown'})", flush=True)
                return last_modified

            # Fallback to urllib if curl is not available
            req = urllib.request.Request(url, headers={"User-Agent": "PathosSeedFinder-CI/1.0"})
            last_modified = ""
            with urllib.request.urlopen(req, timeout=180) as resp, open(dest, "wb") as out:
                last_modified = parse_last_modified(resp.headers.get("Last-Modified"))
                shutil.copyfileobj(resp, out)
            size_mb = os.path.getsize(dest) / (1024 * 1024)
            print(f"Downloaded {size_mb:.1f} MB to {dest} (Last-Modified: {last_modified or 'unknown'})", flush=True)
            return last_modified
        except Exception as ex:
            last_err = ex
            print(f"Download attempt {attempt}/{retries} failed: {ex}", flush=True)
            if attempt < retries:
                wait_sec = attempt * 6
                print(f"Retrying in {wait_sec}s...", flush=True)
                time.sleep(wait_sec)

    raise RuntimeError(f"Failed to download {url} after {retries} attempts: {last_err}")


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
        subprocess.run(
            ["taskkill", "/F", "/IM", "PathosGame.exe"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        return

    # 3. Linux/macOS fallback: innoextract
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


def detect_build_date(file_path, fallback_date=""):
    if fallback_date:
        return fallback_date
    try:
        ts = os.path.getmtime(file_path)
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        return ""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="Destination directory for extracted Pathos DLLs and Assets/")
    parser.add_argument("--channel", choices=["global", "china"], default="global", help="Official download channel")
    args = parser.parse_args()

    out_dir = os.path.abspath(args.out)
    assets_out = os.path.join(out_dir, "Assets")
    os.makedirs(assets_out, exist_ok=True)

    global_url, china_url = find_installer_urls()
    url = global_url if args.channel == "global" else china_url
    if not url:
        raise RuntimeError(f"Could not locate PathosSetup.exe download link for channel '{args.channel}' on {OFFICIAL_SITE}")

    with tempfile.TemporaryDirectory(prefix=f"pathos-ci-{args.channel}-", ignore_cleanup_errors=True) as tmp:
        exe_path = os.path.join(tmp, "PathosSetup.exe")
        extract_dir = os.path.join(tmp, "extracted")
        os.makedirs(extract_dir, exist_ok=True)

        header_date = download_file(url, exe_path)
        extract_installer(exe_path, extract_dir)
        files = index_extracted_files(extract_dir)

        for dll in REQUIRED_DLLS:
            src = files.get(dll.lower())
            if not src:
                raise FileNotFoundError(f"Required DLL not found in extracted installer: {dll}")
            shutil.copy2(src, os.path.join(out_dir, dll))
            print(f"[{args.channel}] Copied DLL: {dll}", flush=True)

        for dll in OPTIONAL_DLLS:
            src = files.get(dll.lower())
            if src:
                shutil.copy2(src, os.path.join(out_dir, dll))
                print(f"[{args.channel}] Copied optional DLL: {dll}", flush=True)

        for asset in REQUIRED_ASSETS:
            src = files.get(asset.lower())
            if not src:
                raise FileNotFoundError(f"Required asset not found in extracted installer: {asset}")
            shutil.copy2(src, os.path.join(assets_out, asset))
            print(f"[{args.channel}] Copied asset: {asset}", flush=True)

        for asset in OPTIONAL_ASSETS:
            src = files.get(asset.lower())
            if src:
                shutil.copy2(src, os.path.join(assets_out, asset))
                size_mb = os.path.getsize(src) / (1024 * 1024)
                print(f"[{args.channel}] Copied optional asset: {asset} ({size_mb:.2f} MB)", flush=True)

        engine_src = files.get("pathosengine.dll")
        codex_src = files.get("pathos.codex")
        build_date = detect_build_date(engine_src or codex_src, fallback_date=header_date)

        # If native Inno Setup /VERYSILENT was used, cleanly uninstall so a subsequent channel
        # extraction on the same CI runner always honors its own /DIR= path.
        if os.name == "nt":
            unins = files.get("unins000.exe")
            if unins and os.path.isfile(unins):
                subprocess.run(
                    [unins, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )

        meta = {
            "channel": args.channel,
            "buildDate": build_date,
            "sourceUrl": url,
        }
        with open(os.path.join(out_dir, "version-meta.json"), "w", encoding="utf-8") as mf:
            json.dump(meta, mf, indent=2, ensure_ascii=False)

    print(f"[{args.channel}] Successfully prepared CI Pathos runtime at: {out_dir} (date={build_date})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
