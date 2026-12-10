"use strict";

const bootFlags = new Map([
  ["runtime", "WAIT"],
  ["download", "WAIT"],
  ["wasm", "WAIT"],
  ["renderer", "WAIT"],
  ["model", "WAIT"],
  ["joints", "WAIT"],
]);

function setBootFlag(name, flag) {
  bootFlags.set(name, flag);
  const indicator = document.querySelector(`[data-boot="${name}"] .boot-flag`);
  if (indicator) {
    indicator.textContent = flag;
    indicator.dataset.flag = flag;
  }
  const done = [...bootFlags.values()].filter((value) => value === "OK").length;
  const progress = document.getElementById("loading-progress");
  if (progress) progress.value = done;
  const count = document.getElementById("boot-count");
  if (count) count.textContent = done + " / " + bootFlags.size + " checks";
}

function bootStatus(message) {
  const status = document.getElementById("loading-status");
  if (status) status.textContent = message;
}

window.setEvoLoadingState = (message, state) => {
  const overlay = document.getElementById("loading");
  if (!overlay || overlay.dataset.state === "ready" || overlay.dataset.state === "failed") return;
  bootStatus(message);
  if (state === "renderer") {
    setBootFlag("renderer", "OK");
    setBootFlag("model", "RUN");
  } else if (state === "model") {
    setBootFlag("model", "OK");
    setBootFlag("joints", "RUN");
  } else if (state === "ready") {
    setBootFlag("joints", "OK");
    overlay.dataset.state = "ready";
    window.setTimeout(() => {
      if (overlay.dataset.state !== "ready") return;
      overlay.classList.add("ready");
      overlay.setAttribute("aria-hidden", "true");
    }, 750);
  } else if (state === "failed") {
    for (const [name, flag] of bootFlags) {
      if (flag === "RUN") setBootFlag(name, "FAIL");
    }
    overlay.dataset.state = "failed";
  }
};

const formatMiB = (bytes) => (bytes / 1048576).toFixed(2);
function formatSeconds(seconds) {
  const whole = Math.ceil(seconds);
  return whole < 60 ? whole + " s" : Math.floor(whole / 60) + " min " + whole % 60 + " s";
}

function showDownload(sizes, label, transferStart = performance.now()) {
  const panel = document.getElementById("download-panel");
  const progress = document.getElementById("download-progress");
  const list = document.getElementById("download-chunks");
  const received = sizes.map(() => 0);
  const total = sizes.reduce((sum, n) => sum + n, 0);
  const eta = document.getElementById("download-eta");
  let active = true;
  let pending = 0;
  const began = performance.now();
  let lastData = began;
  panel.hidden = false;
  progress.max = total;
  list.replaceChildren();
  const rows = sizes.map((size, i) => {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const bytes = document.createElement("span");
    name.textContent = label === "Chunk" ? label + " " + (i + 1) : label;
    const bar = document.createElement("progress");
    bar.max = size;
    bar.value = 0;
    bar.setAttribute("aria-label", name.textContent + " download");
    const timing = document.createElement("small");
    row.append(name, bytes, bar, timing);
    list.append(row);
    return { row, bytes, bar, timing };
  });
  function draw() {
    pending = 0;
    if (!active) return;
    const sum = received.reduce((a, b) => a + b, 0);
    const elapsed = (performance.now() - began) / 1000;
    progress.value = sum;
    document.getElementById("download-bytes").textContent =
      formatMiB(sum) + " / " + formatMiB(total) + " MiB · " + Math.floor(100 * sum / total) + "%";
    const fullElapsed = (performance.now() - transferStart) / 1000;
    const stalled = performance.now() - lastData > 5000;
    rows.forEach(({ row, bytes, bar, timing }, i) => {
      if (!row.isConnected) return;
      bar.value = received[i];
      bytes.textContent = formatMiB(received[i]) + " / " + formatMiB(sizes[i]) + " MiB";
      if (!received[i]) timing.textContent = "Starting…";
      else if (received[i] === sizes[i]) timing.textContent = "Verifying…";
      else if (stalled) timing.textContent = "Waiting for data…";
      else {
        const secondsLeft = (sizes[i] - received[i]) * elapsed / received[i];
        timing.textContent = formatSeconds(secondsLeft) + " remaining";
      }
    });
    if (sum === total) eta.textContent = "Total download time " + formatSeconds(fullElapsed);
    else if (stalled) eta.textContent = "Waiting for data · " + formatSeconds(fullElapsed) + " elapsed";
    else if (!sum || elapsed < 0.25) eta.textContent = "Estimating transfer time…";
    else {
      const rate = sum / elapsed;
      const remaining = (total - sum) / rate;
      eta.textContent = formatSeconds(remaining) + " remaining · " + formatSeconds(fullElapsed + remaining)
        + " estimated total · " + formatMiB(rate) + " MiB/s";
    }
  }
  draw();
  const clock = window.setInterval(() => { if (!pending && active) draw(); }, 1000);
  return {
    add(i, bytes) {
      if (!active) return;
      lastData = performance.now();
      received[i] += bytes;
      if (!pending) pending = requestAnimationFrame(draw);
    },
    verified(i) { if (active) rows[i].row.remove(); },
    close() {
      window.clearInterval(clock);
      if (pending) cancelAnimationFrame(pending);
      draw();
      active = false;
    }
  };
}

