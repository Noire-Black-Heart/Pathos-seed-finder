using System;
using System.Collections.Generic;
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using PathosSeedFinder.Core;
using PathosSeedFinder.UI;

namespace PathosSeedFinder.WebWasm
{
    public static class Program
    {
        public static void Main()
        {
        }
    }

    public static partial class WasmBridge
    {
        private static readonly JsonSerializerOptions JsonOpt = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true,
            WriteIndented = false
        };

        private static FilterCriteria? _activeCriteria;
        private static CompiledFilterPlan? _activePlan;

        [JSExport]
        public static string Init(byte[] codexBytes, string dictText)
        {
            try
            {
                var ctx = PathosContext.InitializeInBrowser(codexBytes, dictText);
                return JsonSerializer.Serialize(new
                {
                    ok = true,
                    gameVersion = ctx.GameVersion,
                    supportsStepped = ctx.SupportsSteppedGeneration
                }, JsonOpt);
            }
            catch (Exception ex)
            {
                Exception root = ex;
                while (root.InnerException != null)
                {
                    root = root.InnerException;
                }
                return JsonSerializer.Serialize(new
                {
                    ok = false,
                    error = $"{ex.Message} [Root: {root.GetType().FullName}: {root.Message}]"
                }, JsonOpt);
            }
        }

        [JSExport]
        public static void SetSettings(string tileset, string language)
        {
            var settings = SettingsManager.Load();
            if (!string.IsNullOrWhiteSpace(tileset))
            {
                settings.Tileset = tileset;
            }
            if (!string.IsNullOrWhiteSpace(language))
            {
                settings.Language = language;
            }
            SettingsManager.Save(settings);
        }

        [JSExport]
        public static string Analyze(string seed)
        {
            var report = SeedAnalyzer.Analyze(seed);
            return JsonSerializer.Serialize(report, JsonOpt);
        }

        [JSExport]
        public static string GetMapCatalog(string seed)
        {
            var catalog = MapService.GetCatalog(seed);
            return JsonSerializer.Serialize(new { maps = catalog }, JsonOpt);
        }

        [JSExport]
        public static string GetMapData(string seed, string mapId)
        {
            var data = MapService.GetMapData(seed, mapId);
            if (data == null)
            {
                return "";
            }
            return JsonSerializer.Serialize(data, JsonOpt);
        }

        [JSExport]
        public static string ExportMarkdown(string seed)
        {
            var report = SeedAnalyzer.Analyze(seed);
            return ConsoleFormatter.GenerateMarkdownReport(report);
        }

        [JSExport]
        public static string GetSuggestions(int maxCores, int defaultThreads)
        {
            var artifacts = BuildArtifactSuggestions();

            var shopTypes = new[]
            {
                new { cn = "百货商店", en = "general store", glyph = "general store" },
                new { cn = "古兵器店", en = "antique weapons outlet", glyph = "antique weapons" },
                new { cn = "二手盔甲营销", en = "used armour dealership", glyph = "used armour" },
                new { cn = "二手文具商店", en = "second-hand stationery store", glyph = "second-hand stationery store" },
                new { cn = "灯具店", en = "lighting store", glyph = "lighting store" },
                new { cn = "优质的服装及配饰", en = "quality apparel and accessories", glyph = "quality apparel" },
                new { cn = "稀有书籍", en = "rare books", glyph = "rare books" },
                new { cn = "熟食店", en = "delicatessen", glyph = "delicatessen" },
                new { cn = "酒类商场", en = "liquor emporium", glyph = "liquor emporium" },
                new { cn = "神圣森林", en = "sacred grove", glyph = "sacred grove" },
                new { cn = "祭坛", en = "holy shrine", glyph = "holy shrine" },
                new { cn = "黑暗圣殿", en = "dark sepulchre", glyph = "dark sepulchre" },
                new { cn = "神秘据点", en = "mystic coven", glyph = "mystic coven" },
                new { cn = "五金店", en = "hardware store", glyph = "hardware store" },
                new { cn = "枪店", en = "gun mart", glyph = "gun mart" },
                new { cn = "珠宝店", en = "jewellers", glyph = "jewellers" },
                new { cn = "制作站点", en = "craft station", glyph = "craft station" }
            };

            var sokobanPrizes = new[]
            {
                new { cn = "收纳之袋", en = "bag of holding", glyph = "porter" },
                new { cn = "诡计之袋", en = "bag of tricks", glyph = "porter" },
                new { cn = "反射护符", en = "amulet of reflection", glyph = "spherical amulet" },
                new { cn = "吸收抗性护符", en = "amulet of drain resistance", glyph = "spherical amulet" },
                new { cn = "生命护符", en = "amulet of life saving", glyph = "spherical amulet" },
                new { cn = "续命护符", en = "amulet of life saving", glyph = "spherical amulet" },
                new { cn = "隐形斗篷", en = "cloak of invisibility", glyph = "tattered cape" },
                new { cn = "位移斗篷", en = "cloak of displacement", glyph = "tattered cape" },
                new { cn = "油布斗篷", en = "oilskin cloak", glyph = "tattered cape" },
                new { cn = "防护斗篷", en = "cloak of protection", glyph = "tattered cape" },
                new { cn = "隐身之戒", en = "ring of invisibility", glyph = "twisted ring" },
                new { cn = "自由行动之戒", en = "ring of free action", glyph = "twisted ring" },
                new { cn = "警告之戒", en = "ring of warning", glyph = "twisted ring" },
                new { cn = "充能魔杖", en = "wand of charging", glyph = "short wand" },
                new { cn = "严寒之杖", en = "wand of cold", glyph = "short wand" },
                new { cn = "闪电之杖", en = "wand of lightning", glyph = "short wand" },
                new { cn = "魔法飞弹之杖", en = "wand of magic missile", glyph = "short wand" }
            };

            var sites = new[]
            {
                new { cn = "主地牢", en = "Dungeon" },
                new { cn = "矿洞", en = "Mines" },
                new { cn = "地城", en = "Underdeep" },
                new { cn = "精灵王国", en = "Elf Kingdom" },
                new { cn = "卢底人堡垒", en = "Fort Ludios" },
                new { cn = "迷宫", en = "Labyrinth" },
                new { cn = "迷失之庭", en = "Lost Chambers" },
                new { cn = "美杜莎领地", en = "Medusa Lair" },
                new { cn = "巫妖之塔", en = "Lich Tower" },
                new { cn = "黑市", en = "Black Market" },
                new { cn = "深渊", en = "Abyss" }
            };

            return JsonSerializer.Serialize(new
            {
                artifacts,
                shopTypes,
                sokobanPrizes,
                sites,
                maxCores = Math.Max(1, maxCores),
                defaultThreads = Math.Clamp(defaultThreads, 1, Math.Max(1, maxCores))
            }, JsonOpt);
        }

