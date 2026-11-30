// Synchronous pre-bootstrap shim for GitHub Pages / WebAssembly mode.
// Must execute BEFORE i18n.js and app.js so initial /api/* calls are captured cleanly.
(function () {
  window.__pathosWebMode = true;
  window.__pathosOrigFetch = window.fetch.bind(window);
  window.__pathosOrigEventSource = window.EventSource;
  window.__pathosOrigOpen = window.open.bind(window);

  window.__pathosWasmReady = new Promise(function (resolve, reject) {
    window.__resolvePathosWasm = resolve;
    window.__rejectPathosWasm = reject;
  });

  function extractApiPath(input) {
    try {
      const raw = typeof input === 'string' ? input : (input && input.url) || '';
      if (!raw) return null;
      const u = new URL(raw, window.location.origin);
      if (u.origin === window.location.origin && u.pathname.startsWith('/api/')) {
        return u;
      }
      return null;
    } catch {
      return null;
    }
  }

  window.fetch = async function (input, init) {
    const apiUrl = extractApiPath(input);
    if (!apiUrl) {
      return window.__pathosOrigFetch(input, init);
    }
    const handler = await window.__pathosWasmReady;
    return handler.handleApiFetch(apiUrl, init);
  };

  window.open = function (url, target, features) {
    const apiUrl = extractApiPath(url);
    if (apiUrl && apiUrl.pathname === '/api/export-markdown') {
      window.__pathosWasmReady.then(function (handler) {
        handler.handleExportMarkdown(apiUrl);
      });
      return null;
    }
    return window.__pathosOrigOpen(url, target, features);
  };

  function WasmEventSource(url) {
    this.url = url;
    this.readyState = 0; // CONNECTING
    this.onmessage = null;
    this.onerror = null;
    this.onopen = null;
    this._closed = false;
    this._cancel = null;

    const apiUrl = extractApiPath(url);
    if (!apiUrl || apiUrl.pathname !== '/api/filter/stream') {
      const real = new window.__pathosOrigEventSource(url);
      return real;
    }

    const self = this;
    window.__pathosWasmReady
      .then(function (handler) {
        if (self._closed) return;
        self.readyState = 1; // OPEN
        if (typeof self.onopen === 'function') {
          try { self.onopen({ type: 'open' }); } catch {}
        }
        self._cancel = handler.startFilterStream(
          apiUrl,
          function emit(payload) {
            if (self._closed) return;
            if (typeof self.onmessage === 'function') {
              self.onmessage({ data: JSON.stringify(payload) });
            }
          },
          function fail(err) {
            if (self._closed) return;
            self.readyState = 2;
            if (typeof self.onerror === 'function') {
              self.onerror(err || new Error('Filter stream error'));
            }
          }
        );
      })
      .catch(function (err) {
        if (self._closed) return;
        self.readyState = 2;
        if (typeof self.onerror === 'function') {
          self.onerror(err);
        }
      });
  }

  WasmEventSource.prototype.close = function () {
    this._closed = true;
    this.readyState = 2;
    if (typeof this._cancel === 'function') {
      try { this._cancel(); } catch {}
      this._cancel = null;
    }
  };

  window.EventSource = WasmEventSource;

  window.__pathosGetTileUrl = function (name, tileset) {
    if (typeof window.__pathosResolveTileUrl === 'function') {
      return window.__pathosResolveTileUrl(name, tileset);
    }
    return '';
  };

  window.__pathosEnsureTileset = async function (tileset) {
    const handler = await window.__pathosWasmReady;
    return handler.ensureTileset(tileset);
  };
})();
