// Module Web Worker running an isolated .NET 10 AOT WebAssembly instance in a persistent reusable pool.
import { dotnet } from '../_framework/dotnet.js';

let wasmBridge = null;
let runtimePromise = null;
let initialized = false;
let activeCriteriaJson = '';

async function ensureRuntime() {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    const { getAssemblyExports, getConfig } = await dotnet
      .withDiagnosticTracing(false)
      .create();
    const config = getConfig();
    const exports = await getAssemblyExports(config.mainAssemblyName);
    wasmBridge = exports.PathosSeedFinder.WebWasm.WasmBridge;
  })();
  return runtimePromise;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || !msg.type) return;

  try {
    if (msg.type === 'init') {
      await ensureRuntime();
      if (!initialized) {
        const bytes = msg.codexBytes instanceof Uint8Array
          ? msg.codexBytes
          : new Uint8Array(msg.codexBytes);
        const initRes = JSON.parse(wasmBridge.Init(bytes, msg.dictText || ''));
        if (!initRes || !initRes.ok) {
          throw new Error((initRes && initRes.error) || 'Worker Init failed');
        }
        initialized = true;
      }
      wasmBridge.SetSettings(msg.tileset || 'sonyvanda', msg.language || 'zh');
      if (msg.criteriaJson && msg.criteriaJson !== activeCriteriaJson) {
        wasmBridge.PrepareFilter(msg.criteriaJson);
        activeCriteriaJson = msg.criteriaJson;
      }
      self.postMessage({ type: 'ready', jobId: msg.jobId || 0 });
    } else if (msg.type === 'prepareJob') {
      await ensureRuntime();
      wasmBridge.SetSettings(msg.tileset || 'sonyvanda', msg.language || 'zh');
      if (msg.criteriaJson !== activeCriteriaJson) {
        wasmBridge.PrepareFilter(msg.criteriaJson);
        activeCriteriaJson = msg.criteriaJson;
      }
      self.postMessage({ type: 'jobReady', jobId: msg.jobId });
    } else if (msg.type === 'runBatch') {
      const rawJson = wasmBridge.TestSeedBatch(msg.prefix, msg.startNum, msg.count);
      const result = JSON.parse(rawJson);
      self.postMessage({
        type: 'batchResult',
        jobId: msg.jobId,
        tested: result.tested,
        lastSeed: result.lastSeed,
        matches: result.matches
      });
    } else if (msg.type === 'setSettings') {
      if (wasmBridge && initialized) {
        wasmBridge.SetSettings(msg.tileset || 'sonyvanda', msg.language || 'zh');
      }
    }
  } catch (err) {
    const errText = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
    console.error('[seed-worker] error:', errText);
    self.postMessage({
      type: 'error',
      jobId: msg.jobId || 0,
      error: errText
    });
  }
};