// Fetch integrity can hide the body until the browser finishes checking it.
// Stream into a size-bounded buffer, then verify those same bytes before use.
async function readVerified(url, size, integrity, signal, onBytes) {
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error("Download failed (" + response.status + ")");
  const bytes = new Uint8Array(size);
  let offset = 0;
  const accept = (part) => {
    if (part.byteLength > size-offset) throw new Error("WASM download exceeds manifest size");
    bytes.set(part,offset);
    offset += part.byteLength;
    onBytes(part.byteLength);
  };
  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        accept(part.value);
      }
    } finally { reader.releaseLock(); }
  } else accept(new Uint8Array(await response.arrayBuffer()));
  if (offset !== size) throw new Error("WASM download is incomplete");
  await verifyBytes(bytes, integrity, signal);
  return bytes;
}

async function verifyBytes(bytes, integrity, signal) {
  if (globalThis.crypto?.subtle) {
    const [algorithm, expected] = integrity.split("-");
    const digest = await crypto.subtle.digest(algorithm.replace("sha","SHA-"), bytes);
    if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== expected) throw new Error("WASM integrity check failed");
  } else {
    const local = URL.createObjectURL(new Blob([bytes]));
    try { await (await fetch(local, {integrity, signal})).arrayBuffer(); }
    finally { URL.revokeObjectURL(local); }
  }
}

// Cache the compressed representation so a warm start reads the same bytes
// that the release manifest authenticates. Private browsing / quota failure
// must never prevent an otherwise valid bundle from starting.
function chunkCacheKey(part) {
  if (!/^[0-9a-f]{64}$/.test(part.blake3)) return null;
  return new URL("./.evo-cache/wasm/" + part.blake3, document.baseURI).href;
}

async function obtainChunk(chunk, cache, key, signal, progress) {
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        if (bytes.length !== chunk.compressedSize) throw new Error("Cached WASM chunk size mismatch");
        await verifyBytes(bytes, chunk.integrity, signal);
        progress(bytes.length);
        return { bytes, cached: true };
      }
    } catch (error) {
      console.warn("Could not use cached WASM chunk", error);
    }
  }
  const bytes = await readVerified(chunk.url, chunk.compressedSize, chunk.integrity, signal, progress);
  if (cache && key) {
    try { await cache.put(key, new Response(bytes)); }
    catch (error) { console.warn("Could not persist WASM chunk", error); }
  }
  return { bytes, cached: false };
}

