// content.js

/**
 * Netflix IMDb Ratings Overlay - Content Script
 * - Detects current title (and year when available) from Netflix DOM
 * - Debounces SPA updates, avoids duplicates
 * - Requests OMDb data from background and displays a floating badge
 */

const INJECT_ID = 'imdb-rating-badge-extension';
const DEBOUNCE_MS = 600; // Debounce DOM flurries a bit more for SPA stability
const STABILIZE_MS = 350; // Recheck title after a short delay to avoid transient states

function removeExistingBadge() {
  const existingBadge = document.getElementById(INJECT_ID);
  if (existingBadge) {
    existingBadge.remove();
  }
}

// Try multiple strategies to get current Netflix title and optional year
function getPageTitleAndYear() {
  // 1) Specific selectors for preview modals/details pages (highest priority)
  const modalTitleSelectors = [
    'h1[data-uia="title-info-title"]',
    '.previewModal--detailsMetadata-title',
    '.title-info-title',
    '[data-testid="hero-title-block__title"]',
    '.nmtitle',
    '.title-name',
    '[data-uia="video-title"]',
  ];

  for (const selector of modalTitleSelectors) {
    const el = document.querySelector(selector);
    if (el && el.innerText) {
      const title = el.innerText.trim();
      if (title && title.length > 1) {
        // Try to find a nearby year if present in metadata containers
        const year = inferYearNearElement(el);
        return { title, year };
      }
    }
  }

  // 2) og:title meta tag (lower priority)
  const metaOg = document.querySelector('meta[property="og:title"]');
  if (metaOg && metaOg.content) {
    const title = metaOg.content.trim();
    if (title) {
      // Netflix sometimes includes year nearby in other elements; fallback to null
      return { title, year: null };
    }
  }

  // 3) h1 (general fallback)
  const h1 = document.querySelector('h1');
  if (h1 && h1.innerText) {
    const title = h1.innerText.trim();
    if (title) return { title, year: null };
  }

  // 4) document.title (last resort; strip trailing " - Netflix")
  if (document.title) {
    const title = document.title.replace(/\s*-\s*Netflix\s*$/, '').trim();
    if (title) return { title, year: null };
  }

  return { title: null, year: null };
}

// Attempt to infer a 4-digit year from nearby metadata nodes
function inferYearNearElement(el) {
  // Look in common metadata containers near the title
  const containers = [
    el.closest('[data-uia="title-info"]'),
    document.querySelector('[data-uia="title-info"]'),
    el.parentElement,
    document.querySelector('.title-info'),
    document.querySelector('[data-testid="title-details"]'),
  ].filter(Boolean);

  for (const node of containers) {
    const text = node.innerText || '';
    const match = text.match(/(^|\s)(19\d{2}|20\d{2})(\s|$)/);
    if (match) {
      return match[2];
    }
  }
  // As a fallback, look for siblings with year-like text
  const siblingText = (el.parentElement && el.parentElement.innerText) || '';
  const siblingMatch = siblingText.match(/(^|\s)(19\d{2}|20\d{2})(\s|$)/);
  if (siblingMatch) return siblingMatch[2];

  return null;
}

function createBadge(text, subtext) {
  removeExistingBadge();

  const badge = document.createElement('div');
  badge.id = INJECT_ID;
  badge.style.cssText = `
    position: fixed;
    bottom: 24px;
    right: 16px;
    background-color: rgba(52, 49, 49, 0.8);
    color: white;
    padding: 10px 16px;
    border-radius: 8px;
    font-family: 'Netflix Sans', Arial, sans-serif;
    font-size: 16px;
    z-index: 2147483647;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 120px;
    text-align: center;
    box-shadow: 0 2px 12px rgba(43, 38, 38, 0.6);
    pointer-events: none;
  `;

  const mainText = document.createElement('span');
  mainText.textContent = text;
  mainText.style.fontWeight = '500';
  mainText.style.fontSize = '1em';
  badge.appendChild(mainText);

  if (subtext) {
    const subTextSpan = document.createElement('span');
    subTextSpan.textContent = subtext;
    subTextSpan.style.fontSize = '0.8em';
    subTextSpan.style.opacity = '0.8';
    badge.appendChild(subTextSpan);
  }

  document.body.appendChild(badge);
}

// Ask background for OMDb data
async function fetchRatingFor(title, year) {
  createBadge('Loading...', '');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'FETCH_OMDB',
      title,
      year: year || null,
    });

    if (response && response.ok) {
      const payload = response.payload || {};
      const rating = payload.imdbRating && payload.imdbRating !== 'N/A' ? payload.imdbRating : 'N/A';
      const votes = payload.imdbVotes && payload.imdbVotes !== 'N/A' ? `(${payload.imdbVotes})` : '';
      const omdbYear = payload.Year && payload.Year !== 'N/A' ? payload.Year : '';
      let subtext = '';
      if (votes) subtext += votes;
      const yearText = year || omdbYear;
      if (yearText) subtext += (subtext ? ' | ' : '') + yearText;
      createBadge(`IMDb: ${rating}`, subtext);
    } else if (response && response.error === 'no_api_key') {
      createBadge('No OMDb API Key', 'Click extension icon to set.');
    } else if (response && response.error === 'not_found') {
      createBadge('Rating Not Found', '');
    } else if (response && response.error === 'rate_limited') {
      createBadge('Rate Limited', 'Try again later.');
    } else {
      createBadge('Error', 'Try again later.');
    }
  } catch (error) {
    console.error('Message sending failed:', error);
    createBadge('Error', 'Extension communication failed.');
  }
}

// Track last title to avoid duplicate calls
let lastTitle = null;
let lastYear = null;
let debounceTimer = null;
let stabilizeTimer = null;

// Check and update flow with stabilization
function scheduleCheckAndUpdate() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const { title: t1, year: y1 } = getPageTitleAndYear();
    if (!t1) {
      // No detectable title right now; clear if we previously had one
      if (lastTitle) {
        removeExistingBadge();
        lastTitle = null;
        lastYear = null;
      }
      return;
    }

    // Stabilize: re-check after short delay to avoid transient text
    clearTimeout(stabilizeTimer);
    stabilizeTimer = setTimeout(() => {
      const { title: t2, year: y2 } = getPageTitleAndYear();
      if (!t2 || t2 !== t1) {
        // Title changed during stabilization; wait for next cycle
        return;
      }

      // If unchanged, do nothing
      if (t2 === lastTitle && (y2 || null) === (lastYear || null)) {
        return;
      }

      lastTitle = t2;
      lastYear = y2 || null;
      fetchRatingFor(t2, y2 || null);
    }, STABILIZE_MS);
  }, DEBOUNCE_MS);
}

// Observe DOM changes (SPA navigation on Netflix)
const observer = new MutationObserver((mutations) => {
  // Only run check if relevant changes occurred
  const relevantChange = mutations.some((mutation) => {
    if (mutation.target === document.body) return true;
    if (typeof mutation.target.matches === 'function') {
      return Boolean(
        mutation.target.matches('h1, .title, [data-uia*="title"], .previewModal, [data-testid*="title"], [data-uia="video-title"]')
      );
    }
    return false;
  });
  if (relevantChange) {
    scheduleCheckAndUpdate();
  }
});

// Start observing once DOM is ready
function start() {
  try {
    observer.observe(document, { childList: true, subtree: true, characterData: true });
  } catch (e) {
    // Ignore if observing fails early; will still run initial check
  }
  // Initial check
  setTimeout(scheduleCheckAndUpdate, 800);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}
