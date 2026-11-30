#!/usr/bin/env python3
"""
Syncs desktop frontend assets (PathosSeedFinder/wwwroot) + web-overlay JS bridge +
Pathos game data assets (Pathos.Codex, Atlas.Index, *.Atlas, zh-Simplified.Dictionary)
into PathosSeedFinder.WebWasm/wwwroot before `dotnet publish`.
"""
import argparse
import os
import re
import shutil
import sys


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

    # Convert root-absolute asset links to relative paths so both root (/) and
    # GitHub Pages subpaths (/<repo>/) work seamlessly without post-hoc patching.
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pathos-dir", default=r"G:\games\Pathos", help="Path to Pathos directory containing Assets/")
    parser.add_argument("--include-absurd", action="store_true", help="Include absurd.Atlas (>30MB)")
    args = parser.parse_args()

    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    desktop_wwwroot = os.path.join(repo_root, "PathosSeedFinder", "wwwroot")
    wasm_dir = os.path.join(repo_root, "PathosSeedFinder.WebWasm")
    overlay_dir = os.path.join(wasm_dir, "web-overlay")
    wasm_wwwroot = os.path.join(wasm_dir, "wwwroot")

    if os.path.exists(wasm_wwwroot):
        shutil.rmtree(wasm_wwwroot)
    os.makedirs(wasm_wwwroot, exist_ok=True)

    # 1. Copy desktop frontend
    copy_tree(desktop_wwwroot, wasm_wwwroot)

    # 2. Copy WebAssembly JS overlay
    copy_tree(overlay_dir, wasm_wwwroot)

    # 3. Patch index.html to load wasm-shim + wasm-bridge and use relative paths
    patch_index_html(os.path.join(wasm_wwwroot, "index.html"))

    # 4. Copy Pathos data assets from PathosDir/Assets
    assets_src = os.path.join(args.pathos_dir, "Assets")
    if not os.path.isdir(assets_src):
        assets_src = args.pathos_dir
    assets_dst = os.path.join(wasm_wwwroot, "assets")
    os.makedirs(assets_dst, exist_ok=True)

    required_files = [
        "Pathos.Codex",
        "Atlas.Index",
        "sonyvanda.Atlas",
    ]
    optional_files = [
        "zh-Simplified.Dictionary",
        "classic.Atlas",
        "geoduck.Atlas",
    ]
    if args.include_absurd:
        optional_files.append("absurd.Atlas")

    for name in required_files:
        src = os.path.join(assets_src, name)
        if not os.path.isfile(src):
            raise FileNotFoundError(f"Required Pathos asset not found: {src}")
        shutil.copy2(src, os.path.join(assets_dst, name))

    for name in optional_files:
        src = os.path.join(assets_src, name)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(assets_dst, name))

    # 5. Add .nojekyll so GitHub Pages serves _framework/ without Jekyll filtering
    open(os.path.join(wasm_wwwroot, ".nojekyll"), "w", encoding="utf-8").close()

    print(f"Prepared WebWasm wwwroot at: {wasm_wwwroot}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
