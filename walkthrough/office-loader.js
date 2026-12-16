// Start the transfer while the browser is loading Three and the physics modules.
export const guest = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const fullURL = '../office-browser.glb';
const guestURL = fullURL + '?quality=balanced';
const graphics = localStorage.getItem('office-graphics');
export const initialHigh = graphics ? graphics === 'high' : !guest;

const bar = document.getElementById('progress');
const status = document.getElementById('status');

function progress({ loaded, total }) {
  if (!total) {
    return;
  }
  const percent = Math.min(100, Math.floor(100 * loaded / total));
  if (bar.getAttribute('aria-valuenow') === String(percent)) {
    return;
  }
  bar.setAttribute('aria-valuenow', String(percent));
  bar.firstElementChild.style.width = percent + '%';
  status.textContent = loaded >= total ? 'Preparing geometry and textures…' : 'Loading scene · ' + percent + '%';
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function openCache() {
  const request = indexedDB.open('pigeon-patrol', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('models');
  return result(request);
}

async function downloadModel(compact) {
  const url = compact ? guestURL : fullURL;
  const db = await openCache().catch(() => null);
  try {
    const cached = db && await result(db.transaction('models').objectStore('models').get(url)).catch(() => null);
    const response = await fetch(url, {
      cache: 'no-store',
      headers: cached ? { 'If-None-Match': cached.etag } : {},
    });
    if (response.status === 304 && cached) {
      progress({ loaded: cached.data.size, total: cached.data.size });
      return cached.data.arrayBuffer();
    }
    if (!response.ok) {
      return;
    }
    const total = Number(response.headers.get('X-Model-Length') ?? response.headers.get('Content-Length'));
    const reader = response.body.getReader();
    const parts = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      loaded += value.length;
      progress({ loaded, total });
      parts.push(value);
    }
    const data = new Blob(parts);
    const etag = response.headers.get('ETag');
    if (db && etag && data.size === total) {
      // Replace just this quality's previous model. A quota error must not block play.
      const store = db.transaction('models', 'readwrite').objectStore('models');
      result(store.put({ etag, data }, url)).catch(() => {});
    }
    return data.arrayBuffer();
  } finally {
    db?.close();
  }
}

// The full model can exceed the browser's per-file HTTP cache limit.
const requestedCompact = guest && !initialHigh;
let download = downloadModel(requestedCompact).catch(() => undefined);

export async function loadOffice(loader, compact) {
  const model = await download;
  download = undefined;
  if (model && compact === requestedCompact) {
    try {
      return await loader.parseAsync(model, '../');
    } catch {
      // Retry through the regular loader if the cached model cannot be read.
    }
  }
  if (compact) {
    try {
      return await loader.loadAsync(guestURL, progress);
    } catch {
      // Older hosts may only have the original export.
    }
  }
  return loader.loadAsync(fullURL, progress)
    .catch(() => loader.loadAsync('../office.glb', progress));
}