async function loadWasmChunks(bundle, transferStart) {
  const request = new AbortController();
  let complete = 0;
  let cacheHits = 0;
  const meter = showDownload(bundle.chunks.map(part => part.compressedSize), "Chunk", transferStart);
  const keys = bundle.chunks.map(chunkCacheKey);
  let cache;
  let previous = [];
  if (keys.every(Boolean) && globalThis.isSecureContext) {
    try {
      cache = await caches.open("evoterra-wasm-v1:" + new URL(".", document.baseURI).pathname);
      previous = await cache.keys();
    } catch (error) { console.warn("WASM cache unavailable", error); }
  }
  try {
    const parts = await Promise.all(bundle.chunks.map(async (chunk, i) => {
      const { bytes: compressed, cached } = await obtainChunk(chunk, cache, keys[i], request.signal, n => meter.add(i,n));
      if (cached) cacheHits++;
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
      const raw = await new Response(stream).blob();
      if (raw.size !== chunk.rawSize) throw new Error("Invalid WASM chunk size");
      meter.verified(i);
      bootStatus(`Verified ${++complete}/${bundle.chunks.length} WASM chunks.`);
      return raw;
    }));
    const wasm = new Blob(parts, { type: "application/wasm" });
    if (wasm.size !== bundle.size) throw new Error("Invalid WASM module size");
    if (cache) {
      const current = new Set(keys);
      await Promise.allSettled(previous.filter(entry => !current.has(entry.url)).map(entry => cache.delete(entry)));
    }
    return new Response(wasm, { headers: { "Content-Type": "application/wasm" } });
  } catch (error) {
    request.abort();
    throw error;
  } finally {
    meter.close();
    if (complete === bundle.chunks.length && cacheHits > 0) {
      document.getElementById("download-eta").textContent =
        cacheHits + " of " + complete + " chunks loaded from browser cache · " +
        formatSeconds((performance.now() - transferStart) / 1000) + " total";
    }
  }
}

window.evoLoadWasm = async (init, bundle) => {
  try {
    setBootFlag("runtime", "RUN");
    if (typeof WebAssembly !== "object") throw new Error("WebAssembly unavailable");
    setBootFlag("runtime", "OK");
    setBootFlag("download", "RUN");
    let response;
    const began = performance.now();
    let mode = "monolithic";
    if (typeof DecompressionStream === "function") {
      try {
        response = await loadWasmChunks(bundle, began);
        mode = "multipart";
      } catch {
        bootStatus("Loading the fallback WASM file.");
      }
    }
    if (!response) {
      const meter = showDownload([bundle.size], "Full module", began);
      try {
        const bytes = await readVerified(bundle.url, bundle.size, bundle.integrity, undefined, n => meter.add(0,n));
        meter.verified(0);
        response = new Response(bytes, { headers: { "Content-Type": "application/wasm" } });
      } finally { meter.close(); }
    }
    const downloaded = performance.now();
    setBootFlag("download", "OK");
    setBootFlag("wasm", "RUN");
    bootStatus("Initializing the WebAssembly module.");
    const wasm = await init({ module_or_path: response });
    setBootFlag("wasm", "OK");
    if (bootFlags.get("renderer") === "WAIT") setBootFlag("renderer", "RUN");
    performance.measure(`evo-wasm-download-${mode}`, { start: began, end: downloaded });
    performance.measure("evo-wasm-init", { start: downloaded, end: performance.now() });
    return wasm;
  } catch (error) {
    window.setEvoLoadingState(error instanceof Error ? error.message : String(error), "failed");
    throw error;
  }
};

function reportBootstrapFailure(error) {
  const message = error instanceof Error ? error.message : String(error || "Startup failed");
  window.setEvoLoadingState(message, "failed");
}
window.addEventListener("error", (event) => reportBootstrapFailure(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => reportBootstrapFailure(event.reason));

// One atomic record per robot asset and deployment path. Replacing the record
// discards the old blob only once the verified replacement has been stored.
const assetFetch = window.fetch.bind(window);
const robotModelUrl = new URL("assets/rospider-official-cover-v1.glb", document.baseURI);
const modelStore = "models";
let pendingModel;

function openModelCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("evoterra-robot-model", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(modelStore);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function modelRecord(db, replacement) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(modelStore, replacement ? "readwrite" : "readonly");
    const store = tx.objectStore(modelStore);
    const key = robotModelUrl.pathname;
    const request = replacement ? store.put(replacement, key) : store.get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error("Model cache transaction aborted"));
  });
}

async function downloadModel(hash, size, signal, progress) {
  const url = new URL(robotModelUrl);
  url.searchParams.set("blake3", hash);
  const response = await assetFetch(url, {cache: "no-store", signal});
  if (!response.ok) throw new Error("Robot model download failed (HTTP " + response.status + ")");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value.length > size - offset) throw new Error("Robot model exceeds the expected size");
      bytes.set(value, offset);
      offset += value.length;
      progress(offset);
    }
    if (offset !== size) throw new Error("Incomplete robot model");
    return bytes;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

