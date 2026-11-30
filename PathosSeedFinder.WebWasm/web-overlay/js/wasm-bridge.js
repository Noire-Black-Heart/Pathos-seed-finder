// .NET 10 WebAssembly bridge for Pathos Seed Finder (GitHub Pages / Static Hosting)
const BASE_URL = new URL('../', import.meta.url);
const origFetch = window.__pathosOrigFetch || window.fetch.bind(window);

const STORAGE_TILESET_KEY = 'pathos_web_tileset';
const STORAGE_LANG_KEY = 'pathos_seed_finder_lang';
const ASSET_CACHE_NAME = 'pathos-seed-finder-assets-v1';

const tileBlobMaps = new Map(); // tileset -> Map<lowerName, blobUrl>
const atlasLoadingPromises = new Map();
let atlasIndexNames = [];
let codexBytesCache = null;
let dictTextCache = '';
let gameVersion = 'WebAssembly';
let wasmExports = null;
let activeWorkers = [];

function resolveAsset(relPath) {
  return new URL(relPath, BASE_URL).href;
}

function isEnLang() {
  return localStorage.getItem(STORAGE_LANG_KEY) === 'en';
}

function setLoadingBanner(msgZh, msgEn, state = 'loading') {
  const msg = isEnLang() ? (msgEn || msgZh) : msgZh;
  let banner = document.getElementById('wasm-loading-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'wasm-loading-banner';
    banner.style.cssText = [
      'position:fixed', 'bottom:16px', 'right:16px', 'z-index:9999',
      'background:rgba(15,23,42,0.95)', 'border:1px solid rgba(245,158,11,0.5)',
      'color:#f8fafc', 'padding:10px 16px', 'border-radius:12px', 'font-size:12px',
      'box-shadow:0 8px 30px rgba(0,0,0,0.5)', 'display:flex', 'align-items:center', 'gap:8px'
    ].join(';');
    document.body.appendChild(banner);
  }
  if (state === 'done') {
    banner.innerHTML = `<span style="color:#10b981;">✅</span><span>${msg}</span>`;
    setTimeout(() => banner.remove(), 2200);
  } else if (state === 'error') {
    banner.style.borderColor = 'rgba(239,68,68,0.6)';
    banner.innerHTML = `<span style="color:#ef4444;">❌</span><span>${msg}</span>`;
  } else {
    banner.innerHTML = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#f59e0b;animation:pulse 1s infinite;"></span><span>${msg}</span>`;
  }
}

async function cachedFetch(url) {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(ASSET_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) return cached;
      const res = await origFetch(url);
      if (res && res.ok) {
        await cache.put(url, res.clone());
      }
      return res;
    } catch {
      // Fallback when Cache API is blocked in private mode
    }
  }
  return origFetch(url);
}

