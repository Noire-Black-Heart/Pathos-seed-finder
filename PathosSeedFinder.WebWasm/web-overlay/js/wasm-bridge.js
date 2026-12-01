// .NET 10 WebAssembly bridge for Pathos Seed Finder (Multi-Version + Chunked Atlas Lazy Loading)
const BASE_URL = new URL('../', import.meta.url);
const origFetch = window.__pathosOrigFetch || window.fetch.bind(window);

const STORAGE_TILESET_KEY = 'pathos_web_tileset';
const STORAGE_LANG_KEY = 'pathos_seed_finder_lang';
const STORAGE_VERSION_KEY = 'pathos_web_version';
const PENDING_SEED_KEY = 'pathos_web_pending_seed';
const FALLBACK_NOTICE_KEY = 'pathos_web_fallback_notice';
const ASSET_CACHE_NAME = 'pathos-seed-finder-assets-v3';

const tileBlobMaps = new Map(); // tileset -> Map<lowerName, blobUrl>
const atlasLoadingPromises = new Map();
let atlasManifest = null;
let versionsManifest = null;
let activeVersion = null;
let atlasIndexNames = [];
let codexBytesCache = null;
let dictTextCache = '';
let gameVersion = 'WebAssembly';
let wasmExports = null;
const workerPool = []; // Persistent reusable slots: { worker, readyPromise, ready }
let currentJobId = 0;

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
    banner.style.borderColor = 'rgba(16,185,129,0.5)';
    banner.innerHTML = `<span style="color:#10b981;">✅</span><span>${msg}</span>`;
    setTimeout(() => {
      if (banner && banner.parentNode) banner.remove();
    }, 2200);
  } else if (state === 'error') {
    banner.style.borderColor = 'rgba(239,68,68,0.6)';
    banner.innerHTML = `<span style="color:#ef4444;">❌</span><span>${msg}</span>`;
  } else {
    banner.style.borderColor = 'rgba(245,158,11,0.5)';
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

function getAvailableTilesets() {
  if (atlasManifest && atlasManifest.tilesets) {
    return Object.keys(atlasManifest.tilesets);
  }
  return ['sonyvanda', 'classic', 'geoduck', 'absurd'];
}

function normalizeTileset(tileset) {
  const available = getAvailableTilesets();
  const set = (tileset || 'sonyvanda').trim().toLowerCase();
  if (available.includes(set)) return set;
  return available.includes('sonyvanda') ? 'sonyvanda' : (available[0] || 'sonyvanda');
}

async function fetchAtlasBuffer(set) {
  const entry = atlasManifest && atlasManifest.tilesets && atlasManifest.tilesets[set];
  if (entry && Array.isArray(entry.parts) && entry.parts.length > 0) {
    const sizeMb = entry.size ? ` (${(entry.size / (1024 * 1024)).toFixed(1)} MB)` : '';
    setLoadingBanner(
      `正在按需加载 ${set.toUpperCase()} 高清贴图包${sizeMb}...`,
      `Loading ${set.toUpperCase()} tileset${sizeMb}...`,
      'loading'
    );
    const partBuffers = await Promise.all(
      entry.parts.map(async (partName) => {
        const res = await cachedFetch(resolveAsset(`assets/${partName}`));
        if (!res.ok) throw new Error(`Failed to fetch ${partName} (HTTP ${res.status})`);
        return new Uint8Array(await res.arrayBuffer());
      })
    );
    const totalLen = partBuffers.reduce((acc, b) => acc + b.byteLength, 0);
    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const part of partBuffers) {
      combined.set(part, offset);
      offset += part.byteLength;
    }
    return combined.buffer;
  }

  const fileName = (entry && entry.file) || `${set}.Atlas`;
  const atlasRes = await cachedFetch(resolveAsset(`assets/${fileName}`));
  if (!atlasRes.ok) throw new Error(`Failed to fetch ${fileName} (HTTP ${atlasRes.status})`);
  return atlasRes.arrayBuffer();
}