async function loadRobotModel(signal) {
  if (!window.wasmBindings) {
    await new Promise(resolve => window.addEventListener("TrunkApplicationStarted", resolve, {once: true}));
  }
  const {robotModelHash, robotModelSize, modelBlake3} = window.wasmBindings;
  const hash = robotModelHash();
  const size = robotModelSize();
  const panel = document.getElementById("model-download");
  const bar = document.getElementById("model-progress");
  const label = document.getElementById("model-bytes");
  const eta = document.getElementById("model-eta");
  panel.hidden = false;
  bar.max = size;
  bar.value = 0;
  label.textContent = formatMiB(size) + " MiB";
  eta.textContent = "Checking saved model…";
  let db;
  try {
    let saved;
    try {
      db = await openModelCache();
      saved = await modelRecord(db);
      if (saved?.hash === hash && saved.blob?.size === size &&
          modelBlake3(new Uint8Array(await saved.blob.arrayBuffer())) === hash) {
        bar.value = size;
        eta.textContent = "Loaded from browser cache · BLAKE3 verified";
        return saved.blob;
      }
    } catch (error) { console.warn("Could not read the robot model cache", error); }

    const start = performance.now();
    let lastDraw = -Infinity;
    eta.textContent = "Downloading robot model…";
    const bytes = await downloadModel(hash, size, signal, received => {
      const now = performance.now();
      if (now - lastDraw < 90 && received !== size) return;
      lastDraw = now;
      bar.value = received;
      label.textContent = formatMiB(received) + " / " + formatMiB(size) + " MiB";
      if (received) eta.textContent = formatSeconds((now - start) / 1000 * (size - received) / received) + " remaining";
    });
    if (modelBlake3(bytes) !== hash) throw new Error("Robot model BLAKE3 mismatch");
    const blob = new Blob([bytes], {type: "model/gltf-binary"});
    let stored = false;
    if (db) {
      try {
        await modelRecord(db, {hash, blob});
        stored = true;
      } catch (error) { console.warn("Could not save the verified robot model", error); }
    }
    eta.textContent = "Downloaded in " + formatSeconds((performance.now() - start) / 1000)
      + (stored ? " · verified and cached" : " · verified for this session");
    return blob;
  } catch (error) {
    eta.textContent = error.message;
    window.setEvoLoadingState(error.message, "failed");
    throw error;
  } finally { db?.close(); }
}

window.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
  const method = options?.method || (input instanceof Request ? input.method : "GET");
  if (method !== "GET" || url.href !== robotModelUrl.href) return assetFetch(input, options);
  // Serialize cold starts in different tabs. Recheck storage after acquiring the lock.
  if (!pendingModel) {
    const signal = options?.signal || (input instanceof Request ? input.signal : undefined);
    const load = () => loadRobotModel(signal);
    const result = navigator.locks ? navigator.locks.request("evoterra:" + url.pathname, load) : load();
    pendingModel = result.finally(() => { pendingModel = undefined; });
  }
  return new Response(await pendingModel);
};

window.evoCompactGraphics = () =>
  navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) <= 500;

// The graphics context can be lost after the loading panel has disappeared.
document.addEventListener("webglcontextlost", event => {
  if (event.target.id !== "bevy") return;
  const overlay = document.getElementById("loading");
  if (!overlay) return;
  overlay.dataset.state = "failed";
  overlay.classList.remove("ready");
  overlay.removeAttribute("aria-hidden");
  setBootFlag("renderer", "FAIL");
  bootStatus("The browser lost the 3D graphics context. Reload to restart the simulator.");
  const retry = document.getElementById("graphics-retry");
  if (retry) {
    retry.hidden = false;
    retry.onclick = () => window.location.reload();
  }
}, true);

window.evoFullscreenState = () => {
  if (document.fullscreenElement || document.webkitFullscreenElement) return 1;
  return (document.fullscreenEnabled || document.webkitFullscreenEnabled) ? 0 : -1;
};
window.evoEnterFullscreen = async () => {
  if (window.evoFullscreenState() !== 0) return;
  const root = document.documentElement;
  try {
    await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
  } catch (error) { console.warn("Full screen unavailable", error); }
};
window.evoToggleFullscreen = async () => {
  if (window.evoFullscreenState() !== 1) return window.evoEnterFullscreen();
  try {
    await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } catch (error) { console.warn("Could not exit full screen", error); }
};