        [JSExport]
        public static void PrepareFilter(string criteriaJson)
        {
            var ctx = PathosContext.Instance ?? throw new InvalidOperationException("PathosContext not initialized.");
            var criteria = JsonSerializer.Deserialize<FilterCriteria>(criteriaJson, JsonOpt) ?? new FilterCriteria();
            SeedFilter.EnsureRules(criteria);
            _activeCriteria = criteria;
            _activePlan = CompiledFilterPlan.Compile(criteria, ctx.Translations);
        }

        [JSExport]
        public static string TestSeedBatch(string prefix, int startNum, int count)
        {
            var ctx = PathosContext.Instance ?? throw new InvalidOperationException("PathosContext not initialized.");
            var criteria = _activeCriteria ?? new FilterCriteria();
            var plan = _activePlan ?? CompiledFilterPlan.Compile(criteria, ctx.Translations);

            var matches = new List<SeedReport>();
            string lastSeed = "";
            int tested = 0;

            for (int i = 0; i < count; i++)
            {
                int currentNum = unchecked(startNum + i);
                string seedStr = prefix == "#"
                    ? $"#{currentNum:X8}"
                    : $"{prefix}{currentNum}";
                lastSeed = seedStr;
                tested++;

                try
                {
                    SeedReport? matchedReport;
                    if (ctx.SupportsSteppedGeneration)
                    {
                        matchedReport = SteppedSeedEvaluator.TryMatchSeed(seedStr, ctx, plan);
                    }
                    else
                    {
                        var report = SeedAnalyzer.Analyze(seedStr, ctx);
                        matchedReport = SeedFilter.Matches(report, criteria) ? report : null;
                    }

                    if (matchedReport != null)
                    {
                        matches.Add(matchedReport);
                    }
                }
                catch
                {
                    // Skip anomalous seeds and continue scanning
                }
            }

            return JsonSerializer.Serialize(new
            {
                tested,
                lastSeed,
                matches
            }, JsonOpt);
        }

        private static object BuildArtifactSuggestions()
        {
            try
            {
                var ctx = PathosContext.Instance;
                if (ctx != null && ctx.IsReady && ctx.Manifest != null)
                {
                    dynamic manifest = ctx.Manifest;
                    dynamic itemsList = manifest.Items?.List;
                    if (itemsList != null)
                    {
                        var trans = ctx.Translations;
                        var excludedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                        {
                            "Backpack", "Gold Key", "Ruby Key", "Shadow Key", "Silver Key", "Jade Key"
                        };

                        var list = new List<object>();
                        foreach (var item in itemsList)
                        {
                            dynamic dItem = item;
                            string gradeName = (string)(dItem.Grade?.Name ?? "");
                            if (gradeName == "artifact")
                            {
                                string en = (string)dItem.Name;
                                if (excludedKeys.Contains(en)) continue;

                                string cn = trans.TranslateItem(en);
                                string glyph = (string)(dItem.Glyph?.Name ?? dItem.Glyph?.ToString() ?? en);
                                string? alias = en.Equals("Pandora's Box", StringComparison.OrdinalIgnoreCase)
                                    ? "潘多拉之盒"
                                    : null;
                                list.Add(new { cn, en, glyph, alias });
                            }
                        }

                        if (list.Count >= 40)
                        {
                            return list;
                        }
                    }
                }
            }
            catch { }

            return Array.Empty<object>();
        }
    }
}
