# 🌟 Pathos: Nethack Codex Seed Finder & Analyzer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![.NET](https://img.shields.io/badge/.NET-10.0-blue.svg)](https://dotnet.microsoft.com/)
[![WebAssembly AOT](https://img.shields.io/badge/WebAssembly-AOT%20%2B%20SIMD-purple.svg)](https://noire-black-heart.github.io/Pathos-seed-finder/)
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Windows-brightgreen.svg)](https://noire-black-heart.github.io/Pathos-seed-finder/)

<p align="center">
  <a href="README.md">简体中文</a> | <b>English</b>
</p>

> 🌐 **Live Web App (Zero Installation — Runs Directly in Your Browser)**:  
> 👉 **https://noire-black-heart.github.io/Pathos-seed-finder/**  
> *(Powered by `.NET 10 WebAssembly AOT` native machine code, featuring built-in **Official Global PC** & **Official China Mainland PC** engine switching, all 4 official tilesets including lazy-loaded chunked `Absurd`, and multi-core Web Worker seed rolling!)*

A high-performance random seed analyzer, stepped early-exit filter, and dungeon map visualizer built specifically for the classic Roguelike masterpiece ***Pathos: Nethack Codex***.

Directly driven by the game's core simulation engine in memory with sub-second analysis, 100% genuine parity, and both a **zero-install WebAssembly edition** and a **native Windows desktop edition**!

---

## ✨ Key Features

### 1. 🌐 Online `.NET 10 WebAssembly AOT` WebApp & Modern WebGUI
- **Full AOT + SIMD Machine Code**: Compiles the game simulation engine directly into native WebAssembly instructions (~0.5s full 40-floor analysis), running 100% client-side with zero backend server required.
- **Built-in Dual Official Engine Switching**: Seamlessly switch between **🌐 Official Global PC (Latest)** and **🇨🇳 Official China Mainland PC** directly from the top-right settings menu.
- **All 4 Official Tilesets**: Instant startup with `Sonyvanda`, plus `Classic`, `Geoduck`, and chunked on-demand cached **`Absurd`** HD tiles.
- **Full Dungeon Map & BUC Sanctity Visualizer**:
  - Pan, zoom, hover-inspect, and toggle layers (secret doors, traps, boulders, stairs, fixtures) across Main Dungeon, Mines, Elf Kingdom, Sokoban, Medusa Lair, Lich Tower, Black Market, and Abyss.
  - Highlights **Blessed / Cursed (BUC)** fixtures directly on the map and supports one-click jump from any artifact row straight to its floor and coordinates.
- **Light / Dark Theme & Bilingual UI**: Seamless Dark / Daylight theme toggle (persisted) and instant English / Simplified Chinese language switching.

### 2. 🔍 Deep Seed Intelligence Analysis (Analyze)
- 🏰 **Minetown Ecological State**: Automatically diagnoses **Peaceful & Guarded** vs **Orcish Massacre** with guard, orc, and merchant censuses.
- 🧝 **Elf Kingdom Political Climate**: Diagnoses Elven court prosperity vs invasion and locates the throne & royal artifact.
- 🗡️ **Precise Artifact Locator**: Catalogs all generated artifacts (bilingual names), exact branch, floor, coordinates, and possession form (ground, container/chest, covered, or carried by monster).
- 🏪 **Shop & Facility Earliest Quick-Finder**: Indexes every shop, shrine, crafting station, and Black Market with shopkeeper coordinates, keyword filtering, Main Dungeon toggle, and **earliest-floor quick-finder**.
- 🧪 **Omniscience Identification Table**: Decodes unknown potion, scroll, wand, and ring appearances ahead of time.
- 📦 **Sokoban Grand Prize Scout & Markdown Export**: Peeks ahead at Sokoban rewards and exports complete Markdown reports.

### 3. ⚡ Stepped Early-Exit Seed Filtering (Filter / Roll)
- 🚀 **Stepped On-Demand Generation (`SteppedSeedEvaluator`)**: Faithfully mirrors `NetHackMaker` / `NethackMaker` floor-by-floor PRNG across both Global and China releases, short-circuiting seeds as soon as rules are decided (**3×–10× faster**).
- 🧩 **Flexible Must + Optional Rule Engine**: Combine artifact name/depth/branch/carried rules, minimum total artifacts, Minetown/Elf ecology, shop type & earliest floor, and Sokoban prizes.
- 🧵 **Persistent Pre-Warmed Worker Pools**: Isolated `AssemblyLoadContext` pool on desktop and persistent pre-warmed Web Worker pool in browser for zero cold-start rerolls.

---

## 🚀 Quick Start

### Method 1: Online Web App (Zero Install, Recommended)
Open directly in any modern browser:
> 👉 **https://noire-black-heart.github.io/Pathos-seed-finder/**

1. Boots ready-to-use with **Official Global PC (Latest)** and the `Sonyvanda` tileset.
2. Click the top-right **⚙️ version button** to switch between **Global PC** and **China Mainland PC**, or enable **Absurd / Classic / Geoduck** tilesets.

---

### Method 2: Local Windows Desktop Edition (Max Native Throughput)
Double-click **`run.bat`** in the project root:
1. Starts the local web console at `http://127.0.0.1:5218` and opens it automatically in your default browser.
2. Point the header settings to your local *Pathos* directory (e.g. `G:\games\Pathos` or your Steam folder) to unleash full native CoreCLR multi-core rolling.

---

### Method 3: Command Line & Terminal Modes (CLI)

#### 1. Interactive Terminal Console
```bash
cd PathosSeedFinder
dotnet run -- cli
```

#### 2. Analyze a Specific Seed
```bash
dotnet run -- analyze -s <seed_text_or_code>
```
*Examples:*
```bash
dotnet run -- analyze -s test1234
dotnet run -- analyze -s seed_77217
```

#### 3. Filter Seeds by Conditions
```bash
dotnet run -- filter [options]
```

| Option | Short | Description | Example |
| :--- | :--- | :--- | :--- |
| `--artifact <name>` | `-art` | Required artifact name (English or Chinese) | `--artifact Mirrorbright` |
| `--level <floor>` | `-l` | Floor depth where artifact must appear | `--level 1` or `--level 3` |
| `--site <branch>` | None | Name of the branch/site where artifact appears | `--site "Elf Kingdom"` |
| `--min-artifacts <count>` | `-m` | Minimum total artifacts in the run | `--min-artifacts 18` |
| `--minetown <state>` | `-mt` | Minetown state (`normal` / `orc`) | `--minetown orc` |
| `--max <limit>` | `-n` | Maximum seed search limit | `--max 500` |

*Examples:*
```bash
# Find seeds containing Mirrorbright on floor 1:
dotnet run -- filter --artifact Mirrorbright --level 1 --max 100

# Find seeds with an Orcish Massacre minetown:
dotnet run -- filter --minetown orc --max 100

# Find high-drop runs with at least 18 artifacts:
dotnet run -- filter --min-artifacts 18 --max 200
```

---

## 🛠️ Architecture & Automated GitHub Pages Deployment

- **Tech Stack**: `.NET 10.0 SDK` / `C# 14` / `Microsoft.NET.Sdk.WebAssembly (AOT + SIMD)` / `HTML5 Canvas`
- **Clean Repository (Zero Proprietary Game Files in Git)**:
  - This repository contains **no** decompiled game source code, official DLLs, or `.Atlas` / `.Codex` assets.
  - **Desktop Build**:
    ```bash
    dotnet build PathosSeedFinder/PathosSeedFinder.csproj -c Release -p:PathosDir="D:\Your\Pathos\GamePath"
    ```
    *(Note: The assembly name is preserved as `PathosSyntaxTest` to satisfy internal accessibility constraints defined by the game's core engine).*
  - **Local WebAssembly Multi-Version Build**:
    ```bash
    python scripts/build_wasm_site.py --version "global=D:\Your\Pathos\GamePath" --out dist/wwwroot
    ```
  - **Automated GitHub Pages CI**: [`.github/workflows/deploy-github-pages.yml`](.github/workflows/deploy-github-pages.yml) ephemerally fetches the official installers at build time, runs engine `smoke-test` verification, chunks large atlases, compiles `.NET 10 WebAssembly AOT`, and deploys automatically to GitHub Pages on every push to `main` (with optional Cloudflare Pages deployment via Secrets).

---

## 🤝 Acknowledgments

- **Game Original**: Sincere gratitude to the classic Roguelike masterpiece *Pathos: Nethack Codex* and its creator **Callan O'Neill** for the wonderful dungeon adventure experience.
- **Engineering Collaboration**: Conceived, architected, and verified by human developer, in deep collaboration with **Google Gemini (Google DeepMind)** for advanced code generation and engineering implementation.

---

## 📜 License & Legal Disclaimer

- This project is licensed under the [MIT License](LICENSE).
- **Disclaimer**: *Pathos: Nethack Codex* is the intellectual property of **Callan O'Neill**. This project is an independent third-party companion tool and does not distribute any copyrighted game binaries or proprietary assets in its source repository. Users must own a legitimate copy of the game.