// Parse Pathos .Atlas binary (supports both modern VarInt ZigZag and legacy fixed Int32 formats)
function parseAtlasBinary(arrayBuffer, indexNames) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let pos = 0;

  let isVarInt = true;
  if (bytes.length >= 13) {
    const fixedCnt = view.getInt32(0, true);
    const frames = bytes[4];
    const fixedLen = view.getInt32(5, true);
    if (
      fixedCnt > 0 && fixedCnt < 50000 &&
      frames > 0 && frames <= 64 &&
      fixedLen > 0 && fixedLen < 20_000_000 &&
      bytes[9] === 0x89 && bytes[10] === 0x50 && bytes[11] === 0x4E && bytes[12] === 0x47
    ) {
      isVarInt = false;
    }
  }

  function readInt32Auto() {
    if (!isVarInt) {
      const val = view.getInt32(pos, true);
      pos += 4;
      return val;
    }
    let num = 0;
    let shift = 0;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      num |= (b & 0x7f) << shift;
      if (b < 128) {
        const u = num >>> 0;
        return ((u >>> 1) ^ -(u & 1)) | 0;
      }
      shift += 7;
    }
    throw new Error('Malformed VarInt in Atlas');
  }

  const count = readInt32Auto();
  const sprites = new Array(count);
  const urlMap = new Map();

  for (let i = 0; i < count; i++) {
    if (pos >= bytes.length) break;
    const frameCount = bytes[pos++];
    const frames = new Array(frameCount);
    sprites[i] = frames;

    const name = i < indexNames.length ? indexNames[i] : `Sprite_${i}`;
    for (let f = 0; f < frameCount; f++) {
      const lengthOrRef = readInt32Auto();
      if (lengthOrRef < 0) {
        const targetSprite = -lengthOrRef - 1;
        const targetFrame = bytes[pos++];
        if (targetSprite >= 0 && targetSprite < i && sprites[targetSprite] && targetFrame < sprites[targetSprite].length) {
          frames[f] = sprites[targetSprite][targetFrame];
        }
      } else {
        const pngSlice = bytes.subarray(pos, pos + lengthOrRef);
        pos += lengthOrRef;
        frames[f] = pngSlice;
      }
    }

    if (frames.length > 0 && frames[0]) {
      const blob = new Blob([frames[0]], { type: 'image/png' });
      const blobUrl = URL.createObjectURL(blob);
      const lower = name.trim().toLowerCase();
      urlMap.set(lower, blobUrl);
      const clean = lower.replace(/['’]/g, '').replace(/_/g, ' ').trim();
      urlMap.set(clean, blobUrl);
    }
  }

  return urlMap;
}

async function ensureTilesetLoaded(tileset) {
  let set = (tileset || 'sonyvanda').trim().toLowerCase();
  if (!['sonyvanda', 'classic', 'geoduck'].includes(set)) {
    set = 'sonyvanda';
  }
  if (tileBlobMaps.has(set)) return tileBlobMaps.get(set);
  if (atlasLoadingPromises.has(set)) return atlasLoadingPromises.get(set);

  const p = (async () => {
    if (atlasIndexNames.length === 0) {
      const idxRes = await cachedFetch(resolveAsset('assets/Atlas.Index'));
      if (!idxRes.ok) throw new Error(`Failed to fetch Atlas.Index (${idxRes.status})`);
      const idxText = await idxRes.text();
      atlasIndexNames = idxText.split(/\r?\n/);
    }
    const atlasRes = await cachedFetch(resolveAsset(`assets/${set}.Atlas`));
    if (!atlasRes.ok) throw new Error(`Failed to fetch ${set}.Atlas (${atlasRes.status})`);
    const buf = await atlasRes.arrayBuffer();
    const map = parseAtlasBinary(buf, atlasIndexNames);
    tileBlobMaps.set(set, map);
    return map;
  })();

  atlasLoadingPromises.set(set, p);
  try {
    return await p;
  } finally {
    atlasLoadingPromises.delete(set);
  }
}

function resolveTileUrl(glyphName, tileset) {
  if (!glyphName) return '';
  let set = (tileset || localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda').trim().toLowerCase();
  if (!['sonyvanda', 'classic', 'geoduck'].includes(set)) set = 'sonyvanda';

  const key = glyphName.trim().toLowerCase();
  const cleanKey = key.replace(/['’]/g, '').replace(/_/g, ' ').trim();

  const map = tileBlobMaps.get(set) || tileBlobMaps.get('sonyvanda');
  if (map) {
    return map.get(key) || map.get(cleanKey) || '';
  }
  return '';
}

window.__pathosResolveTileUrl = resolveTileUrl;

function computeSmartDefaultThreads(cores) {
  if (cores <= 2) return cores;
  if (cores <= 8) return cores - 1;
  if (cores <= 16) return cores - 2;
  return Math.max(1, Math.round(cores * 0.75));
}

function jsonResponse(obj, status = 200) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function adaptWebModeUI() {
  // Hide desktop-only folder browse button & absurd tileset (not bundled for fast static loading)
  const browseBtn = document.getElementById('btn-settings-browse');
  if (browseBtn) browseBtn.style.display = 'none';
  const pathInput = document.getElementById('settings-path-input');
  if (pathInput) {
    pathInput.readOnly = true;
    pathInput.classList.add('opacity-70');
  }
  const absurdRadio = document.querySelector('input[name="settings-tileset"][value="absurd"]');
  if (absurdRadio) {
    const label = absurdRadio.closest('label');
    if (label) label.style.display = 'none';
  }
  const absurdOption = document.querySelector('#map-tileset-select option[value="absurd"]');
  if (absurdOption) absurdOption.remove();

  // Update badge to show WebAssembly mode
  const badge = document.querySelector('header span.rounded-full');
  if (badge && badge.textContent.includes('WebGUI')) {
    badge.textContent = 'WebWasm v1.0';
  }
}

function buildCriteriaFromQuery(params) {
  const criteria = {
    matchMode: params.get('matchMode') || 'all',
    rules: [],
    maxSearchCount: Math.min(50000, Math.max(1, parseInt(params.get('max') || '100', 10) || 100)),
    seedPrefix: params.get('prefix') || '#'
  };

  const rawRules = (params.get('rules') || '').trim();
  if (rawRules) {
    try {
      const parsed = JSON.parse(rawRules);
      criteria.rules = Array.isArray(parsed) ? parsed : [parsed];
    } catch {}
  }

  const intParam = (k) => {
    const v = params.get(k);
    if (v === null || v === '') return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  };

  if (params.get('artifact')) criteria.requiredArtifact = params.get('artifact');
  if (intParam('level') !== null) criteria.requiredLevel = intParam('level');
  if (params.get('site')) criteria.requiredSite = params.get('site');
  if (params.get('allowCarried') !== null) criteria.requiredArtifactAllowCarried = params.get('allowCarried') === 'true';
  if (intParam('minArtifacts') !== null) criteria.minArtifacts = intParam('minArtifacts');
  if (params.get('minetown')) criteria.minetownState = params.get('minetown');
  if (params.get('elf')) criteria.elfKingdomState = params.get('elf');
  if (intParam('minShops') !== null) criteria.minShops = intParam('minShops');
  if (params.get('shopType')) criteria.requiredShop = params.get('shopType');
  if (intParam('shopMaxLevel') !== null) criteria.requiredShopMaxLevel = intParam('shopMaxLevel');
  else if (intParam('shopLevel') !== null) criteria.requiredShopMaxLevel = intParam('shopLevel');
  if (params.get('shopSite')) criteria.requiredShopSite = params.get('shopSite');
  if (params.get('sokobanPrize')) criteria.requiredSokobanPrize = params.get('sokobanPrize');
  if (intParam('sokobanLevel') !== null) criteria.requiredSokobanLevel = intParam('sokobanLevel');
  if (intParam('start') !== null) criteria.startSeedNumber = intParam('start');

  return criteria;
}

function terminateAllWorkers() {
  for (const w of activeWorkers) {
    try { w.terminate(); } catch {}
  }
  activeWorkers = [];
}

function startFilterStream(apiUrl, emit, fail) {
  terminateAllWorkers();

  const params = apiUrl.searchParams;
  const criteria = buildCriteriaFromQuery(params);
  const hwCores = Math.max(1, navigator.hardwareConcurrency || 4);
  const requestedThreads = parseInt(params.get('threads') || params.get('workers') || '', 10) || computeSmartDefaultThreads(hwCores);
  const workerCount = Math.max(1, Math.min(requestedThreads, hwCores, criteria.maxSearchCount));

  const startSeed = criteria.startSeedNumber !== undefined && criteria.startSeedNumber !== null
    ? criteria.startSeedNumber
    : (Math.floor(Math.random() * 0x7ffffff0) + 1);
  const totalCount = criteria.maxSearchCount;
  const prefix = criteria.seedPrefix || '#';
  const criteriaJson = JSON.stringify(criteria);
  const tileset = localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda';
  const language = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

  let cancelled = false;
  let nextOffset = 0;
  let testedTotal = 0;
  let matchedTotal = 0;
  let lastSeedSeen = '--';
  let doneWorkers = 0;
  let readyWorkers = 0;
  let lastProgressEmit = 0;
  const startTime = performance.now();
  const steadyBatchSize = totalCount <= 60 ? 2 : 4;

  const workerUrl = resolveAsset('js/seed-worker.js');
  const dotnetUrl = resolveAsset('_framework/dotnet.js');

  function dispatchNext(worker, firstBatch = false) {
    if (cancelled) return;
    if (nextOffset >= totalCount) {
      worker.postMessage({ type: 'finish' });
      return;
    }
    const desired = firstBatch ? 1 : steadyBatchSize;
    const count = Math.min(desired, totalCount - nextOffset);
    const batchStart = (startSeed + nextOffset) | 0;
    nextOffset += count;
    worker.postMessage({ type: 'runBatch', prefix, startNum: batchStart, count });
  }

  function finishIfAllDone() {
    if (cancelled) return;
    doneWorkers++;
    if (doneWorkers >= workerCount) {
      const elapsedMs = Math.max(1, Math.round(performance.now() - startTime));
      const speed = Math.round((testedTotal / (elapsedMs / 1000)) * 10) / 10;
      terminateAllWorkers();
      emit({
        type: 'done',
        totalTested: testedTotal,
        totalMatches: matchedTotal,
        elapsedMs,
        speed,
        threads: workerCount
      });
    }
  }

  for (let i = 0; i < workerCount; i++) {
    const worker = new Worker(workerUrl, { type: 'module' });
    activeWorkers.push(worker);

    worker.onmessage = (ev) => {
      if (cancelled) return;
      const msg = ev.data;
      if (msg.type === 'ready') {
        readyWorkers++;
        dispatchNext(worker, true);
      } else if (msg.type === 'batchResult') {
        testedTotal += msg.tested;
        if (msg.lastSeed) lastSeedSeen = msg.lastSeed;
        if (Array.isArray(msg.matches)) {
          for (const report of msg.matches) {
            matchedTotal++;
            emit({ type: 'match', report });
          }
        }
        const now = performance.now();
        if (testedTotal >= totalCount || now - lastProgressEmit >= 80) {
          lastProgressEmit = now;
          const elapsedMs = Math.max(1, Math.round(now - startTime));
          const speed = Math.round((testedTotal / (elapsedMs / 1000)) * 10) / 10;
          emit({
            type: 'progress',
            tested: testedTotal,
            currentSeed: lastSeedSeen,
            matched: matchedTotal,
            speed,
            elapsedMs,
            threads: workerCount
          });
        }
        dispatchNext(worker, false);
      } else if (msg.type === 'finished') {
        finishIfAllDone();
      } else if (msg.type === 'error') {
        console.error(`[worker #${i}] Seed worker error:`, msg.error);
        finishIfAllDone();
      }
    };

    worker.onerror = (err) => {
      console.error(`[worker #${i}] Worker runtime error:`, err && err.message ? err.message : err);
      if (!cancelled) {
        finishIfAllDone();
      }
    };

    worker.postMessage({
      type: 'init',
      codexBytes: codexBytesCache,
      dictText: dictTextCache,
      criteriaJson,
      tileset,
      language
    });
  }

  return function cancel() {
    cancelled = true;
    terminateAllWorkers();
  };
}

async function handleApiFetch(apiUrl, init) {
  const path = apiUrl.pathname;
  const qs = apiUrl.searchParams;

  if (path === '/api/settings') {
    const tileset = localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda';
    const language = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';
    return jsonResponse({
      isConfigured: true,
      currentPath: isEnLang() ? 'WebAssembly (In-Browser Engine)' : 'WebAssembly (浏览器内置引擎)',
      gameVersion,
      candidates: [],
      tileset,
      language
    });
  }

  if (path === '/api/settings/save') {
    let body = {};
    try {
      body = init && init.body ? JSON.parse(init.body) : {};
    } catch {}
    let tileset = (body.tileset || localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda').toLowerCase();
    if (!['sonyvanda', 'classic', 'geoduck'].includes(tileset)) tileset = 'sonyvanda';
    const language = body.language || localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

    localStorage.setItem(STORAGE_TILESET_KEY, tileset);
    localStorage.setItem(STORAGE_LANG_KEY, language);
    wasmExports.SetSettings(tileset, language);
    await ensureTilesetLoaded(tileset);

    return jsonResponse({
      success: true,
      path: isEnLang() ? 'WebAssembly (In-Browser Engine)' : 'WebAssembly (浏览器内置引擎)',
      version: gameVersion,
      tileset,
      language
    });
  }

  if (path === '/api/settings/browse') {
    return jsonResponse({ success: false, cancelled: true });
  }

  if (path === '/api/suggestions') {
    const hwCores = Math.max(1, navigator.hardwareConcurrency || 4);
    const defaultThreads = computeSmartDefaultThreads(hwCores);
    const json = wasmExports.GetSuggestions(hwCores, defaultThreads);
    return jsonResponse(json);
  }

  if (path === '/api/analyze') {
    const seed = qs.get('seed') || 'test1234';
    const json = wasmExports.Analyze(seed);
    return jsonResponse(json);
  }

  if (path === '/api/map/catalog') {
    const seed = qs.get('seed') || 'test1234';
    const json = wasmExports.GetMapCatalog(seed);
    return jsonResponse(json);
  }

  if (path === '/api/map/data') {
    const seed = qs.get('seed') || 'test1234';
    const mapId = qs.get('map') || 'map_0';
    const json = wasmExports.GetMapData(seed, mapId);
    if (!json) {
      return jsonResponse({ error: 'Map not found' }, 404);
    }
    return jsonResponse(json);
  }

  return jsonResponse({ error: `Unsupported web API endpoint: ${path}` }, 404);
}

function handleExportMarkdown(apiUrl) {
  const seed = apiUrl.searchParams.get('seed') || 'test1234';
  const md = wasmExports.ExportMarkdown(seed);
  const blob = new Blob([md], { type: 'text/markdown; charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Pathos_Seed_${seed.replace(/^#/, '')}.md`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

async function bootstrap() {
  try {
    setLoadingBanner('正在加载 .NET 10 WebAssembly 地牢引擎与资源...', 'Loading .NET 10 WebAssembly engine & assets...', 'loading');

    const savedTileset = localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda';
    const savedLang = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

    const [{ dotnet }, codexRes, dictRes] = await Promise.all([
      import(resolveAsset('_framework/dotnet.js')),
      cachedFetch(resolveAsset('assets/Pathos.Codex')),
      cachedFetch(resolveAsset('assets/zh-Simplified.Dictionary'))
    ]);

    if (!codexRes.ok) throw new Error(`Failed to load Pathos.Codex (HTTP ${codexRes.status})`);
    codexBytesCache = new Uint8Array(await codexRes.arrayBuffer());
    dictTextCache = dictRes.ok ? await dictRes.text() : '';

    // Preload default tileset atlas in parallel with .NET runtime creation
    const atlasPromise = ensureTilesetLoaded(savedTileset).catch((err) => {
      console.warn('Default tileset load warning:', err);
    });

    const { getAssemblyExports, getConfig } = await dotnet.create();
    const config = getConfig();
    const exports = await getAssemblyExports(config.mainAssemblyName);
    wasmExports = exports.PathosSeedFinder.WebWasm.WasmBridge;

    const initInfo = JSON.parse(wasmExports.Init(codexBytesCache, dictTextCache));
    gameVersion = initInfo.gameVersion || 'WebAssembly';
    wasmExports.SetSettings(savedTileset, savedLang);

    await atlasPromise;

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', adaptWebModeUI, { once: true });
    } else {
      adaptWebModeUI();
    }

    window.__resolvePathosWasm({
      handleApiFetch,
      handleExportMarkdown,
      startFilterStream,
      ensureTileset: ensureTilesetLoaded
    });

    setLoadingBanner(`引擎就绪 (${gameVersion})`, `Engine ready (${gameVersion})`, 'done');
  } catch (err) {
    console.error('[Pathos WASM Bootstrap Error]', err);
    setLoadingBanner(`引擎加载失败: ${err.message}`, `Engine failed to load: ${err.message}`, 'error');
    if (typeof window.__rejectPathosWasm === 'function') {
      window.__rejectPathosWasm(err);
    }
  }
}

bootstrap();
