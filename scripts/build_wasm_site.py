#!/usr/bin/env python3
"""
Builds a complete multi-version PathosSeedFinder WebAssembly static site:
  - Copies shared frontend (PathosSeedFinder/wwwroot + web-overlay)
  - Copies shared tile atlases and automatically splits large atlases (e.g. absurd.Atlas > 20 MB)
    into <= 16 MB parts so BOTH GitHub Pages (100 MB limit) and Cloudflare Pages (25 MB limit) work
  - Publishes each configured Pathos engine version into its own isolated `versions/<id>/` folder
    (each with its own `_framework/`, `seed-worker.js`, `assets/Pathos.Codex`, and dictionary)
  - Writes `assets/atlas-manifest.json` and `assets/versions-manifest.json`
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone

CHUNK_THRESHOLD_BYTES = 20 * 1024 * 1024  # Split files > 20 MB (Cloudflare Pages 25 MB limit)
CHUNK_SIZE_BYTES = 16 * 1024 * 1024       # 16 MB per part

DEFAULT_LABELS = {
    "global": {
        "labelZh": "官方国际 PC 版 (最新)",
        "labelEn": "Official Global PC (Latest)",
        "shortZh": "国际版",
        "shortEn": "Global",
    },
    "china": {
        "labelZh": "官方中国大陆 PC 版",
        "labelEn": "Official China Mainland PC",
        "shortZh": "大陆版",
        "shortEn": "China",
    },
}


def copy_tree(src, dst):
    if not os.path.isdir(src):
        return
    for root, _, files in os.walk(src):
        rel = os.path.relpath(root, src)
        target_dir = os.path.join(dst, rel) if rel != "." else dst
        os.makedirs(target_dir, exist_ok=True)
        for f in files:
            shutil.copy2(os.path.join(root, f), os.path.join(target_dir, f))


def patch_index_html(html_path):
    with open(html_path, "r", encoding="utf-8") as f:
        html = f.read()

    html = html.replace('href="/css/', 'href="./css/')
    html = html.replace('src="/js/', 'src="./js/')

    shim_tag = '<script src="./js/wasm-shim.js"></script>'
    bridge_tag = '<script type="module" src="./js/wasm-bridge.js"></script>'

    if "wasm-shim.js" not in html:
        target = '<script src="./js/i18n.js"></script>'
        if target in html:
            html = html.replace(
                target,
                f"  {shim_tag}\n  {bridge_tag}\n  {target}",
                1,
            )
        else:
            html = html.replace("</body>", f"  {shim_tag}\n  {bridge_tag}\n</body>", 1)

    with open(html_path, "w", encoding="utf-8") as f:
        f.write(html)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()[:12]


def prepare_shared_atlases(primary_pathos_dir, out_assets_dir, include_absurd=True):
    assets_src = os.path.join(primary_pathos_dir, "Assets")
    if not os.path.isdir(assets_src):
        assets_src = primary_pathos_dir

    os.makedirs(out_assets_dir, exist_ok=True)

    idx_src = os.path.join(assets_src, "Atlas.Index")
    if not os.path.isfile(idx_src):
        raise FileNotFoundError(f"Missing Atlas.Index in {assets_src}")
    shutil.copy2(idx_src, os.path.join(out_assets_dir, "Atlas.Index"))

    manifest = {
        "indexFile": "Atlas.Index",
        "tilesets": {},
    }

    tilesets = ["sonyvanda", "classic", "geoduck"]
    if include_absurd:
        tilesets.append("absurd")

    for name in tilesets:
        src = os.path.join(assets_src, f"{name}.Atlas")
        if not os.path.isfile(src):
            continue

        size = os.path.getsize(src)
        if size > CHUNK_THRESHOLD_BYTES:
            parts = []
            part_idx = 0
            with open(src, "rb") as f:
                while True:
                    buf = f.read(CHUNK_SIZE_BYTES)
                    if not buf:
                        break
                    part_name = f"{name}.Atlas.part{part_idx}"
                    with open(os.path.join(out_assets_dir, part_name), "wb") as pf:
                        pf.write(buf)
                    parts.append(part_name)
                    part_idx += 1
            manifest["tilesets"][name] = {
                "size": size,
                "parts": parts,
            }
            print(f"Chunked {name}.Atlas ({size / (1024 * 1024):.2f} MB) into {len(parts)} parts", flush=True)
        else:
            dest_name = f"{name}.Atlas"
            shutil.copy2(src, os.path.join(out_assets_dir, dest_name))
            manifest["tilesets"][name] = {
                "size": size,
                "file": dest_name,
            }
            print(f"Copied {dest_name} ({size / (1024 * 1024):.2f} MB)", flush=True)

    with open(os.path.join(out_assets_dir, "atlas-manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(manifest, mf, indent=2, ensure_ascii=False)

    return manifest


def read_version_date(pathos_dir):
    meta_path = os.path.join(pathos_dir, "version-meta.json")
    if os.path.isfile(meta_path):
        try:
            data = json.load(open(meta_path, encoding="utf-8"))
            if data.get("buildDate"):
                return data["buildDate"]
        except Exception:
            pass
    engine_dll = os.path.join(pathos_dir, "PathosEngine.dll")
    if os.path.isfile(engine_dll):
        return datetime.fromtimestamp(os.path.getmtime(engine_dll), tz=timezone.utc).strftime("%Y-%m-%d")
    return ""


def publish_single_version(dotnet_cmd, repo_root, version_id, pathos_dir, version_out_dir, worker_template):
    wasm_dir = os.path.join(repo_root, "PathosSeedFinder.WebWasm")
    wasm_proj = os.path.join(wasm_dir, "PathosSeedFinder.WebWasm.csproj")
    wasm_wwwroot = os.path.join(wasm_dir, "wwwroot")
    tmp_publish = os.path.join(repo_root, ".ci-publish-tmp", version_id)

    # CRITICAL: Wipe bin/ and obj/ before publishing each version!
    # Otherwise MSBuild incremental build sees older DLL timestamps (e.g. China 2026-08-06)
    # as "up to date" against cached global (2026-11-21) Webcil .wasm outputs and reuses stale DLLs!
    for stale_dir in (
        os.path.join(wasm_dir, "bin"),
        os.path.join(wasm_dir, "obj"),
        wasm_wwwroot,
        tmp_publish,
    ):
        if os.path.exists(stale_dir):
            shutil.rmtree(stale_dir)
    os.makedirs(wasm_wwwroot, exist_ok=True)

    cmd = [
        dotnet_cmd,
        "publish",
        wasm_proj,
        "-c",
        "Release",
        "--no-incremental",
        "-o",
        tmp_publish,
        f"-p:PathosDir={os.path.abspath(pathos_dir)}",
    ]
    print(f"[{version_id}] Running: {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, cwd=repo_root, check=True)

    src_framework = os.path.join(tmp_publish, "wwwroot", "_framework")
    if not os.path.isdir(src_framework):
        raise RuntimeError(f"Expected _framework output not found at {src_framework}")

    os.makedirs(version_out_dir, exist_ok=True)
    dst_framework = os.path.join(version_out_dir, "_framework")
    if os.path.exists(dst_framework):
        shutil.rmtree(dst_framework)
    shutil.copytree(src_framework, dst_framework)

    # Place version-scoped worker entry right next to ./_framework/dotnet.js
    worker_code = open(worker_template, "r", encoding="utf-8").read()
    worker_code = worker_code.replace("from '../_framework/dotnet.js'", "from './_framework/dotnet.js'")
    with open(os.path.join(version_out_dir, "seed-worker.js"), "w", encoding="utf-8") as wf:
        wf.write(worker_code)

    # Copy version-specific Pathos.Codex & zh-Simplified.Dictionary
    assets_src = os.path.join(pathos_dir, "Assets")
    if not os.path.isdir(assets_src):
        assets_src = pathos_dir
    version_assets = os.path.join(version_out_dir, "assets")
    os.makedirs(version_assets, exist_ok=True)

    codex_src = os.path.join(assets_src, "Pathos.Codex")
    if not os.path.isfile(codex_src):
        raise FileNotFoundError(f"[{version_id}] Missing Pathos.Codex in {assets_src}")
    shutil.copy2(codex_src, os.path.join(version_assets, "Pathos.Codex"))

    dict_src = os.path.join(assets_src, "zh-Simplified.Dictionary")
    if os.path.isfile(dict_src):
        shutil.copy2(dict_src, os.path.join(version_assets, "zh-Simplified.Dictionary"))

    engine_hash = sha256_file(os.path.join(pathos_dir, "PathosEngine.dll"))
    wasm_engine_hash = sha256_file(os.path.join(dst_framework, "PathosEngine.wasm"))
    codex_hash = sha256_file(codex_src)
    build_date = read_version_date(pathos_dir)

    shutil.rmtree(tmp_publish, ignore_errors=True)
    return {
        "buildDate": build_date,
        "engineHash": engine_hash,
        "wasmEngineHash": wasm_engine_hash,
        "codexHash": codex_hash,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--version",
        action="append",
        required=True,
        help="Version spec in format id=pathos_dir (e.g. global=G:\\games\\Pathos). Repeatable; first is default.",
    )
    parser.add_argument("--out", default="dist/wwwroot", help="Final static site output directory")
    parser.add_argument("--dotnet", default="dotnet", help="Path to dotnet 10 executable")
    parser.add_argument("--no-absurd", action="store_true", help="Exclude absurd.Atlas")
    args = parser.parse_args()

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    out_dir = os.path.abspath(args.out)
    desktop_wwwroot = os.path.join(repo_root, "PathosSeedFinder", "wwwroot")
    overlay_dir = os.path.join(repo_root, "PathosSeedFinder.WebWasm", "web-overlay")
    worker_template = os.path.join(overlay_dir, "js", "seed-worker.js")

    parsed_versions = []
    for spec in args.version:
        if "=" not in spec:
            raise ValueError(f"Invalid --version '{spec}'; expected id=path")
        vid, vdir = spec.split("=", 1)
        vid = vid.strip().lower()
        vdir = os.path.abspath(vdir.strip())
        if not os.path.isdir(vdir):
            print(f"[WARN] Skipping missing version directory for '{vid}': {vdir}", flush=True)
            continue
        parsed_versions.append((vid, vdir))

    if not parsed_versions:
        raise RuntimeError("No valid Pathos version directories were provided.")

    if os.path.exists(out_dir):
        shutil.rmtree(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    # 1. Copy shared frontend + web overlay
    copy_tree(desktop_wwwroot, out_dir)
    copy_tree(overlay_dir, out_dir)
    patch_index_html(os.path.join(out_dir, "index.html"))
    open(os.path.join(out_dir, ".nojekyll"), "w", encoding="utf-8").close()

    # 2. Copy/chunk shared tile atlases from the primary (first) version
    primary_id, primary_dir = parsed_versions[0]
    prepare_shared_atlases(primary_dir, os.path.join(out_dir, "assets"), include_absurd=not args.no_absurd)

    # 3. Publish each version into versions/<id>/
    versions_manifest_entries = []
    for vid, vdir in parsed_versions:
        v_out = os.path.join(out_dir, "versions", vid)
        info = publish_single_version(args.dotnet, repo_root, vid, vdir, v_out, worker_template)
        labels = DEFAULT_LABELS.get(
            vid,
            {
                "labelZh": f"Pathos ({vid})",
                "labelEn": f"Pathos ({vid})",
                "shortZh": vid,
                "shortEn": vid,
            },
        )
        versions_manifest_entries.append(
            {
                "id": vid,
                "labelZh": labels["labelZh"],
                "labelEn": labels["labelEn"],
                "shortZh": labels["shortZh"],
                "shortEn": labels["shortEn"],
                "buildDate": info["buildDate"],
                "engineHash": info["engineHash"],
                "wasmEngineHash": info["wasmEngineHash"],
                "codexHash": info["codexHash"],
                "basePath": f"versions/{vid}/",
            }
        )

    versions_manifest = {
        "defaultVersion": versions_manifest_entries[0]["id"],
        "versions": versions_manifest_entries,
    }

    # Sanity guard: if two versions had different source PathosEngine.dll hashes,
    # their published PathosEngine.wasm outputs MUST also differ (guards against stale MSBuild cache).
    seen_by_wasm = {}
    for entry in versions_manifest_entries:
        wh = entry.get("wasmEngineHash")
        eh = entry.get("engineHash")
        if wh and wh in seen_by_wasm and seen_by_wasm[wh][1] != eh:
            raise RuntimeError(
                f"Stale WASM build detected! Version '{entry['id']}' (DLL {eh}) produced identical "
                f"PathosEngine.wasm ({wh}) as '{seen_by_wasm[wh][0]}' (DLL {seen_by_wasm[wh][1]})."
            )
        if wh:
            seen_by_wasm[wh] = (entry["id"], eh)

    with open(os.path.join(out_dir, "assets", "versions-manifest.json"), "w", encoding="utf-8") as vf:
        json.dump(versions_manifest, vf, indent=2, ensure_ascii=False)

    # Cleanup temp publish directory
    shutil.rmtree(os.path.join(repo_root, ".ci-publish-tmp"), ignore_errors=True)
    shutil.rmtree(os.path.join(repo_root, "PathosSeedFinder.WebWasm", "wwwroot"), ignore_errors=True)

    total_mb = sum(
        os.path.getsize(os.path.join(r, f))
        for r, _, fs in os.walk(out_dir)
        for f in fs
    ) / (1024 * 1024)
    print(f"Built multi-version WebWasm site at {out_dir} ({len(versions_manifest_entries)} version(s), {total_mb:.1f} MB total)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
