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
  if (!overlay || overlay.dataset.state === "ready") return;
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
  if (globalThis.crypto?.subtle) {
    const [algorithm, expected] = integrity.split("-");
    const digest = await crypto.subtle.digest(algorithm.replace("sha","SHA-"), bytes);
    if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== expected) throw new Error("WASM integrity check failed");
  } else {
    const local = URL.createObjectURL(new Blob([bytes]));
    try { await (await fetch(local, {integrity, signal})).arrayBuffer(); }
    finally { URL.revokeObjectURL(local); }
  }
  return bytes;
}

async function loadWasmChunks(bundle, transferStart) {
  const request = new AbortController();
  let complete = 0;
  const meter = showDownload(bundle.chunks.map(part => part.compressedSize), "Chunk", transferStart);
  try {
    const parts = await Promise.all(bundle.chunks.map(async (chunk, i) => {
      const compressed = await readVerified(chunk.url, chunk.compressedSize, chunk.integrity,
        request.signal, n => meter.add(i,n));
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
      const raw = await new Response(stream).blob();
      if (raw.size !== chunk.rawSize) throw new Error("Invalid WASM chunk size");
      meter.verified(i);
      bootStatus(`Verified ${++complete}/${bundle.chunks.length} WASM chunks.`);
      return raw;
    }));
    const wasm = new Blob(parts, { type: "application/wasm" });
    if (wasm.size !== bundle.size) throw new Error("Invalid WASM module size");
    return new Response(wasm, { headers: { "Content-Type": "application/wasm" } });
  } catch (error) {
    request.abort();
    throw error;
  } finally { meter.close(); }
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

// Bevy fetches the GLB separately after the renderer starts. Count the stream
// consumed by its asset reader so a cold load still uses a single request.
const assetFetch = window.fetch.bind(window);
window.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
  const method = options?.method || (input instanceof Request ? input.method : "GET");
  if (method !== "GET" || url.origin !== location.origin ||
      url.pathname !== new URL("assets/rospider-official-cover-v1.glb", document.baseURI).pathname) {
    return assetFetch(input, options);
  }

  const panel = document.getElementById("model-download");
  if (!panel) return assetFetch(input, options);
  const bar = document.getElementById("model-progress");
  const bytes = document.getElementById("model-bytes");
  const eta = document.getElementById("model-eta");
  panel.hidden = false;
  bar.removeAttribute("value");
  bytes.textContent = "0 MiB";
  eta.textContent = "Connecting…";
  const start = performance.now();
  let received = 0, total = 0, lastDraw = -Infinity;
  const prefix = new Uint8Array(12);
  const paint = (finished = false) => {
    const now = performance.now();
    if (!finished && now - lastDraw < 90) return;
    lastDraw = now;
    if (total) { bar.max = total; bar.value = received; }
    bytes.textContent = formatMiB(received) + (total ? " / " + formatMiB(total) : "") + " MiB";
    const seconds = (now - start) / 1000;
    if (finished) eta.textContent = "Downloaded in " + formatSeconds(seconds) + " · preparing the 3D scene…";
    else if (received && total && seconds > 0.2) eta.textContent =
      formatSeconds(seconds * Math.max(0, total - received) / received) + " remaining";
    else eta.textContent = "Receiving model…";
  };
  try {
    const response = await assetFetch(input, options);
    if (!response.ok || !response.body) {
      eta.textContent = response.ok ? "Waiting for the 3D scene…" : "Download failed (HTTP " + response.status + ")";
      return response;
    }
    if (!response.headers.has("content-encoding")) total = Number(response.headers.get("content-length")) || 0;
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const {value, done} = await reader.read();
          if (done) {
            if (total && total !== received) throw new Error("Incomplete robot model");
            total = received;
            paint(true);
            controller.close();
            return;
          }
          if (received < 12) {
            prefix.set(value.subarray(0, 12 - received), received);
            if (received + value.length >= 12 && new DataView(prefix.buffer).getUint32(0, true) === 0x46546c67)
              total = new DataView(prefix.buffer).getUint32(8, true);
          }
          received += value.byteLength;
          paint();
          controller.enqueue(value);
        } catch (error) {
          eta.textContent = "Model download interrupted";
          controller.error(error);
        }
      },
      cancel(reason) { eta.textContent = "Model download cancelled"; return reader.cancel(reason); }
    });
    return new Response(body, {headers: response.headers, status: response.status, statusText: response.statusText});
  } catch (error) {
    eta.textContent = "Could not fetch the robot model";
    throw error;
  }
};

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