async function ensureTilesetLoaded(tileset) {
  const set = normalizeTileset(tileset);
  if (tileBlobMaps.has(set)) return tileBlobMaps.get(set);
  if (atlasLoadingPromises.has(set)) return atlasLoadingPromises.get(set);

  const isChunked = Boolean(atlasManifest?.tilesets?.[set]?.parts);

  const p = (async () => {
    if (atlasIndexNames.length === 0) {
      const idxFile = (atlasManifest && atlasManifest.indexFile) || 'Atlas.Index';
      const idxRes = await cachedFetch(resolveAsset(`assets/${idxFile}`));
      if (!idxRes.ok) throw new Error(`Failed to fetch ${idxFile} (${idxRes.status})`);
      const idxText = await idxRes.text();
      atlasIndexNames = idxText.split(/\r?\n/);
    }
    const buf = await fetchAtlasBuffer(set);
    const map = parseAtlasBinary(buf, atlasIndexNames);
    tileBlobMaps.set(set, map);
    if (isChunked) {
      setLoadingBanner(
        `${set.toUpperCase()} 高清贴图包加载完成！`,
        `${set.toUpperCase()} tileset ready!`,
        'done'
      );
    }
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
  const set = normalizeTileset(tileset || localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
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

function getDeviceConcurrencyProfile() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isMobileUA = Boolean(navigator.userAgentData && navigator.userAgentData.mobile)
    || /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(ua)
    || ((navigator.maxTouchPoints || 0) > 1 && Math.min(screen.width || 1920, screen.height || 1080) <= 900);
  const deviceMem = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
  const isLowMemory = deviceMem !== null && deviceMem <= 4;
  const hwCores = Math.max(1, navigator.hardwareConcurrency || 4);

  if (isIOS) {
    // iOS WebKit has tight per-tab RAM limits: default to safe 1-thread (+0 MB extra RAM),
    // while allowing manual 2-thread selection on newer high-RAM iPhones/iPads.
    return { isMobile: true, maxSafeCores: Math.min(2, hwCores), defaultThreads: 1, allowPrewarm: false };
  }
  if (isMobileUA || isLowMemory) {
    // Android / low-RAM devices: default to 1-thread (+0 MB extra RAM), allow optional 2 threads on high-RAM phones.
    const maxMobile = isLowMemory ? 1 : Math.min(2, hwCores);
    return { isMobile: true, maxSafeCores: maxMobile, defaultThreads: 1, allowPrewarm: false };
  }

  // Desktop: full multi-core performance, capped at 16 workers to stay safely inside browser tab heap limits.
  const maxDesktop = Math.min(hwCores, 16);
  return {
    isMobile: false,
    maxSafeCores: maxDesktop,
    defaultThreads: computeSmartDefaultThreads(maxDesktop),
    allowPrewarm: true
  };
}

function jsonResponse(obj, status = 200) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function formatActiveVersionLabel(shortMode = false) {
  if (!activeVersion) return gameVersion;
  const en = isEnLang();
  const base = shortMode
    ? (en ? (activeVersion.shortEn || activeVersion.id) : (activeVersion.shortZh || activeVersion.id))
    : (en ? (activeVersion.labelEn || activeVersion.id) : (activeVersion.labelZh || activeVersion.id));
  const dateSuffix = activeVersion.buildDate ? ` (${activeVersion.buildDate})` : '';
  return `${base}${dateSuffix}`;
}

function renderWebVersionPicker() {
  const candidatesBox = document.getElementById('settings-candidates-box');
  const pathInput = document.getElementById('settings-path-input');
  const manualBox = pathInput ? pathInput.closest('div.space-y-2') : null;
  if (manualBox) manualBox.style.display = 'none';

  const versions = (versionsManifest && versionsManifest.versions) || [];
  if (!candidatesBox || versions.length === 0) return;

  const en = isEnLang();
  const currentId = activeVersion ? activeVersion.id : versions[0].id;
  const titleText = en
    ? '🌐 Built-in Official Game Engine Version (Switch & Reload)'
    : '🌐 内置官方游戏引擎版本 (选择后点击保存生效)';

  candidatesBox.innerHTML = `
    <label class="block text-xs font-semibold text-slate-400 uppercase flex items-center justify-between">
      <span>${titleText}</span>
      <span class="text-[11px] text-emerald-400 normal-case">${versions.length} ${en ? 'version(s)' : '个可用版本'}</span>
    </label>
    <div id="web-version-options" class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      ${versions.map((v) => {
        const selected = v.id === currentId;
        const icon = v.id === 'china' ? '🇨🇳' : '🌐';
        const label = en ? v.labelEn : v.labelZh;
        const dateBadge = v.buildDate || (en ? 'Built-in' : '内置版本');
        const activeTag = selected
          ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">${en ? 'Active' : '当前'}</span>`
          : '';
        return `
          <label class="web-version-card flex flex-col gap-1 p-3 rounded-xl border ${selected ? 'border-amber-500 bg-amber-500/10' : 'border-surface-700 bg-surface-950/60 hover:border-brand-500'} cursor-pointer transition select-none">
            <input type="radio" name="web-engine-version" value="${v.id}" ${selected ? 'checked' : ''} class="sr-only">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-slate-100">${icon} ${label}</span>
              ${activeTag}
            </div>
            <div class="text-[11px] text-slate-400 font-mono">Build: ${dateBadge}</div>
          </label>
        `;
      }).join('')}
    </div>
    <p class="text-[11px] text-slate-500">
      ${en
        ? 'Tip: Different official PC releases (Global vs China Mainland) may have slightly different dungeon RNG or Codex data. Switching versions will reload the browser engine.'
        : '提示：官方国际 PC 版与中国大陆 PC 版发布时间不同步，地牢生成与数据可能存在差异；切换版本后页面会自动重新加载对应引擎。'}
    </p>
  `;

  candidatesBox.querySelectorAll('input[name="web-engine-version"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      candidatesBox.querySelectorAll('.web-version-card').forEach((card) => {
        const input = card.querySelector('input');
        if (input && input.checked) {
          card.classList.remove('border-surface-700', 'bg-surface-950/60');
          card.classList.add('border-amber-500', 'bg-amber-500/10');
        } else {
          card.classList.remove('border-amber-500', 'bg-amber-500/10');
          card.classList.add('border-surface-700', 'bg-surface-950/60');
        }
      });
    });
  });
}

function adaptWebModeUI() {
  const availableTilesets = getAvailableTilesets();
  for (const name of ['sonyvanda', 'classic', 'geoduck', 'absurd']) {
    const isAvail = availableTilesets.includes(name);
    const radio = document.querySelector(`input[name="settings-tileset"][value="${name}"]`);
    if (radio) {
      const label = radio.closest('label');
      if (label) label.style.display = isAvail ? '' : 'none';
    }
    const opt = document.querySelector(`#map-tileset-select option[value="${name}"]`);
    if (opt && !isAvail) opt.remove();
  }

  const badge = document.querySelector('header span.rounded-full');
  if (badge && badge.textContent.includes('WebGUI')) {
    badge.textContent = 'WebWasm AOT';
  }

  // Gently pre-warm workers on desktop only when user switches to Find / Roll tab
  const findTabBtn = document.getElementById('tab-find-btn');
  if (findTabBtn) {
    findTabBtn.addEventListener('click', () => {
      const profile = getDeviceConcurrencyProfile();
      if (!profile.allowPrewarm) return;
      const threadsInput = document.getElementById('filter-threads');
      const count = threadsInput ? parseInt(threadsInput.value, 10) || profile.defaultThreads : profile.defaultThreads;
      if (count > 1) {
        prewarmWorkerPool(Math.min(count, profile.maxSafeCores));
      }
    });
  }

  const subtitle = document.querySelector('#settings-modal p[data-i18n="settings.subtitle"]');
  if (subtitle) {
    subtitle.textContent = isEnLang()
      ? 'Switch built-in official game engine versions, tileset packs, and interface language'
      : '切换内置官方游戏引擎版本、高清贴图包与界面语言';
  }

  renderWebVersionPicker();

  // Restore seed across version-switch reload if present
  const pendingSeed = sessionStorage.getItem(PENDING_SEED_KEY);
  if (pendingSeed) {
    sessionStorage.removeItem(PENDING_SEED_KEY);
    const seedInput = document.getElementById('seed-input');
    if (seedInput) {
      seedInput.value = pendingSeed;
    }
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

function getVersionWorkerUrl() {
  const versionBase = activeVersion ? activeVersion.basePath : '';
  return resolveAsset(versionBase ? `${versionBase}seed-worker.js` : 'js/seed-worker.js');
}

function createWorkerSlot() {
  const worker = new Worker(getVersionWorkerUrl(), { type: 'module' });
  const slot = { worker, ready: false, readyPromise: null };
  const tileset = normalizeTileset(localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
  const language = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

  slot.readyPromise = new Promise((resolve, reject) => {
    const onInitMsg = (ev) => {
      const d = ev.data;
      if (!d) return;
      if (d.type === 'ready') {
        worker.removeEventListener('message', onInitMsg);
        worker.removeEventListener('error', onInitErr);
        slot.ready = true;
        resolve(slot);
      } else if (d.type === 'error') {
        worker.removeEventListener('message', onInitMsg);
        worker.removeEventListener('error', onInitErr);
        reject(new Error(d.error || 'Worker init failed'));
      }
    };
    const onInitErr = (err) => {
      worker.removeEventListener('message', onInitMsg);
      worker.removeEventListener('error', onInitErr);
      reject(err);
    };
    worker.addEventListener('message', onInitMsg);
    worker.addEventListener('error', onInitErr);
    worker.postMessage({
      type: 'init',
      codexBytes: codexBytesCache,
      dictText: dictTextCache,
      tileset,
      language
    });
  });

  return slot;
}

function acquireWorkerSlots(needed) {
  const count = Math.max(1, needed);
  while (workerPool.length < count) {
    workerPool.push(createWorkerSlot());
  }
  return workerPool.slice(0, count);
}

function prewarmWorkerPool(targetCount) {
  if (!codexBytesCache || typeof Worker === 'undefined') return;
  const hwCores = Math.max(1, navigator.hardwareConcurrency || 4);
  const count = Math.max(1, Math.min(targetCount || computeSmartDefaultThreads(hwCores), hwCores));
  acquireWorkerSlots(count);
}

function syncSettingsToWorkers(tileset, language) {
  for (const slot of workerPool) {
    if (slot.ready) {
      try {
        slot.worker.postMessage({ type: 'setSettings', tileset, language });
      } catch {}
    }
  }
}

function startFilterStream(apiUrl, emit, fail) {
  const jobId = ++currentJobId;

  const params = apiUrl.searchParams;
  const criteria = buildCriteriaFromQuery(params);
  const profile = getDeviceConcurrencyProfile();
  const requestedThreads = parseInt(params.get('threads') || params.get('workers') || '', 10) || profile.defaultThreads;
  const workerCount = Math.max(1, Math.min(requestedThreads, profile.maxSafeCores, criteria.maxSearchCount));

  const startSeed = criteria.startSeedNumber !== undefined && criteria.startSeedNumber !== null
    ? criteria.startSeedNumber
    : (Math.floor(Math.random() * 0x7ffffff0) + 1);
  const totalCount = criteria.maxSearchCount;
  const prefix = criteria.seedPrefix || '#';
  const criteriaJson = JSON.stringify(criteria);
  const tileset = normalizeTileset(localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
  const language = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

  let cancelled = false;

  // Zero-extra-RAM single-thread mode (default on mobile / iOS):
  // Reuses the already-loaded main-thread AOT runtime instead of spawning a second ~200 MB Worker.
  if (workerCount === 1) {
    (async () => {
      try {
        wasmExports.SetSettings(tileset, language);
        wasmExports.PrepareFilter(criteriaJson);

        let testedTotal = 0;
        let matchedTotal = 0;
        let lastSeedSeen = '--';
        let lastProgressEmit = 0;
        const searchClockStart = performance.now();

        for (let offset = 0; offset < totalCount; offset++) {
          if (cancelled || jobId !== currentJobId) return;

          const seedNum = (startSeed + offset) | 0;
          const rawJson = wasmExports.TestSeedBatch(prefix, seedNum, 1);
          const res = JSON.parse(rawJson);

          testedTotal += res.tested;
          if (res.lastSeed) lastSeedSeen = res.lastSeed;
          if (Array.isArray(res.matches)) {
            for (const report of res.matches) {
              matchedTotal++;
              emit({ type: 'match', report });
            }
          }

          const now = performance.now();
          if (testedTotal >= totalCount || now - lastProgressEmit >= 80) {
            lastProgressEmit = now;
            const elapsedMs = Math.max(1, Math.round(now - searchClockStart));
            const speed = Math.round((testedTotal / (elapsedMs / 1000)) * 10) / 10;
            emit({
              type: 'progress',
              tested: testedTotal,
              currentSeed: lastSeedSeen,
              matched: matchedTotal,
              speed,
              elapsedMs,
              threads: 1
            });
          }

          // Yield back to the browser event loop so progress UI & Stop button stay responsive
          await new Promise((r) => setTimeout(r, 0));
        }

        if (cancelled || jobId !== currentJobId) return;
        const elapsedMs = Math.max(1, Math.round(performance.now() - searchClockStart));
        const speed = Math.round((testedTotal / (elapsedMs / 1000)) * 10) / 10;
        emit({
          type: 'done',
          totalTested: testedTotal,
          totalMatches: matchedTotal,
          elapsedMs,
          speed,
          threads: 1
        });
      } catch (err) {
        if (!cancelled && jobId === currentJobId) {
          console.error('[single-thread filter] error:', err);
          fail(err);
        }
      }
    })();

    return function cancel() {
      cancelled = true;
      if (currentJobId === jobId) {
        currentJobId++;
      }
    };
  }

  let nextOffset = 0;
  let testedTotal = 0;
  let matchedTotal = 0;
  let lastSeedSeen = '--';
  let doneWorkers = 0;
  let lastProgressEmit = 0;
  let searchClockStart = 0;
  const steadyBatchSize = totalCount <= 60 ? 2 : (totalCount <= 500 ? 4 : 8);

  const slots = acquireWorkerSlots(workerCount);
  const listeners = [];

  function detachAll() {
    for (const { worker, onMsg, onErr } of listeners) {
      try { worker.removeEventListener('message', onMsg); } catch {}
      try { worker.removeEventListener('error', onErr); } catch {}
    }
    listeners.length = 0;
  }

  function dispatchNext(worker, firstBatch = false) {
    if (cancelled || jobId !== currentJobId) return false;
    if (nextOffset >= totalCount) {
      return false;
    }
    if (!searchClockStart) searchClockStart = performance.now();
    const desired = firstBatch ? 1 : steadyBatchSize;
    const count = Math.min(desired, totalCount - nextOffset);
    const batchStart = (startSeed + nextOffset) | 0;
    nextOffset += count;
    worker.postMessage({ type: 'runBatch', jobId, prefix, startNum: batchStart, count });
    return true;
  }

  function markWorkerDone() {
    if (cancelled || jobId !== currentJobId) return;
    doneWorkers++;
    if (doneWorkers >= workerCount) {
      detachAll();
      const elapsedMs = Math.max(1, Math.round(performance.now() - (searchClockStart || performance.now())));
      const speed = Math.round((testedTotal / (elapsedMs / 1000)) * 10) / 10;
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

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const worker = slot.worker;

    const onMsg = (ev) => {
      if (cancelled || jobId !== currentJobId) return;
      const msg = ev.data;
      if (!msg || msg.jobId !== jobId) return;

      if (msg.type === 'jobReady') {
        if (!dispatchNext(worker, true)) {
          markWorkerDone();
        }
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
          const elapsedMs = Math.max(1, Math.round(now - (searchClockStart || now)));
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
        if (!dispatchNext(worker, false)) {
          markWorkerDone();
        }
      } else if (msg.type === 'error') {
        console.error(`[worker #${i}] Seed worker error:`, msg.error);
        markWorkerDone();
      }
    };

    const onErr = (err) => {
      console.error(`[worker #${i}] Worker runtime error:`, err && err.message ? err.message : err);
      markWorkerDone();
    };

    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    listeners.push({ worker, onMsg, onErr });

    slot.readyPromise
      .then(() => {
        if (cancelled || jobId !== currentJobId) return;
        worker.postMessage({
          type: 'prepareJob',
          jobId,
          criteriaJson,
          tileset,
          language
        });
      })
      .catch((err) => {
        console.error(`[worker #${i}] Failed to boot:`, err);
        markWorkerDone();
      });
  }

  return function cancel() {
    cancelled = true;
    if (currentJobId === jobId) {
      currentJobId++;
    }
    detachAll();
    // Workers remain warm in workerPool and silently finish their tiny current batch;
    // their stale jobId responses are ignored so the next search starts in 0ms!
  };
}

async function handleApiFetch(apiUrl, init) {
  const path = apiUrl.pathname;
  const qs = apiUrl.searchParams;

  if (path === '/api/settings') {
    const tileset = normalizeTileset(localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
    const language = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';
    // Re-render version picker in case language toggled
    setTimeout(renderWebVersionPicker, 0);
    return jsonResponse({
      isConfigured: true,
      currentPath: formatActiveVersionLabel(false),
      gameVersion: formatActiveVersionLabel(true),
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
    const tileset = normalizeTileset(body.tileset || localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
    const language = body.language || localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

    localStorage.setItem(STORAGE_TILESET_KEY, tileset);
    localStorage.setItem(STORAGE_LANG_KEY, language);

    // Check if the user chose a different built-in game engine version
    const selectedVersionRadio = document.querySelector('input[name="web-engine-version"]:checked');
    const requestedVersionId = selectedVersionRadio ? selectedVersionRadio.value : (activeVersion ? activeVersion.id : '');
    if (requestedVersionId && activeVersion && requestedVersionId !== activeVersion.id) {
      localStorage.setItem(STORAGE_VERSION_KEY, requestedVersionId);
      const seedInput = document.getElementById('seed-input');
      if (seedInput && seedInput.value.trim()) {
        sessionStorage.setItem(PENDING_SEED_KEY, seedInput.value.trim());
      }
      setLoadingBanner('正在切换游戏引擎版本...', 'Switching game engine version...', 'loading');
      setTimeout(() => window.location.reload(), 150);
      return jsonResponse({
        success: true,
        path: formatActiveVersionLabel(false),
        version: formatActiveVersionLabel(true),
        tileset,
        language
      });
    }

    wasmExports.SetSettings(tileset, language);
    syncSettingsToWorkers(tileset, language);
    await ensureTilesetLoaded(tileset);
    setTimeout(renderWebVersionPicker, 0);

    return jsonResponse({
      success: true,
      path: formatActiveVersionLabel(false),
      version: formatActiveVersionLabel(true),
      tileset,
      language
    });
  }

  if (path === '/api/settings/browse') {
    return jsonResponse({ success: false, cancelled: true });
  }

  if (path === '/api/suggestions') {
    const profile = getDeviceConcurrencyProfile();
    const json = wasmExports.GetSuggestions(profile.maxSafeCores, profile.defaultThreads);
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

async function loadManifests() {
  const [atlasRes, versionsRes] = await Promise.all([
    origFetch(resolveAsset('assets/atlas-manifest.json')).catch(() => null),
    origFetch(resolveAsset('assets/versions-manifest.json')).catch(() => null)
  ]);

  if (atlasRes && atlasRes.ok) {
    try {
      atlasManifest = await atlasRes.json();
    } catch {}
  }

  if (versionsRes && versionsRes.ok) {
    try {
      versionsManifest = await versionsRes.json();
    } catch {}
  }

  if (versionsManifest && Array.isArray(versionsManifest.versions) && versionsManifest.versions.length > 0) {
    const savedId = localStorage.getItem(STORAGE_VERSION_KEY);
    activeVersion =
      versionsManifest.versions.find((v) => v.id === savedId) ||
      versionsManifest.versions.find((v) => v.id === versionsManifest.defaultVersion) ||
      versionsManifest.versions[0];
  } else {
    activeVersion = null;
  }
}

async function bootstrap() {
  try {
    await loadManifests();

    const versionNameZh = activeVersion ? `${activeVersion.shortZh}${activeVersion.buildDate ? ' ' + activeVersion.buildDate : ''}` : 'WebAssembly';
    const versionNameEn = activeVersion ? `${activeVersion.shortEn}${activeVersion.buildDate ? ' ' + activeVersion.buildDate : ''}` : 'WebAssembly';
    setLoadingBanner(
      `正在加载 .NET 10 地牢引擎 (${versionNameZh})...`,
      `Loading .NET 10 engine (${versionNameEn})...`,
      'loading'
    );

    const savedTileset = normalizeTileset(localStorage.getItem(STORAGE_TILESET_KEY) || 'sonyvanda');
    const savedLang = localStorage.getItem(STORAGE_LANG_KEY) || 'zh';

    const versionBase = activeVersion ? activeVersion.basePath : '';
    const dotnetUrl = resolveAsset(`${versionBase}_framework/dotnet.js`);
    const codexUrl = resolveAsset(`${versionBase}assets/Pathos.Codex`);
    const dictUrl = resolveAsset(`${versionBase}assets/zh-Simplified.Dictionary`);

    const [{ dotnet }, codexRes, dictRes] = await Promise.all([
      import(dotnetUrl),
      cachedFetch(codexUrl),
      cachedFetch(dictUrl)
    ]);

    if (!codexRes.ok) throw new Error(`Failed to load Pathos.Codex (HTTP ${codexRes.status})`);
    codexBytesCache = new Uint8Array(await codexRes.arrayBuffer());
    dictTextCache = dictRes.ok ? await dictRes.text() : '';

    const atlasPromise = ensureTilesetLoaded(savedTileset).catch((err) => {
      console.warn('Default tileset load warning:', err);
    });

    const { getAssemblyExports, getConfig } = await dotnet.create();
    const config = getConfig();
    const exports = await getAssemblyExports(config.mainAssemblyName);
    wasmExports = exports.PathosSeedFinder.WebWasm.WasmBridge;

    const initInfo = JSON.parse(wasmExports.Init(codexBytesCache, dictTextCache));
    if (!initInfo || !initInfo.ok) {
      throw new Error((initInfo && initInfo.error) || 'WASM Init failed');
    }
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

    const fallbackNotice = sessionStorage.getItem(FALLBACK_NOTICE_KEY);
    if (fallbackNotice) {
      sessionStorage.removeItem(FALLBACK_NOTICE_KEY);
      setLoadingBanner(fallbackNotice, fallbackNotice, 'error');
      setTimeout(() => {
        const b = document.getElementById('wasm-loading-banner');
        if (b) b.remove();
      }, 6500);
    } else {
      setLoadingBanner(
        `引擎就绪 (${formatActiveVersionLabel(true)})`,
        `Engine ready (${formatActiveVersionLabel(true)})`,
        'done'
      );
    }

    // On desktop only, pre-warm 2 background workers after initial analyze finishes so Find/Roll starts fast.
    // Skip pre-warming on mobile/low-RAM devices to avoid triggering browser tab OOM kills.
    const profile = getDeviceConcurrencyProfile();
    if (profile.allowPrewarm && profile.maxSafeCores > 1) {
      setTimeout(() => {
        prewarmWorkerPool(Math.min(2, profile.maxSafeCores));
      }, 1500);
    }
  } catch (err) {
    console.error('[Pathos WASM Bootstrap Error]', err);
    const errMsg = err && err.message ? err.message : String(err);

    // Never trap the user on a failing non-default engine version: reset to default and reload once.
    const defaultId = versionsManifest && versionsManifest.defaultVersion;
    if (activeVersion && defaultId && activeVersion.id !== defaultId) {
      localStorage.removeItem(STORAGE_VERSION_KEY);
      const notice = isEnLang()
        ? `Version "${activeVersion.labelEn}" failed (${errMsg}). Reverted to default version.`
        : `「${activeVersion.labelZh}」加载失败 (${errMsg})，已自动切回默认版本。`;
      sessionStorage.setItem(FALLBACK_NOTICE_KEY, notice);
      setLoadingBanner(notice, notice, 'error');
      setTimeout(() => window.location.reload(), 1200);
      return;
    }

    setLoadingBanner(`引擎加载失败: ${errMsg}`, `Engine failed to load: ${errMsg}`, 'error');
    if (typeof window.__rejectPathosWasm === 'function') {
      window.__rejectPathosWasm(err);
    }
  }
}

bootstrap();
