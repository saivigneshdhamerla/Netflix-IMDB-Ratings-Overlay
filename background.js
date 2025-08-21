// background.js (service worker)

/**
 * Netflix IMDb Ratings Overlay - Background (MV3 Service Worker)
 * - Stores/loads OMDb API key
 * - Caches OMDb results (7 days) with year-aware keys when available
 * - Handles FETCH_OMDB messages from content.js
 */

const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Utility: get saved OMDb API key
async function getApiKey() {
  return new Promise((res) => {
    chrome.storage.local.get(['omdbKey'], (r) => res(r.omdbKey || null));
  });
}

// Utility: get cache object
async function getCacheObject() {
  return new Promise((res) => {
    chrome.storage.local.get(['omdbCache'], (r) => res(r.omdbCache || {}));
  });
}

// Lookup a cache entry by key
async function getFromCache(key) {
  const cache = await getCacheObject();
  return cache[key] || null;
}

// Set a cache entry by key
async function setCacheEntry(key, data) {
  return new Promise(async (res) => {
    const cache = await getCacheObject();
    cache[key] = { timestamp: Date.now(), data };
    chrome.storage.local.set({ omdbCache: cache }, () => res());
  });
}

// Normalize title for cache key
function normalizeTitle(title) {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// Build a year-aware cache key if year is present
function buildCacheKey(title, year) {
  const norm = normalizeTitle(title);
  const y = year ? String(year).trim() : '';
  return y ? `${norm}::${y}` : norm;
}

// Fetch from OMDb
async function fetchFromOMDb(title, year, apiKey) {
  const params = new URLSearchParams({
    t: title,
    plot: 'short',
    r: 'json',
    apikey: apiKey,
  });
  if (year) {
    params.set('y', String(year));
  }
  const url = `https://www.omdbapi.com/?${params.toString()}`;
  const resp = await fetch(url, { method: 'GET' });
  if (!resp.ok) {
    const err = new Error('network_error');
    err.status = resp.status;
    throw err;
  }
  const data = await resp.json();
  return data;
}

// Message handler
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'FETCH_OMDB') {
    (async () => {
      try {
        const rawTitle = msg.title || '';
        const year = msg.year || null; // optional year passed in from content.js
        const cacheKey = buildCacheKey(rawTitle, year);

        // 1) Check cache
        const cached = await getFromCache(cacheKey);
        if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
          sendResponse({ ok: true, fromCache: true, payload: cached.data });
          return;
        }

        // 2) Ensure API key
        const apiKey = await getApiKey();
        if (!apiKey) {
          sendResponse({ ok: false, error: 'no_api_key' });
          return;
        }

        // 3) Fetch from OMDb
        const data = await fetchFromOMDb(rawTitle, year, apiKey);

        if (data && data.Response === 'False') {
          sendResponse({ ok: false, error: 'not_found', details: data.Error || 'Not found' });
          return;
        }

        // 4) Cache and return
        await setCacheEntry(cacheKey, data);
        sendResponse({ ok: true, fromCache: false, payload: data });
      } catch (err) {
        // Handle rate limit 429 specifically if available
        if (err && err.status === 429) {
          sendResponse({ ok: false, error: 'rate_limited' });
          return;
        }
        sendResponse({ ok: false, error: (err && err.message) || 'fetch_error' });
      }
    })();

    // Important for async sendResponse in MV3
    return true;
  }
  // Default: no async response
  return undefined;
});

/* 
// (Optional) Future: multi-API manager can go here with proper handlers and rate limit tracking.
*/
