using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;

namespace PathosSeedFinder.Core
{
    public class SeedFilter
    {
        public static void EnsureRules(FilterCriteria criteria)
        {
            if (criteria.Rules != null && criteria.Rules.Count > 0)
            {
                return;
            }

            criteria.Rules = new List<ConditionRule>();

            if (criteria.MinArtifacts.HasValue)
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "artifact_count",
                    MinArtifacts = criteria.MinArtifacts.Value
                });
            }

            if (!string.IsNullOrWhiteSpace(criteria.RequiredArtifact) || criteria.RequiredLevel.HasValue || !string.IsNullOrWhiteSpace(criteria.RequiredSite) || criteria.RequiredArtifactAllowCarried.HasValue)
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "artifact",
                    ArtifactName = criteria.RequiredArtifact,
                    MaxLevel = criteria.RequiredLevel,
                    Site = criteria.RequiredSite,
                    AllowCarried = criteria.RequiredArtifactAllowCarried ?? true
                });
            }

            if (!string.IsNullOrWhiteSpace(criteria.MinetownState))
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "minetown",
                    MinetownState = criteria.MinetownState
                });
            }

            if (!string.IsNullOrWhiteSpace(criteria.ElfKingdomState))
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "elf",
                    ElfKingdomState = criteria.ElfKingdomState
                });
            }

            if (!string.IsNullOrWhiteSpace(criteria.RequiredSokobanPrize) || criteria.RequiredSokobanLevel.HasValue)
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "sokoban",
                    SokobanPrize = criteria.RequiredSokobanPrize,
                    SokobanLevel = criteria.RequiredSokobanLevel
                });
            }

            if (!string.IsNullOrWhiteSpace(criteria.RequiredShop) || criteria.RequiredShopMaxLevel.HasValue || !string.IsNullOrWhiteSpace(criteria.RequiredShopSite) || criteria.MinShops.HasValue)
            {
                criteria.Rules.Add(new ConditionRule
                {
                    Type = "shop",
                    ShopType = criteria.RequiredShop,
                    MaxLevel = criteria.RequiredShopMaxLevel,
                    Site = criteria.RequiredShopSite,
                    MinShops = criteria.MinShops
                });
            }
        }

        public static (bool IsMatch, List<string> MatchedReasons, List<string> MatchedReasonsEn) EvaluateReport(SeedReport report, FilterCriteria criteria)
        {
            EnsureRules(criteria);

            var reasonsZh = new List<string>();
            var reasonsEn = new List<string>();
            if (criteria.Rules.Count == 0)
            {
                return (true, reasonsZh, reasonsEn);
            }

            bool isAnyMode = string.Equals(criteria.MatchMode, "any", StringComparison.OrdinalIgnoreCase);

            if (isAnyMode)
            {
                bool anyMatched = false;
                foreach (var rule in criteria.Rules)
                {
                    var (matched, rZh, rEn) = EvaluateSingleRule(report, rule);
                    if (matched)
                    {
                        anyMatched = true;
                        if (!string.IsNullOrEmpty(rZh)) reasonsZh.Add(rZh);
                        if (!string.IsNullOrEmpty(rEn)) reasonsEn.Add(rEn);
                    }
                }
                return (anyMatched, reasonsZh, reasonsEn);
            }

            // 混合逻辑 / 默认 ALL 模式：必选 (Must) 全满足 + 备选 (Optional) 任中其一
            var mustRules = criteria.Rules.Where(r => !string.Equals(r.LogicRole, "optional", StringComparison.OrdinalIgnoreCase)).ToList();
            var optionalRules = criteria.Rules.Where(r => string.Equals(r.LogicRole, "optional", StringComparison.OrdinalIgnoreCase)).ToList();

            // 1. 验证所有必选条件 (必须全部满足)
            foreach (var rule in mustRules)
            {
                var (matched, rZh, rEn) = EvaluateSingleRule(report, rule);
                if (!matched)
                {
                    return (false, new List<string>(), new List<string>());
                }
                if (!string.IsNullOrEmpty(rZh)) reasonsZh.Add(rZh);
                if (!string.IsNullOrEmpty(rEn)) reasonsEn.Add(rEn);
            }

            // 2. 验证备选条件池 (若有配置，则必须至少满足一个)
            if (optionalRules.Count > 0)
            {
                bool anyOptionalMatched = false;

                foreach (var rule in optionalRules)
                {
                    var (matched, rZh, rEn) = EvaluateSingleRule(report, rule);
                    if (matched)
                    {
                        anyOptionalMatched = true;
                        if (!string.IsNullOrEmpty(rZh)) reasonsZh.Add($"[备选] {rZh}");
                        if (!string.IsNullOrEmpty(rEn)) reasonsEn.Add($"[Optional] {rEn}");
                    }
                }

                if (!anyOptionalMatched)
                {
                    return (false, new List<string>(), new List<string>());
                }
            }

            return (true, reasonsZh, reasonsEn);
        }

        public static (bool Matched, string? ReasonZh, string? ReasonEn) EvaluateSingleRule(SeedReport report, ConditionRule rule)
        {
            var trans = PathosContext.Instance.Translations;
            string type = rule.Type?.ToLowerInvariant() ?? "artifact";

            switch (type)
            {
                case "artifact":
                {
                    string reqArt = (rule.ArtifactName ?? "").Trim();
                    string reqEn = string.IsNullOrEmpty(reqArt) ? "" : trans.ResolveItemEnglish(reqArt);
                    string reqSite = (rule.Site ?? "").Trim();
                    int? maxLevel = rule.MaxLevel;

                    foreach (var art in report.Artifacts)
                    {
                        if (!string.IsNullOrEmpty(reqArt))
                        {
                            bool nameMatches = art.EnglishName.Equals(reqEn, StringComparison.OrdinalIgnoreCase) ||
                                               art.ChineseName.Equals(reqArt, StringComparison.OrdinalIgnoreCase) ||
                                               art.EnglishName.Contains(reqEn, StringComparison.OrdinalIgnoreCase) ||
                                               art.ChineseName.Contains(reqArt, StringComparison.OrdinalIgnoreCase);
                            if (!nameMatches) continue;
                        }

                        if (!rule.AllowCarried)
                        {
                            if (art.Possession == PossessionType.Carried)
                            {
                                continue;
                            }
                        }

                        if (!string.IsNullOrEmpty(reqSite))
                        {
                            bool isDungeonReq = reqSite.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ||
                                                reqSite.Equals("地牢", StringComparison.OrdinalIgnoreCase) ||
                                                reqSite.Equals("主地牢", StringComparison.OrdinalIgnoreCase);

                            bool isArtDungeon = art.Site.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ||
                                                art.SiteChinese.Equals("地牢", StringComparison.OrdinalIgnoreCase) ||
                                                art.SiteChinese.Equals("主地牢", StringComparison.OrdinalIgnoreCase);

                            bool siteMatches = isDungeonReq ? isArtDungeon :
                                (art.Site.Contains(reqSite, StringComparison.OrdinalIgnoreCase) ||
                                 art.SiteChinese.Contains(reqSite, StringComparison.OrdinalIgnoreCase) ||
                                 (!string.IsNullOrEmpty(art.SubArea) && art.SubArea.Contains(reqSite, StringComparison.OrdinalIgnoreCase)));

                            if (!siteMatches) continue;
                        }

                        if (maxLevel.HasValue)
                        {
                            bool isDungeonReq = string.IsNullOrEmpty(reqSite) ||
                                                reqSite.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ||
                                                reqSite.Equals("地牢", StringComparison.OrdinalIgnoreCase) ||
                                                reqSite.Equals("主地牢", StringComparison.OrdinalIgnoreCase);

                            bool levelMatches;
                            if (!isDungeonReq)
                            {
                                levelMatches = (art.LevelIndex <= maxLevel.Value || art.DungeonLevel <= maxLevel.Value);
                            }
                            else
                            {
                                levelMatches = (art.DungeonLevel <= maxLevel.Value);
                            }

                            if (!levelMatches) continue;
                        }

                        string artTitleZh = string.IsNullOrEmpty(art.ChineseName) ? art.EnglishName : art.ChineseName;
                        string artTitleEn = string.IsNullOrEmpty(art.EnglishName) ? art.ChineseName : art.EnglishName;
                        string locStrZh = $"{art.SiteChinese} {art.LevelIndex}层";
                        string locStrEn = $"{art.Site} L{art.LevelIndex}";
                        return (true, $"✓ {artTitleZh} ({locStrZh})", $"✓ {artTitleEn} ({locStrEn})");
                    }

                    return (false, null, null);
                }

                case "minetown":
                {
                    if (report.Minetown == null) return (false, null, null);
                    string state = (rule.MinetownState ?? "").Trim().ToLowerInvariant();

                    if (state.Contains("orc") || state.Contains("兽人") || state.Contains("攻城") || state.Contains("屠城"))
                    {
                        if (report.Minetown.IsOrcSiege)
                            return (true, "✓ 矿镇兽人攻城", "✓ Minetown Orcish Siege");
                        return (false, null, null);
                    }
                    else if (state.Contains("normal") || state.Contains("正常") || state.Contains("和平") || state.Contains("守卫"))
                    {
                        if (!report.Minetown.IsOrcSiege)
                            return (true, "✓ 矿镇秩序井然", "✓ Minetown Peaceful");
                        return (false, null, null);
                    }
                    return (true, "✓ 矿镇已生成", "✓ Minetown Generated");
                }

                case "elf":
                {
                    if (report.ElfKingdom == null) return (false, null, null);
                    string state = (rule.ElfKingdomState ?? "").Trim().ToLowerInvariant();

                    if (state.Contains("massacre") || state.Contains("orc") || state.Contains("屠城") || state.Contains("惨案") || state.Contains("暴动") || state.Contains("敌对"))
                    {
                        if (report.ElfKingdom.IsMassacre)
                            return (true, "✓ 精灵王国屠城惨案", "✓ Elf Kingdom Rebellion");
                        return (false, null, null);
                    }
                    else if (state.Contains("normal") || state.Contains("peaceful") || state.Contains("正常") || state.Contains("和平") || state.Contains("盛世") || state.Contains("繁荣"))
                    {
                        if (!report.ElfKingdom.IsMassacre)
                            return (true, "✓ 精灵王国盛世繁荣", "✓ Elf Kingdom Peaceful");
                        return (false, null, null);
                    }
                    return (true, "✓ 精灵王国已生成", "✓ Elf Kingdom Generated");
                }

                case "sokoban":
                {
                    if (report.Sokoban == null) return (false, null, null);

                    if (rule.SokobanLevel.HasValue && report.Sokoban.DungeonEntranceLevel != rule.SokobanLevel.Value)
                    {
                        return (false, null, null);
                    }

                    if (!string.IsNullOrWhiteSpace(rule.SokobanPrize))
                    {
                        string req = rule.SokobanPrize.Trim();
                        string reqEn = trans.ResolveItemEnglish(req);

                        bool MatchesPrize(SokobanRewardInfo? info)
                        {
                            if (info == null) return false;
                            return info.EnglishName.Contains(reqEn, StringComparison.OrdinalIgnoreCase) ||
                                   info.ChineseName.Contains(req, StringComparison.OrdinalIgnoreCase) ||
                                   info.EnglishName.Contains(req, StringComparison.OrdinalIgnoreCase);
                        }

                        SokobanRewardInfo? foundInfo = null;
                        if (MatchesPrize(report.Sokoban.FinalBag)) foundInfo = report.Sokoban.FinalBag;
                        else if (MatchesPrize(report.Sokoban.FinalCloak)) foundInfo = report.Sokoban.FinalCloak;
                        else if (MatchesPrize(report.Sokoban.FinalAmulet)) foundInfo = report.Sokoban.FinalAmulet;
                        else if (MatchesPrize(report.Sokoban.FinalRing)) foundInfo = report.Sokoban.FinalRing;
                        else if (MatchesPrize(report.Sokoban.FinalWand)) foundInfo = report.Sokoban.FinalWand;
                        else
                        {
                            foundInfo = report.Sokoban.FloorRewards.FirstOrDefault(MatchesPrize);
                        }

                        if (foundInfo != null)
                        {
                            string prizeZh = string.IsNullOrEmpty(foundInfo.ChineseName) ? foundInfo.EnglishName : foundInfo.ChineseName;
                            string prizeEn = string.IsNullOrEmpty(foundInfo.EnglishName) ? foundInfo.ChineseName : foundInfo.EnglishName;
                            return (true, $"✓ 仓库番大奖: {prizeZh}", $"✓ Sokoban Reward: {prizeEn}");
                        }
                        return (false, null, null);
                    }

                    return (true, $"✓ 仓库番 (入口第{report.Sokoban.DungeonEntranceLevel}层)", $"✓ Sokoban (Entrance L{report.Sokoban.DungeonEntranceLevel})");
                }

                case "shop":
                {
                    string reqShop = (rule.ShopType ?? "").Trim();
                    string reqShopEn = string.IsNullOrEmpty(reqShop) ? "" : trans.ResolveShopEnglish(reqShop);

                    bool hasFilter = !string.IsNullOrEmpty(reqShop) || rule.MaxLevel.HasValue || !string.IsNullOrWhiteSpace(rule.Site);

                    if (hasFilter)
                    {
                        var candidates = report.Shops.Where(s =>
                        {
                            if (!string.IsNullOrEmpty(reqShop))
                            {
                                bool matchName = s.EnglishType.Contains(reqShopEn, StringComparison.OrdinalIgnoreCase) ||
                                                 s.ChineseType.Contains(reqShop, StringComparison.OrdinalIgnoreCase) ||
                                                 s.EnglishType.Contains(reqShop, StringComparison.OrdinalIgnoreCase);
                                if (!matchName) return false;
                            }

                            if (!string.IsNullOrWhiteSpace(rule.Site))
                            {
                                string reqSite = rule.Site.Trim();
                                bool isDungeonReq = reqSite.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ||
                                                    reqSite.Equals("地牢", StringComparison.OrdinalIgnoreCase) ||
                                                    reqSite.Equals("主地牢", StringComparison.OrdinalIgnoreCase);

                                bool isShopDungeon = s.Site.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ||
                                                     s.SiteChinese.Equals("地牢", StringComparison.OrdinalIgnoreCase) ||
                                                     s.SiteChinese.Equals("主地牢", StringComparison.OrdinalIgnoreCase);

                                bool matchSite = isDungeonReq ? isShopDungeon :
                                    (s.Site.Equals(reqSite, StringComparison.OrdinalIgnoreCase) ||
                                     s.SiteChinese.Equals(reqSite, StringComparison.OrdinalIgnoreCase) ||
                                     s.Site.Contains(reqSite, StringComparison.OrdinalIgnoreCase) ||
                                     s.SiteChinese.Contains(reqSite, StringComparison.OrdinalIgnoreCase));

                                if (!matchSite) return false;
                            }

                            if (rule.MaxLevel.HasValue)
                            {
                                int levelToCheck = s.DungeonLevel > 0 ? s.DungeonLevel : s.LevelIndex;
                                if (levelToCheck > rule.MaxLevel.Value)
                                {
                                    return false;
                                }
                            }

                            return true;
                        }).ToList();

                        if (candidates.Count > 0)
                        {
                            var best = candidates.OrderBy(s => s.DungeonLevel > 0 ? s.DungeonLevel : s.LevelIndex).First();
                            int lvl = best.DungeonLevel > 0 ? best.DungeonLevel : best.LevelIndex;
                            string locStrZh = (best.SiteChinese == "主地牢" || best.SiteChinese == "地牢") ? $"{best.SiteChinese} {lvl}层" : $"{best.SiteChinese} (折算主地牢 {lvl}层)";
                            string locStrEn = best.Site.Equals("Dungeon", StringComparison.OrdinalIgnoreCase) ? $"Dungeon L{lvl}" : $"{best.Site} (≈L{lvl})";
                            return (true, $"✓ {best.ChineseType} ({locStrZh})", $"✓ {best.EnglishType} ({locStrEn})");
                        }

                        return (false, null, null);
                    }

                    if (rule.MinShops.HasValue)
                    {
                        if (report.TotalShops >= rule.MinShops.Value)
                        {
                            return (true, $"✓ 全局设施 >= {rule.MinShops.Value}处 (实得{report.TotalShops}处)", $"✓ Facilities >= {rule.MinShops.Value} (Found {report.TotalShops})");
                        }
                        return (false, null, null);
                    }

                    return (true, null, null);
                }

                case "artifact_count":
                {
                    if (rule.MinArtifacts.HasValue)
                    {
                        if (report.TotalArtifacts >= rule.MinArtifacts.Value)
                        {
                            return (true, $"✓ 全局神器 >= {rule.MinArtifacts.Value}件 (共{report.TotalArtifacts}件)", $"✓ Artifacts >= {rule.MinArtifacts.Value} (Total {report.TotalArtifacts})");
                        }
                        return (false, null, null);
                    }
                    return (true, null, null);
                }

                default:
                    return (true, null, null);
            }
        }

        public static bool Matches(SeedReport report, FilterCriteria criteria)
        {
            var (matched, reasonsZh, reasonsEn) = EvaluateReport(report, criteria);
            report.MatchedReasons = reasonsZh;
            report.MatchedReasonsEn = reasonsEn;
            return matched;
        }

        public static IEnumerable<SeedReport> Search(
            FilterCriteria criteria,
            Action<int, string, SeedReport?>? onProgress = null,
            CancellationToken cancellationToken = default)
        {
            EnsureRules(criteria);
            var ctx = PathosContext.Instance;
            var plan = ctx != null && ctx.IsReady ? CompiledFilterPlan.Compile(criteria, ctx.Translations) : null;

            int start = criteria.StartSeedNumber ?? Random.Shared.Next(1, 0x7FFFFFFF);
            int count = criteria.MaxSearchCount;

            for (int i = 0; i < count; i++)
            {
                if (cancellationToken.IsCancellationRequested)
                    yield break;

                int currentNum = start + i;
                string seedStr = criteria.SeedPrefix == "#" 
                    ? $"#{currentNum:X8}" 
                    : $"{criteria.SeedPrefix}{currentNum}";

                SeedReport? matchedReport = null;
                try
                {
                    if (plan != null && ctx != null)
                    {
                        matchedReport = SteppedSeedEvaluator.TryMatchSeed(seedStr, ctx, plan);
                    }
                    else
                    {
                        var report = SeedAnalyzer.Analyze(seedStr);
                        if (Matches(report, criteria)) matchedReport = report;
                    }
                }
                catch (Exception ex)
                {
                    Debug.WriteLine($"Error analyzing seed '{seedStr}': {ex.Message}");
                    continue;
                }

                onProgress?.Invoke(i + 1, seedStr, matchedReport);

                if (matchedReport != null)
                {
                    yield return matchedReport;
                }
            }
        }

        public static async IAsyncEnumerable<SeedReport> SearchParallelAsync(
            FilterCriteria criteria,
            int workerCount,
            Action<int, string, SeedReport?, double>? onProgress = null,
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            EnsureRules(criteria);
            var settings = SettingsManager.Load();
            string pathosDir = settings.PathosDirectory;
            if (string.IsNullOrWhiteSpace(pathosDir) || !Directory.Exists(pathosDir))
            {
                yield break;
            }

            int concurrency = Math.Clamp(workerCount, 1, WorkerPool.MaxCores);
            int start = criteria.StartSeedNumber ?? Random.Shared.Next(1, 0x7FFFFFFF);
            int totalCount = criteria.MaxSearchCount;

            var baseTrans = PathosContext.Instance?.Translations ?? new TranslationManager();
            var compiledPlan = CompiledFilterPlan.Compile(criteria, baseTrans);

            var channel = Channel.CreateUnbounded<SeedReport>(new UnboundedChannelOptions
            {
                SingleWriter = false,
                SingleReader = true
            });

            int testedCount = 0;
            var sw = Stopwatch.StartNew();

            var producerTask = Task.Run(async () =>
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                var token = cts.Token;

                try
                {
                    var seedNumbers = Enumerable.Range(0, totalCount).Select(i => start + i).ToList();

                    var parallelOptions = new ParallelOptions
                    {
                        MaxDegreeOfParallelism = concurrency,
                        CancellationToken = token
                    };

                    await Parallel.ForEachAsync(seedNumbers, parallelOptions, async (num, ct) =>
                    {
                        if (ct.IsCancellationRequested) return;

                        string seedStr = criteria.SeedPrefix == "#"
                            ? $"#{num:X8}"
                            : $"{criteria.SeedPrefix}{num}";

                        PathosContext worker = await WorkerPool.RentAsync(pathosDir, ct);
                        SeedReport? matchedReport = null;
                        try
                        {
                            matchedReport = SteppedSeedEvaluator.TryMatchSeed(seedStr, worker, compiledPlan);
                        }
                        catch (Exception ex)
                        {
                            Debug.WriteLine($"[PARALLEL] Error on seed {seedStr}: {ex.Message}");
                        }
                        finally
                        {
                            WorkerPool.Return(worker);
                        }

                        int currentTested = Interlocked.Increment(ref testedCount);
                        double elapsedSec = Math.Max(0.001, sw.ElapsedMilliseconds / 1000.0);
                        double currentSpeed = currentTested / elapsedSec;

                        if (matchedReport != null)
                        {
                            await channel.Writer.WriteAsync(matchedReport, ct);
                        }

                        onProgress?.Invoke(currentTested, seedStr, matchedReport, currentSpeed);
                    });
                }
                catch (OperationCanceledException) { }
                catch (Exception ex)
                {
                    Debug.WriteLine($"[PARALLEL] Exception in search producer: {ex.Message}");
                }
                finally
                {
                    channel.Writer.Complete();
                }
            }, cancellationToken);

            await foreach (var matchReport in channel.Reader.ReadAllAsync(cancellationToken))
            {
                yield return matchReport;
            }

            await producerTask;
        }
    }
}
