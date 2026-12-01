# 🌟 Pathos: Nethack Codex 随机种子分析与筛选器 (Seed Finder & Analyzer)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![.NET](https://img.shields.io/badge/.NET-10.0-blue.svg)](https://dotnet.microsoft.com/)
[![WebAssembly AOT](https://img.shields.io/badge/WebAssembly-AOT%20%2B%20SIMD-purple.svg)](https://noire-black-heart.github.io/Pathos-seed-finder/)
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Windows-brightgreen.svg)](https://noire-black-heart.github.io/Pathos-seed-finder/)

<p align="center">
  <b>简体中文</b> | <a href="README_en.md">English</a>
</p>

> 🌐 **在线网页版（无需安装，打开浏览器即可使用）**：  
> 👉 **https://noire-black-heart.github.io/Pathos-seed-finder/**  
> *(基于 `.NET 10 WebAssembly AOT` 机器码编译，内置**官方国际 PC 版**与**官方中国大陆 PC 版**双引擎切换，支持 `Sonyvanda` / `Classic` / `Geoduck` / `Absurd` 全 4 套官方贴图包与多核浏览器本地算种！)*

专为 Roguelike 经典神作《**Pathos: Nethack Codex**》打造的高性能随机种子（Seed）透视、筛选与地牢地图可视化工具。

直接驱动游戏原生核心引擎在内存中推演地牢生成，兼具毫秒级分析速度、100% 真机一致的精确还原度，同时提供**零安装在线 WebAssembly 版**与**极限算力本地桌面版**！

---

## ✨ 核心特性

### 1. 🌐 在线 WebAssembly AOT 网页版 & 现代化 WebGUI
- **全量 AOT 机器码加速**：云端自动将游戏核心引擎编译为浏览器原生 WebAssembly + SIMD 机器码，单种子全 40 层透视仅需 ~0.5 秒；纯前端本地计算，无需后端服务器。
- **双官方版本一键切换**：网页版内置 **🌐 官方国际 PC 版（最新）** 与 **🇨🇳 官方中国大陆 PC 版**，点击右上角版本按钮即可无缝切换对应引擎与数据。
- **全 4 套官方贴图包**：默认秒开 `Sonyvanda`，支持 `Classic`、`Geoduck`，以及分片按需懒加载缓存的 **`Absurd` 高清手绘风**。
- **地牢全图与祝圣 (BUC) 可视化**：
  - 支持主地牢、矿洞、精灵王国、仓库番、美杜莎、巫妖之塔、黑市、深渊等所有分支楼层交互浏览（缩放、拖拽、悬停探查、暗门显形、陷阱/巨石/楼梯高亮）。
  - 地图设施（喷泉、祭坛等）直接高亮显示 **祝福 / 诅咒（BUC）** 祝圣边框，并支持点击神器列表一键跳转定位到对应楼层坐标。
- **明暗双主题 & 中英双语**：支持右上角一键切换深色 / 浅色护眼主题与中英文双语界面（自动记忆偏好）。

### 2. 🔍 种子全景情报深度透视 (Analyze)
- 🏰 **矿镇生态判定**：自动识别矿镇（Minetown）状态，精确判定**秩序井然/守卫巡逻（Peaceful）**或**兽人攻城屠戮（Orcish Massacre）**，统计警卫、兽人与商人数量。
- 🧝 **精灵王国政局**：研判精灵古国繁荣度（盛世繁荣 / 兽人进犯），定位王座与国宝神器所在。
- 🗡️ **全神器精准定位**：统计当局所有神器（中英文双语），精确标明所在分支、层数、坐标与存放形式（地面散落、容器宝箱、压覆、怪物携带）。
- 🏪 **商店与设施最早出现速查**：精准列出百货商店、古兵器店、二手盔甲店、祭坛、制作站点、黑市等全部设施及店主坐标，支持关键词筛选、仅看主地牢与**最早出现楼层速查**。
- 🧪 **全知破译表 (Omniscience ID Table)**：直接破解药水、卷轴、魔杖、戒指等外观对应表（如“玫红药水 ➜ 暴怒药水”），告别神农尝百草！
- 📦 **仓库番 (Sokoban) 终极大奖侦测**：提前透视仓库番各层奖励与终极大奖（收纳之袋 / 续命护符 / 防护斗篷等），支持一键导出完整 Markdown 战报。

### 3. ⚡ 极速逐层早停筛选引擎 (Filter / Roll)
- 🚀 **逐层按需生成 + 短路早停 (`SteppedSeedEvaluator`)**：精确复现 `NetHackMaker` / `NethackMaker` 逐层随机流（国际版与大陆版均已支持），满足提前判定条件时立即安全剪枝，筛选提速 **3× ～ 10×**！
- 🧩 **多维度自由组合规则**：支持**必选（Must）+ 备选（Optional）**混合逻辑，覆盖指定神器/楼层/区域/是否允许怪物携带、全局神器总数、矿镇/精灵王国生态、商店类型与最早层数、仓库番大奖等条件。
- 🧵 **多核并发常驻线程池**：桌面版采用独立 `AssemblyLoadContext` 常驻预热池，网页版采用常驻预热 Web Worker 池，全速压榨 CPU 算力且二次检索零冷启动！

---

## 🚀 快速开始

### 方式一：在线网页版（零安装，推荐快速体验）
直接打开浏览器访问（电脑 / 手机均可）：
> 👉 **https://noire-black-heart.github.io/Pathos-seed-finder/**

1. 打开即用，默认挂载**官方国际 PC 版（最新）**与 `Sonyvanda` 贴图包。
2. 点击右上角 **⚙️ 版本按钮**，可自由切换 **🌐 官方国际 PC 版** / **🇨🇳 官方中国大陆 PC 版**，或切换 `Absurd` / `Classic` / `Geoduck` 贴图包。
3. 支持直接透视种子、查看全层地图，以及调用本机多核 CPU 并发筛选天胡开局！

---

### 方式二：本地桌面版双击运行（极限 Roll 种算力推荐）
如果你需要一次暴力筛选数万个种子，本地原生 CoreCLR 桌面版可发挥 100% 原生多核算力：

在项目根目录下双击运行 **`run.bat`**：
1. 程序自动启动本地轻量 Web 服务（默认监听 `http://127.0.0.1:5218`）并在默认浏览器打开控制台。
2. 首次使用时，点击右上角填入本地《Pathos》安装路径（如 `G:\games\Pathos` 或 Steam 安装目录），点击保存即可开始分析与筛选。

---

### 方式三：终端与命令行模式 (CLI)

#### 1. 交互式终端控制台
```bash
cd PathosSeedFinder
dotnet run -- cli
```

#### 2. 命令行直接分析指定种子
```bash
dotnet run -- analyze -s <种子名称或代号>
```
*示例：*
```bash
dotnet run -- analyze -s test1234
dotnet run -- analyze -s seed_77217
```

#### 3. 命令行条件检索与筛选
```bash
dotnet run -- filter [选项]
```

| 参数 | 缩写 | 说明 | 示例 |
| :--- | :--- | :--- | :--- |
| `--artifact <名称>` | `-art` | 必须包含的神器（支持中文或英文） | `--artifact 明镜` |
| `--level <层数>` | `-l` | 指定神器必须出现的深度 | `--level 1` 或 `--level 3` |
| `--site <区域>` | 无 | 指定神器所在的区域名称 | `--site "Elf Kingdom"` |
| `--min-artifacts <数量>` | `-m` | 要求的最少神器总数量 | `--min-artifacts 18` |
| `--minetown <状态>` | `-mt` | 矿镇状态 (`normal` 正常 / `orc` 兽人攻城) | `--minetown orc` |
| `--max <检索上限>` | `-n` | 最多测试的种子数量 | `--max 500` |

*示例：*
```bash
# 寻找开局包含“明镜”的神器种子
dotnet run -- filter --artifact 明镜 --max 100

# 寻找兽人攻城状态的矿镇种子
dotnet run -- filter --minetown orc --max 100

# 寻找至少 18 件神器的高爆天胡种子
dotnet run -- filter --min-artifacts 18 --max 200
```

---

## 🛠️ 开发者构建与自动部署架构

- **核心技术栈**：`.NET 10.0 SDK` / `C# 14` / `Microsoft.NET.Sdk.WebAssembly (AOT + SIMD)` / `HTML5 Canvas`
- **零游戏资产入库设计**：
  - 本 Git 仓库**不包含**任何反编译的游戏源码、官方 DLL 或 `.Atlas` / `.Codex` 专有素材，保持 100% 干净轻量。
  - **桌面版构建**：通过 MSBuild 参数指定本地游戏目录：
    ```bash
    dotnet build PathosSeedFinder/PathosSeedFinder.csproj -c Release -p:PathosDir="D:\Your\Pathos\GamePath"
    ```
    *(注：程序集名称保留为 `PathosSyntaxTest`，以满足游戏底层内部类的可见性权限校验)*
  - **WebAssembly 多版本本地构建**：
    ```bash
    python scripts/build_wasm_site.py --version "global=D:\Your\Pathos\GamePath" --out dist/wwwroot
    ```
  - **GitHub Pages 全自动部署**：仓库内置 [`.github/workflows/deploy-github-pages.yml`](.github/workflows/deploy-github-pages.yml)。每次推送 `main` 分支时，GitHub Actions 会在云端临时拉取官方安装包、执行 `smoke-test` 冒烟验证、自动分片打包贴图并编译发布双版本 `.NET 10 WebAssembly AOT` 站点至 GitHub Pages（如配置了 Cloudflare Secrets，亦支持同步部署至 Cloudflare Pages）。

---

## 🤝 致谢与鸣谢 (Acknowledgments)

- **游戏原著**：致敬经典的 Roguelike 神作《Pathos: Nethack Codex》及其作者 **Callan O'Neill**，感谢其带来的奇妙地牢探索体验。
- **技术协同**：本项目由人类开发者完成系统架构构思、领域推演建模与全流程质量验收，并深度结合 **Google Gemini (Google DeepMind)** 的前沿代码与工程化能力协同辅助构建。

---

## 📜 开源协议与版权声明

- 本项目采用 [MIT License](LICENSE) 开源协议。
- **版权声明**：《Pathos: Nethack Codex》版权归原作者 **Callan O'Neill** 所有。本项目为第三方开源辅助研究工具，源代码仓库不分发任何受版权保护的官方游戏二进制文件或专有素材。用户需自行拥有合法正版游戏本体。
