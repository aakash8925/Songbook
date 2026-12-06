import {
  buildSongsJsonExport,
  filterSongs,
  getAdjacentSong,
  getNextAvailableNumber,
  getOrderSnapshot,
  getSong,
  getSongs,
  isSongCustomized,
  setOrderSnapshot,
} from './songs.js';

const DAYS_WINDOW = 7;
const GLOW_STEP_MS = 1000;
const AUTO_OPEN_MS = 4000;
const LOCK_MS = 10000;
import { navigate } from './router.js';
import { getLiveState, isLiveConfigured, suggestSong } from './live.js';
import {
  cancelPendingAdminSong,
  deleteAdminSong,
  fetchBroadcastCounts,
  isAdminUser,
  readAppSetting,
  saveAdminSong,
  saveAppSetting,
  scheduleAdminSong,
  sendAdminSongNow,
  setSuggestionsEnabled,
  signInAdmin,
  signOutAdmin,
} from './admin.js';

export const FONT_PRESETS = [
  {
    id: 'noto-sans',
    name: 'Noto Sans Tamil',
    note: 'Recommended · crisp & balanced',
    family: '"Noto Sans Tamil", sans-serif',
    weight: 500,
  },
  {
    id: 'noto-sans-bold',
    name: 'Noto Sans Tamil Bold',
    note: 'Extra dark & bold',
    family: '"Noto Sans Tamil", sans-serif',
    weight: 600,
  },
  {
    id: 'hind-madurai',
    name: 'Hind Madurai',
    note: 'Compact · fits long lines larger',
    family: '"Hind Madurai", sans-serif',
    weight: 500,
  },
  {
    id: 'mukta-malar',
    name: 'Mukta Malar',
    note: 'Rounded & bold',
    family: '"Mukta Malar", sans-serif',
    weight: 500,
  },
  {
    id: 'noto-serif',
    name: 'Noto Serif Tamil',
    note: 'Classic book serif',
    family: '"Noto Serif Tamil", serif',
    weight: 400,
  },
];

const memStore = new Map();
const store = {
  get(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memStore.get(key) ?? null;
    }
  },
  set(key, val) {
    memStore.set(key, String(val));
    try {
      window.localStorage.setItem(key, String(val));
    } catch {
      // Ignore storage quota / private mode errors.
    }
  },
};

export const $ = (id) => document.getElementById(id);

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = String(text);
  return node;
}

export function btn(cls, text, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onClick;
  return b;
}

let currentView = 'home';
let currentSong = null;
let fontSize = Number(store.get('size')) || 21;

function hasAppliedOrder() {
  return Boolean(getOrderSnapshot()?.order?.length);
}

function getEffectiveSongOrder() {
  const saved = store.get('songOrder');
  const hasSnap = hasAppliedOrder();
  if (saved === 'sung') return hasSnap ? 'sung' : 'number';
  if (saved === 'number' || saved === 'book') return saved;
  return hasSnap ? 'sung' : 'number';
}

function setSongOrder(nextOrder) {
  store.set('songOrder', nextOrder);
  syncOrderUI();
}
let fitLines = store.get('fitLines') !== 'false';
let fontPresetId = store.get('fontPreset') || 'noto-sans';
let wakeSentinel = null;
let toastTimer = null;
let bannerTimer = null;
let adminMsgTimer = null;
let sheetGlowTimer = null;
let sheetAutoTimer = null;
let lockTimer = null;
let shareErrTimer = null;
let sendingShare = false;
let broadcastLockUntil = 0;
let shareErrorUntil = 0;
let bannerSong = null;
let skipNextAdminDebounceFor = null;
let resizeRaf = null;

function setFontSize(nextSize) {
  fontSize = Math.min(36, Math.max(16, Math.round(nextSize)));
  document.documentElement.style.setProperty('--size', `${fontSize}px`);
  store.set('size', fontSize);
  if (currentView === 'song') {
    fitSongLines($('page'));
  }
}

function applyFontSize(delta) {
  setFontSize(fontSize + delta);
}

export function applyFontPreset(presetId, { persist = true } = {}) {
  const preset = FONT_PRESETS.find((f) => f.id === presetId) || FONT_PRESETS[0];
  fontPresetId = preset.id;
  document.documentElement.style.setProperty('--font', preset.family);
  document.documentElement.style.setProperty('--lyric-weight', String(preset.weight));
  if (persist) {
    store.set('fontPreset', preset.id);
  }
  if (currentView === 'song') {
    fitSongLines($('page'));
  }
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (currentView === 'song') fitSongLines($('page'));
    });
  }
}

function renderThemeIcon(themeName) {
  const btnEl = $('theme');
  if (!btnEl) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('aria-hidden', 'true');

  if (themeName === 'dark') {
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z');
    svg.append(path);
    btnEl.setAttribute('aria-label', 'Switch to light mode');
  } else {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '4.5');
    svg.append(c);
    for (const [x1, y1, x2, y2] of [
      [12, 2.5, 12, 5], [12, 19, 12, 21.5],
      [2.5, 12, 5, 12], [19, 12, 21.5, 12],
      [5.3, 5.3, 7.1, 7.1], [16.9, 16.9, 18.7, 18.7],
      [16.9, 7.1, 18.7, 5.3], [5.3, 18.7, 7.1, 16.9],
    ]) {
      const l = document.createElementNS(ns, 'line');
      l.setAttribute('x1', String(x1));
      l.setAttribute('y1', String(y1));
      l.setAttribute('x2', String(x2));
      l.setAttribute('y2', String(y2));
      svg.append(l);
    }
    btnEl.setAttribute('aria-label', 'Switch to dark mode');
  }
  btnEl.replaceChildren(svg);
}

function applyTheme(themeName) {
  document.documentElement.dataset.theme = themeName;
  store.set('theme', themeName);
  renderThemeIcon(themeName);
}

/**
 * Keep each printed lyric line intact by scaling the song font down (floor 10.5px)
 * when fitLines is enabled, while letting ultra-long prose lines wrap cleanly.
 */
export function fitSongLines(articleEl) {
  if (!articleEl || !articleEl.isConnected || articleEl.hidden) return;
  const lines = Array.from(articleEl.querySelectorAll('.verse .line'));
  if (!lines.length) return;

  if (!fitLines) {
    articleEl.style.removeProperty('--song-size');
    lines.forEach((l) => {
      l.classList.remove('nowrap');
      l.style.removeProperty('font-size');
    });
    return;
  }

  lines.forEach((l) => {
    l.classList.remove('nowrap');
    l.style.removeProperty('font-size');
  });
  articleEl.style.setProperty('--song-size', `${fontSize}px`);
  articleEl.classList.add('measuring');

  const body = articleEl.querySelector('.verse > div');
  const avail = body ? body.clientWidth : 0;
  if (avail <= 0) {
    articleEl.classList.remove('measuring');
    return;
  }

  let maxWidth = 0;
  for (const line of lines) {
    const w = line.getBoundingClientRect().width;
    if (w <= avail * 2.3 && w > maxWidth) {
      maxWidth = w;
    }
  }
  if (maxWidth === 0) {
    maxWidth = Math.max(...lines.map((l) => l.getBoundingClientRect().width));
  }

  let target = fontSize;
  if (maxWidth > avail) {
    const scaled = Math.floor((fontSize * (avail * 0.98 / maxWidth)) * 10) / 10;
    target = Math.max(11.5, Math.min(fontSize, scaled));
  }

  articleEl.style.setProperty('--song-size', `${target}px`);

  for (const line of lines) {
    line.style.removeProperty('font-size');
    const w = line.getBoundingClientRect().width;
    if (w <= avail + 0.5) {
      line.classList.add('nowrap');
    } else if (w <= avail * 1.32) {
      // Micro-fit single slightly-long lines (prevents orphan 1-word wraps like "இங்கு")
      const linePx = Math.max(9.5, Math.floor((target * (avail * 0.96 / w) - 0.1) * 10) / 10);
      line.style.fontSize = `${linePx}px`;
      if (line.getBoundingClientRect().width <= avail + 0.5) {
        line.classList.add('nowrap');
      } else {
        line.style.fontSize = `${Math.max(9.2, linePx - 0.5)}px`;
        if (line.getBoundingClientRect().width <= avail + 0.5) {
          line.classList.add('nowrap');
        }
      }
    }
  }

  articleEl.classList.remove('measuring');
}

function renderSongBody(container, song, { showHeaderTitle = false } = {}) {
  const nodes = [el('div', 'num-label', 'பாடல் எண்')];
  if (showHeaderTitle) {
    nodes.push(el('div', 'num', song.number));
  } else {
    const numBtn = el('button', 'num-jump');
    numBtn.type = 'button';
    numBtn.setAttribute('aria-label', `Song ${song.number}, tap to jump to song number`);
    numBtn.append(el('span', 'num', song.number), el('span', 'num-caret', '▾'));
    numBtn.onclick = (e) => {
      e.stopPropagation();
      openKeypad();
    };
    nodes.push(numBtn);
  }
  if (song.title) {
    nodes.push(el('h2', showHeaderTitle ? null : 'reader-song-title', song.title));
  }
  if (song.note) {
    nodes.push(el('p', 'note', song.note));
  }

  song.blocks.forEach((b) => {
    if (b.label) nodes.push(el('div', 'label', b.label));
    const verse = el('div', 'verse');
    const body = el('div');
    verse.append(el('span', 'n', b.n ? `${b.n}.` : ''), body);
    (b.lines || []).forEach((line) => body.append(el('div', 'line', line)));
    nodes.push(verse);
  });

  container.replaceChildren(...nodes);
}

async function acquireWakeLock() {
  if (currentView !== 'song' || document.visibilityState !== 'visible') return;
  if (!('wakeLock' in navigator) || !navigator.wakeLock?.request || wakeSentinel) return;
  try {
    wakeSentinel = await navigator.wakeLock.request('screen');
    wakeSentinel.addEventListener('release', () => {
      wakeSentinel = null;
    });
  } catch {
    // Ignore if unsupported or blocked by power-saving policy or insecure context.
  }
}

async function releaseWakeLock() {
  if (!wakeSentinel) return;
  const sentinel = wakeSentinel;
  wakeSentinel = null;
  try {
    await sentinel.release();
  } catch {
    // Ignore release errors.
  }
}

function setVisibleScreen(screenId) {
  if (currentView === 'song' && screenId !== 'song') {
    cancelPendingAdminSong();
  }
  currentView = screenId;
  document.body.classList.toggle('in-home', screenId === 'home');
  document.body.classList.toggle('in-reader', screenId === 'song');
  ['home', 'list', 'song', 'admin', 'statusView'].forEach((id) => {
    $(id).hidden = id !== screenId;
  });
  $('nav').hidden = screenId !== 'song';
  $('indexBtn').hidden = screenId !== 'song';
  $('adminEditThis').hidden = !(isAdminUser() && screenId === 'song' && currentSong != null);
  closeSheet();
  if (screenId === 'song') {
    acquireWakeLock();
  } else {
    releaseWakeLock();
  }
}

function makeMegaphoneSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M3 11v2a1 1 0 0 0 1 1h3l9 4V6l-9 4H4a1 1 0 0 0-1 1z');
  const p2 = document.createElementNS(ns, 'path');
  p2.setAttribute('d', 'M19 9a4 4 0 0 1 0 6');
  svg.append(p1, p2);
  return svg;
}

function updateShareButton() {
  const live = getLiveState();
  const show = live.configured && currentView === 'song';
  const isLocked = Date.now() < broadcastLockUntil || currentSong === live.groupSong;
  const isErr = Date.now() < shareErrorUntil;

  for (const buttonEl of [$('share')]) {
    if (!buttonEl) continue;
    buttonEl.hidden = !show;
    if (!show) continue;
    buttonEl.classList.toggle('is-error', isErr);
    if (sendingShare) {
      buttonEl.disabled = true;
      buttonEl.replaceChildren(el('span', null, 'பகிரப்படுகிறது…'));
    } else if (isErr) {
      buttonEl.disabled = false;
      buttonEl.replaceChildren(el('span', null, 'மீண்டும் முயலவும்'));
    } else if (isLocked) {
      buttonEl.disabled = true;
      buttonEl.replaceChildren(el('span', null, 'பகிரப்பட்டது ✓'));
    } else {
      buttonEl.disabled = false;
      buttonEl.replaceChildren(makeMegaphoneSvg(), el('span', null, 'எல்லோருக்கும் பகிரவும்'));
    }
  }
}

export function triggerBroadcastLock() {
  broadcastLockUntil = Date.now() + LOCK_MS;
  clearTimeout(lockTimer);
  updateShareButton();
  lockTimer = window.setTimeout(() => {
    broadcastLockUntil = 0;
    updateShareButton();
  }, LOCK_MS + 25);
}

function hideLiveBanner() {
  clearTimeout(bannerTimer);
  bannerSong = null;
  const banner = $('liveBanner');
  if (banner) banner.hidden = true;
}

function showLiveBanner(songNumber) {
  const song = getSong(songNumber);
  if (!song) return;
  bannerSong = songNumber;
  const banner = $('liveBanner');
  banner.textContent = `குழு பாடல் ${songNumber} பாடுகிறது · சேரவும்`;
  banner.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(hideLiveBanner, 8000);
}

function showSimpleToast(message, durationMs = 3000) {
  const toast = $('toast');
  toast.replaceChildren(el('p', 'eyebrow', message));
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, durationMs);
}

export function handleIncomingBroadcast(songNumber) {
  const song = getSong(songNumber);
  if (!song) return;
  triggerBroadcastLock();
  renderLiveChrome();

  if (isAdminUser() && currentView === 'song' && currentSong === songNumber) {
    return;
  }

  const sheetOpen = !$('modal').hidden;
  if ($('followAdmin').checked && !sheetOpen) {
    hideLiveBanner();
    navigate(`#/song/${songNumber}`);
    showSimpleToast(`குழுவுடன் மாறியது · பாடல் ${songNumber}`, 3000);
    return;
  }

  if (currentView !== 'song' || currentSong !== songNumber) {
    showLiveBanner(songNumber);
  }
}

function createGroupChoirIllustration() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 180 76');
  svg.setAttribute('width', '160');
  svg.setAttribute('height', '68');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
    return node;
  };

  // Left singer
  add('circle', { cx: '34', cy: '28', r: '9', fill: 'currentColor', opacity: '0.82' });
  add('path', { d: 'M18 66c0-11 7-18 16-18s16 7 16 18H18z', fill: 'currentColor', opacity: '0.82' });
  // Right singer
  add('circle', { cx: '146', cy: '28', r: '9', fill: 'currentColor', opacity: '0.82' });
  add('path', { d: 'M130 66c0-11 7-18 16-18s16 7 16 18h-32z', fill: 'currentColor', opacity: '0.82' });
  // Center-left singer
  add('circle', { cx: '66', cy: '24', r: '10', fill: 'var(--pine)' });
  add('path', { d: 'M48 66c0-12 8-20 18-20s18 8 18 20H48z', fill: 'var(--pine)' });
  // Santa Claus silhouette (center-right with hat, pom-pom & beard)
  add('circle', { cx: '112', cy: '25', r: '10', fill: 'currentColor' });
  add('path', { d: 'M102 18l10-13 11 13H102z', fill: 'currentColor' });
  add('circle', { cx: '124', cy: '8', r: '3', fill: 'currentColor' });
  add('rect', { x: '100', y: '17', width: '24', height: '4', rx: '2', fill: 'var(--page)' });
  add('path', { d: 'M104 29c0 6 3.5 11 8 11s8-5 8-11h-16z', fill: 'var(--page)', opacity: '0.9' });
  add('path', { d: 'M92 66c0-13 9-21 20-21s20 8 20 21H92z', fill: 'currentColor' });
  // Musical notes
  add('path', { d: 'M86 12v10a3 3 0 1 1-2-2.8V10l8-2v9a3 3 0 1 1-2-2.8V11l-4 1z', fill: 'var(--pine)' });

  return svg;
}

export function renderLiveChrome() {
  const live = getLiveState();
  const admin = isAdminUser();

  $('adminbar').hidden = !admin;
  $('adminEditThis').hidden = !(admin && currentView === 'song' && currentSong != null);
  $('allowSuggest').checked = live.suggestionsEnabled;

  $('followWrap').hidden = !live.configured || admin;

  const conn = $('connStatus');
  conn.hidden = !live.configured;
  if (live.configured) {
    conn.classList.toggle('ok', live.connected);
    const label = live.connected ? 'Connected' : 'Offline';
    conn.title = label;
    $('homeBtn').setAttribute('aria-label', `Home (${label})`);
  } else {
    $('homeBtn').setAttribute('aria-label', 'Home');
  }

  const now = $('now');
  const groupSongObj = live.groupSong != null ? getSong(live.groupSong) : null;
  now.hidden = false;
  now.className = groupSongObj ? 'now-card' : 'now-card is-empty';
  if (groupSongObj) {
    now.disabled = false;
    now.replaceChildren(
      el('div', 'now-illus'),
      el('span', 'now-kicker', 'The group is singing'),
      el('div', 'now-num', groupSongObj.number),
      el('div', 'now-title', groupSongObj.title),
      el('span', 'now-hint', 'Tap to join the song →'),
    );
    now.firstChild.append(createGroupChoirIllustration());
  } else {
    now.disabled = true;
    now.replaceChildren(
      el('div', 'now-illus'),
      el('span', 'now-kicker', 'The group is singing'),
      el('div', 'now-title', live.configured ? 'Waiting for the group leader…' : 'Open a song from Search Songs below'),
    );
    now.firstChild.append(createGroupChoirIllustration());
  }

  const eyebrow = $('groupEyebrow');
  if (eyebrow) {
    eyebrow.hidden = currentSong !== live.groupSong;
  }

  updateShareButton();
  if (currentView === 'list') {
    renderRows();
  }
}

function clearSheetTimers() {
  if (sheetGlowTimer) {
    clearInterval(sheetGlowTimer);
    sheetGlowTimer = null;
  }
  if (sheetAutoTimer) {
    clearTimeout(sheetAutoTimer);
    sheetAutoTimer = null;
  }
  $('sheet')?.querySelectorAll('.is-glow').forEach((n) => n.classList.remove('is-glow'));
}

export function closeSheet() {
  clearSheetTimers();
  $('modal').hidden = true;
  $('modal').classList.remove('is-centered');
  $('sheet').classList.remove('is-centered');
}

export function openSheet(...nodes) {
  clearSheetTimers();
  $('modal').classList.remove('is-centered');
  $('sheet').classList.remove('is-centered');
  $('sheet').replaceChildren(...nodes);
  $('modal').hidden = false;
}

export function openCenteredSheet(...nodes) {
  clearSheetTimers();
  $('modal').classList.add('is-centered');
  $('sheet').classList.add('is-centered');
  $('sheet').replaceChildren(...nodes);
  $('modal').hidden = false;
}

export function openIndexSheet() {
  const hasSnap = hasAppliedOrder();
  const activeOrder = getEffectiveSongOrder();

  const head = el('div', 'sheet-head');
  const closeBtn = btn('sheet-close', '✕', closeSheet);
  closeBtn.setAttribute('aria-label', 'Close');
  head.append(el('h2', null, 'பாடல்களின் வரிசை'), closeBtn);

  const list = el('div', 'home-tabs');
  const specs = [
    ...(hasSnap ? [{ id: 'sung', label: 'அதிகம் பாடியவை' }] : []),
    { id: 'number', label: 'எண் வரிசை படி' },
    { id: 'book', label: 'புத்தக வரிசை படி' },
  ];

  const chips = specs.map((spec) => {
    const chip = btn(
      `home-chip${activeOrder === spec.id ? ' is-primary' : ''}`,
      spec.label,
      () => {
        setSongOrder(spec.id);
        closeSheet();
        navigate('#/songs');
      },
    );
    return chip;
  });

  list.append(...chips);
  openSheet(head, list);

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || !chips.length) return;

  const stopAuto = () => clearSheetTimers();
  const sheetEl = $('sheet');
  sheetEl.addEventListener('pointerdown', stopAuto, { once: true });
  sheetEl.addEventListener('touchstart', stopAuto, { once: true, passive: true });
  sheetEl.addEventListener('wheel', stopAuto, { once: true, passive: true });
  sheetEl.addEventListener('scroll', stopAuto, { once: true, passive: true });

  let glowIdx = 0;
  chips[0].classList.add('is-glow');
  sheetGlowTimer = window.setInterval(() => {
    chips.forEach((c) => c.classList.remove('is-glow'));
    glowIdx = (glowIdx + 1) % chips.length;
    chips[glowIdx].classList.add('is-glow');
  }, GLOW_STEP_MS);

  sheetAutoTimer = window.setTimeout(() => {
    closeSheet();
    navigate('#/songs');
  }, AUTO_OPEN_MS);
}

export function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
}

export function showToast(head, songNumber, { allowMakeGroup = false, showOpen = true } = {}) {
  const song = getSong(songNumber);
  if (!song) return;

  const toast = $('toast');
  const acts = el('div', 'acts');

  if (showOpen) {
    acts.append(
      btn('go', 'Open', () => {
        hideToast();
        navigate(`#/song/${songNumber}`);
      }),
    );
  }
  acts.append(btn('', 'Dismiss', hideToast));

  if (allowMakeGroup && isAdminUser()) {
    acts.append(
      btn('', 'Make group song', async () => {
        hideToast();
        skipNextAdminDebounceFor = songNumber;
        navigate(`#/song/${songNumber}`);
        await sendAdminSongNow(songNumber, setAdminStatus);
      }),
    );
  }

  toast.replaceChildren(
    el('p', 'eyebrow', head),
    el('p', null, `${song.number}. ${song.title}`),
    acts,
  );
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, 15000);
}

export function showAdminSongPopup(songNumber) {
  const song = getSong(songNumber);
  if (!song || isAdminUser()) return;
  hideToast();

  if ($('followAdmin').checked) {
    closeSheet();
    navigate(`#/song/${songNumber}`);
    return;
  }

  if (currentView === 'song' && currentSong === songNumber) {
    return;
  }

  openSheet(
    el('p', 'eyebrow', 'Admin selected a song'),
    el('div', 'big', songNumber),
    el('h2', null, song.title),
    btn('cta', `Open song ${songNumber}`, () => {
      closeSheet();
      navigate(`#/song/${songNumber}`);
    }),
    btn('alt', 'Stay here', closeSheet),
  );
}

export function openKeypad() {
  let value = '';
  const out = el('div', 'big is-empty', 'Song number');
  const name = el('p', 'note', 'Type a song number');
  const keys = el('div', 'keys');

  const update = () => {
    out.textContent = value || 'Song number';
    out.classList.toggle('is-empty', !value);
    if (!value) {
      name.textContent = 'Type a song number';
      return;
    }
    const found = getSong(Number(value));
    name.textContent = found ? found.title : 'Not in the book';
  };

  const go = btn('cta', 'Open', () => {
    const n = Number(value);
    if (value && getSong(n)) {
      closeSheet();
      navigate(`#/song/${n}`);
    }
  });

  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✕'].forEach((k) => {
    const keyBtn = btn('', k, () => {
      if (k === '✕') {
        closeSheet();
        return;
      }
      value = k === '⌫' ? value.slice(0, -1) : (value + k).slice(0, 3);
      update();
    });
    if (k === '✕') keyBtn.setAttribute('aria-label', 'Close');
    if (k === '⌫') keyBtn.setAttribute('aria-label', 'Backspace');
    keys.append(keyBtn);
  });

  openSheet(out, name, keys, go);
}

function getRecentSongs() {
  try {
    const raw = store.get('recentSongs');
    const nums = raw ? JSON.parse(raw) : [];
    return Array.isArray(nums) ? nums.map((n) => getSong(n)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function recordRecentSong(number) {
  try {
    const raw = store.get('recentSongs');
    const prev = raw ? JSON.parse(raw) : [];
    const next = [number, ...(Array.isArray(prev) ? prev.filter((n) => n !== number) : [])].slice(0, 5);
    store.set('recentSongs', JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
}

export function renderHome() {
  setVisibleScreen('home');
  renderLiveChrome();
  syncOrderUI();
  const recent = getRecentSongs();
  $('recentWrap').hidden = recent.length === 0;
  if (recent.length) {
    $('recentList').replaceChildren(
      ...recent.map((s) => {
        const item = btn('recent-item', '', () => navigate(`#/song/${s.number}`));
        item.append(el('b', null, s.number), el('span', null, s.title));
        return item;
      }),
    );
  }
  window.scrollTo(0, 0);
}

function syncOrderUI() {
  const hasSnap = hasAppliedOrder();
  const activeOrder = getEffectiveSongOrder();
  $('homeTabMost').hidden = !hasSnap;
  $('byMost').hidden = !hasSnap;

  $('homeTabMost').classList.toggle('is-primary', activeOrder === 'sung');
  $('homeTabNo').classList.toggle('is-primary', activeOrder === 'number');
  $('homeTabAz').classList.toggle('is-primary', activeOrder === 'book');

  $('byMost').setAttribute('aria-pressed', String(activeOrder === 'sung'));
  $('byNo').setAttribute('aria-pressed', String(activeOrder === 'number'));
  $('byAz').setAttribute('aria-pressed', String(activeOrder === 'book'));
}

export function onOrderSnapshotChange() {
  syncOrderUI();
  if (currentView === 'list') {
    renderRows();
  } else if (currentView === 'song' && currentSong != null) {
    const activeOrder = getEffectiveSongOrder();
    const prevSong = getAdjacentSong(currentSong, -1, activeOrder);
    const nextSong = getAdjacentSong(currentSong, 1, activeOrder);
    $('prev').disabled = !prevSong;
    $('next').disabled = !nextSong;
  }
}

export function renderRows() {
  const live = getLiveState();
  const snap = getOrderSnapshot();
  syncOrderUI();
  const activeOrder = getEffectiveSongOrder();
  const query = $('q').value.trim();
  const list = filterSongs(query, query ? 'number' : activeOrder);

  const makeRow = (s) => {
    const row = el('button', `row${s.number === live.groupSong ? ' live' : ''}`);
    row.type = 'button';
    row.append(el('b', null, s.number), el('span', null, s.title));
    row.onclick = () => navigate(`#/song/${s.number}`);
    return row;
  };

  if (!list.length) {
    $('rows').replaceChildren(el('p', 'note', 'No song matches. Try the number.'));
    return;
  }

  if (query) {
    $('rows').replaceChildren(
      el('div', 'list-section-head', 'எல்லா பாடல்களிலும் தேடல்'),
      ...list.map(makeRow),
    );
    return;
  }

  if (activeOrder === 'sung' && snap?.order?.length) {
    const sungSet = new Set(snap.order.slice(0, snap.sungCount || 0).map(Number));
    const sungList = list.filter((s) => sungSet.has(s.number));
    const otherList = list.filter((s) => !sungSet.has(s.number));
    const nodes = [];
    if (sungList.length) {
      nodes.push(el('div', 'list-section-head', 'அதிகம் பாடியவை'), ...sungList.map(makeRow));
    }
    if (otherList.length) {
      nodes.push(el('div', 'list-section-head', 'மற்ற பாடல்கள்'), ...otherList.map(makeRow));
    }
    $('rows').replaceChildren(...nodes);
    return;
  }

  $('rows').replaceChildren(...list.map(makeRow));
}

export function renderList() {
  $('q').value = '';
  setVisibleScreen('list');
  renderRows();
  window.scrollTo(0, 0);
}

export function renderSong(number) {
  const song = getSong(number);
  if (!song) {
    renderStatus(`Song ${number} is not in this book.`, 'Browse all songs', () => navigate('#/songs'));
    return;
  }

  currentSong = number;
  if (bannerSong === number) {
    hideLiveBanner();
  }
  recordRecentSong(number);
  setVisibleScreen('song');

  const live = getLiveState();
  const page = $('page');
  renderSongBody(page, song);

  const activeOrder = getEffectiveSongOrder();
  const prevSong = getAdjacentSong(number, -1, activeOrder);
  const nextSong = getAdjacentSong(number, 1, activeOrder);
  $('prev').disabled = !prevSong;
  $('next').disabled = !nextSong;

  renderLiveChrome();
  fitSongLines(page);
  $('song').scrollTop = 0;

  if (isAdminUser() && $('goLive').checked) {
    if (skipNextAdminDebounceFor === number) {
      skipNextAdminDebounceFor = null;
    } else if (number !== live.groupSong) {
      scheduleAdminSong(number, setAdminStatus);
    }
  }
}

export function renderAdmin() {
  setVisibleScreen('admin');
  const container = $('admin');

  if (!isLiveConfigured) {
    const card = el('div', 'empty-card');
    card.append(
      el('p', null, 'Live sync is not configured.'),
      btn('alt', 'Back to songbook', () => navigate('#/')),
    );
    container.replaceChildren(card);
    window.scrollTo(0, 0);
    return;
  }

  if (isAdminUser()) {
    const card = el('div', 'admin-card');
    const fontBox = el('div', 'font-box');
    const fontStatus = el('p', 'note');
    const sample = el('div', 'font-sample');
    sample.append(
      el('div', null, 'சருவத்தையும் படைத்தாண்ட சருவ வல்லவர் - இங்கு'),
      el('div', null, 'தாழ்மையுள்ள தாய்மடியில் தலைசாய்க்கலானார்'),
    );

    const drawFontButtons = () => {
      const buttons = FONT_PRESETS.map((preset) => {
        const b = btn('font-btn', '', async () => {
          applyFontPreset(preset.id);
          drawFontButtons();
          fontStatus.textContent = 'Saving font…';
          const res = await saveAppSetting('font', preset.id);
          fontStatus.textContent = res.synced
            ? `Saved "${preset.name}" for all devices`
            : `Active "${preset.name}" on this device`;
        });
        b.style.fontFamily = preset.family;
        b.style.fontWeight = String(preset.weight);
        b.setAttribute('aria-pressed', String(fontPresetId === preset.id));
        const left = el('div');
        left.append(el('div', null, preset.name), el('small', 'line-hint', preset.note));
        b.append(left, el('span', null, fontPresetId === preset.id ? '✓' : ''));
        return b;
      });
      fontBox.replaceChildren(
        el('span', 'stanza-title', 'Songbook Font (Dark & Easy to Read)'),
        sample,
        ...buttons,
        fontStatus,
      );
    };
    drawFontButtons();

    const statsBox = el('div', 'font-box');
    const todayKolkata = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    let countsByDay = { [todayKolkata]: {} };
    let selectedDay = todayKolkata;

    const daySelect = document.createElement('select');
    daySelect.className = 'field';
    daySelect.setAttribute('aria-label', 'Previous days');

    const statsSummary = el('p', 'note');
    const statsList = el('div');

    const getRankedForDay = (day) => {
      const dayMap = countsByDay[day] || {};
      return Object.entries(dayMap)
        .map(([numStr, count]) => {
          const number = Number(numStr);
          return {
            number,
            title: getSong(number)?.title || `Song ${number}`,
            count: Number(count),
          };
        })
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count || a.number - b.number)
        .map((r, idx) => ({ rank: idx + 1, ...r }));
    };

    const drawStats = () => {
      const days = Array.from(new Set([todayKolkata, ...Object.keys(countsByDay)])).sort().reverse();
      daySelect.replaceChildren(
        ...days.map((d) => {
          const opt = document.createElement('option');
          opt.value = d;
          opt.textContent = d === todayKolkata ? `${d} (Today)` : d;
          return opt;
        }),
      );
      daySelect.value = selectedDay;

      const ranked = getRankedForDay(selectedDay);
      const total = ranked.reduce((sum, r) => sum + r.count, 0);
      statsSummary.textContent = `${selectedDay} · Total broadcasts: ${total}`;

      if (!ranked.length) {
        statsList.replaceChildren(el('p', 'note', 'No songs broadcast yet today'));
        return;
      }

      statsList.replaceChildren(
        ...ranked.map((r) => {
          const row = el('div', 'stats-row');
          row.append(
            el('span', 'stats-rank', `#${r.rank}`),
            el('b', null, r.number),
            el('span', null, r.title),
            el('span', 'stats-count', `${r.count}×`),
          );
          return row;
        }),
      );
    };

    daySelect.onchange = () => {
      selectedDay = daySelect.value;
      drawStats();
    };

    const exportGrid = el('div', 'grid-2');
    exportGrid.append(
      btn('alt', 'Export CSV', () => {
        const ranked = getRankedForDay(selectedDay);
        const csv = [
          'rank,song_number,title,count',
          ...ranked.map((r) => `${r.rank},${r.number},"${r.title.replace(/"/g, '""')}",${r.count}`),
        ].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `most-sung-${selectedDay}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      }),
      btn('alt', 'Export JSON', () => {
        const ranked = getRankedForDay(selectedDay);
        const blob = new Blob([JSON.stringify({ date: selectedDay, songs: ranked }, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `most-sung-${selectedDay}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }),
    );

    const orderStatus = el('p', 'note');
    const orderInfo = el('p', 'note');
    const refreshOrderStatus = () => {
      const snap = getOrderSnapshot();
      if (snap?.appliedAt) {
        const dt = new Date(snap.appliedAt).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        orderInfo.textContent = `Last applied: ${dt} · ${snap.sungCount ?? 0} songs ranked`;
      } else {
        orderInfo.textContent = 'Not applied (using book order)';
      }
    };
    refreshOrderStatus();

    const buildSevenDayOrder = () => {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - (DAYS_WINDOW - 1));
      const cutoffStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(cutoff);
      const totals = new Map();
      const missingNumbers = new Set();

      for (const [day, dayMap] of Object.entries(countsByDay)) {
        if (day < cutoffStr) continue;
        for (const [numStr, cnt] of Object.entries(dayMap || {})) {
          const num = Number(numStr);
          if (!getSong(num)) {
            missingNumbers.add(num);
            continue;
          }
          totals.set(num, (totals.get(num) || 0) + Number(cnt));
        }
      }

      const sung = Array.from(totals.entries())
        .filter(([, cnt]) => cnt > 0)
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .map(([num]) => num);
      const sungSet = new Set(sung);
      const unsung = getSongs()
        .map((s) => s.number)
        .filter((num) => !sungSet.has(num));

      return {
        order: [...sung, ...unsung],
        sungCount: sung.length,
        missingNumbers: Array.from(missingNumbers).sort((a, b) => a - b),
      };
    };

    const applyOrderBtn = btn('cta', 'Apply this order to the songbook', async () => {
      const { order: nextOrder, sungCount, missingNumbers } = buildSevenDayOrder();
      if (sungCount === 0) {
        orderStatus.className = 'admin-err';
        orderStatus.textContent = 'No most-sung data to apply yet.';
        return;
      }
      const snapshot = {
        order: nextOrder,
        sungCount,
        appliedAt: new Date().toISOString(),
      };
      orderStatus.className = 'note';
      orderStatus.textContent = 'Saving…';
      const res = await saveAppSetting('song_order', JSON.stringify(snapshot));
      if (!res.synced) {
        orderStatus.className = 'admin-err';
        orderStatus.textContent = `Failed to apply: ${res.error || 'Unknown error'}`;
        return;
      }
      const verifyRes = await readAppSetting('song_order');
      if (verifyRes.error || !verifyRes.data) {
        orderStatus.className = 'admin-err';
        orderStatus.textContent = `Write could not be verified: ${verifyRes.error || 'Empty row'}`;
        return;
      }
      setOrderSnapshot(snapshot);
      onOrderSnapshotChange();
      refreshOrderStatus();
      const missingNote = missingNumbers.length ? ` (Ignored missing: ${missingNumbers.join(', ')})` : '';
      orderStatus.className = 'admin-ok';
      orderStatus.textContent = `Saved ✓ · ${sungCount} songs ranked${missingNote}`;
    });

    const resetOrderBtn = btn('alt', 'Reset to book order', async () => {
      orderStatus.className = 'note';
      orderStatus.textContent = 'Resetting…';
      const res = await saveAppSetting('song_order', '');
      if (!res.synced) {
        orderStatus.className = 'admin-err';
        orderStatus.textContent = `Failed to reset: ${res.error || 'Unknown error'}`;
        return;
      }
      setOrderSnapshot(null);
      onOrderSnapshotChange();
      refreshOrderStatus();
      orderStatus.className = 'admin-ok';
      orderStatus.textContent = 'Reset to book order for all devices.';
    });

    statsBox.append(
      el('span', 'stanza-title', 'Most sung today'),
      daySelect,
      statsSummary,
      statsList,
      exportGrid,
      orderInfo,
      applyOrderBtn,
      resetOrderBtn,
      orderStatus,
    );
    drawStats();

    fetchBroadcastCounts().then((remote) => {
      if (remote && Object.keys(remote).length) {
        countsByDay = remote;
        drawStats();
      }
    });

    card.append(
      el('h2', null, 'Admin'),
      el('p', 'note', 'Signed in as admin.'),
      btn('cta', `Manage & edit songs (${getSongs().length})`, () => navigate('#/admin/songs')),
      btn('alt', '+ Add new song', () => navigate('#/admin/new')),
      btn('alt', 'Open songbook', () => navigate('#/')),
      statsBox,
      fontBox,
      btn('alt', 'Sign out', async () => {
        await signOutAdmin();
        renderAdmin();
      }),
    );
    container.replaceChildren(card);
    window.scrollTo(0, 0);
    return;
  }

  const card = el('div', 'admin-card');
  const form = document.createElement('form');

  const emailInput = document.createElement('input');
  emailInput.type = 'email';
  emailInput.id = 'adminEmail';
  emailInput.className = 'field';
  emailInput.required = true;
  emailInput.autocomplete = 'email';

  const passInput = document.createElement('input');
  passInput.type = 'password';
  passInput.id = 'adminPass';
  passInput.className = 'field';
  passInput.required = true;
  passInput.autocomplete = 'current-password';

  const emailLabel = el('label');
  emailLabel.append(el('span', null, 'Email'), emailInput);

  const passLabel = el('label');
  passLabel.append(el('span', null, 'Password'), passInput);

  const errEl = el('p', 'admin-err');
  errEl.hidden = true;

  const submitBtn = el('button', 'cta', 'Sign in');
  submitBtn.type = 'submit';

  form.onsubmit = async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
    const res = await signInAdmin(emailInput.value, passInput.value);
    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign in';
    if (!res.ok) {
      errEl.textContent = res.message;
      errEl.hidden = false;
      return;
    }
    navigate('#/');
  };

  form.append(emailLabel, passLabel, errEl, submitBtn);
  card.append(el('h2', null, 'Admin Sign In'), form);
  container.replaceChildren(card);
  window.scrollTo(0, 0);
}

export function renderAdminSongs() {
  if (!isAdminUser()) {
    renderAdmin();
    return;
  }
  setVisibleScreen('admin');
  const container = $('admin');
  const card = el('div', 'admin-card');

  const head = el('div', 'editor-head');
  head.append(
    el('h2', null, 'Manage Songs'),
    btn('back-btn', '‹ Admin', () => navigate('#/admin')),
  );

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search number or title';
  searchInput.setAttribute('aria-label', 'Search songs to edit');

  const rowsWrap = el('div');
  const drawRows = () => {
    const list = filterSongs(searchInput.value, 'number');
    const items = list.map((s) => {
      const r = el('button', 'row');
      r.type = 'button';
      const stanzaCount = `${s.blocks.length} stanzas${isSongCustomized(s.number) ? ' · Edited' : ''}`;
      r.append(el('b', null, s.number), el('span', null, s.title), el('span', 'row-meta', stanzaCount));
      r.onclick = () => navigate(`#/admin/edit/${s.number}`);
      return r;
    });
    if (!items.length) items.push(el('p', 'note', 'No matching songs.'));
    rowsWrap.replaceChildren(...items);
  };
  searchInput.oninput = drawRows;
  drawRows();

  const exportBtn = btn('alt', 'Download songs.json', () => {
    const blob = new Blob([buildSongsJsonExport()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'songs.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  const stack = el('div', 'editor-stack');
  stack.append(
    head,
    btn('cta', '+ Add new song', () => navigate('#/admin/new')),
    exportBtn,
    searchInput,
    rowsWrap,
  );
  card.append(stack);
  container.replaceChildren(card);
  window.scrollTo(0, 0);
}

const PRESET_LABELS = ['பல்லவி', 'அனுபல்லவி', 'சரணம்', 'சரணங்கள்'];

export function renderAdminEdit(numberOrNull) {
  if (!isAdminUser()) {
    renderAdmin();
    return;
  }
  setVisibleScreen('admin');
  const container = $('admin');
  const isNew = numberOrNull == null;
  const existing = isNew ? null : getSong(numberOrNull);

  if (!isNew && !existing) {
    const card = el('div', 'empty-card');
    card.append(
      el('p', null, `Song ${numberOrNull} does not exist yet.`),
      btn('cta', `Create song ${numberOrNull}`, () => navigate('#/admin/new')),
      btn('alt', 'Manage songs', () => navigate('#/admin/songs')),
    );
    container.replaceChildren(card);
    return;
  }

  const draft = existing
    ? JSON.parse(JSON.stringify(existing))
    : {
        number: getNextAvailableNumber(),
        title: '',
        indexNo: null,
        lang: 'ta',
        note: '',
        blocks: [
          { label: 'பல்லவி', n: null, lines: [''], cue: '' },
          { label: null, n: 1, lines: [''], cue: '' },
        ],
      };

  const card = el('div', 'admin-card');
  const stack = el('div', 'editor-stack');

  const head = el('div', 'editor-head');
  head.append(
    el('h2', null, isNew ? 'Add New Song' : `Edit Song #${existing.number}`),
    btn('back-btn', '‹ Songs', () => navigate('#/admin/songs')),
  );

  const numInput = document.createElement('input');
  numInput.type = 'number';
  numInput.min = '1';
  numInput.max = '999';
  numInput.className = 'field';
  numInput.value = String(draft.number);

  const idxInput = document.createElement('input');
  idxInput.type = 'number';
  idxInput.min = '1';
  idxInput.className = 'field';
  idxInput.placeholder = 'Optional';
  idxInput.value = draft.indexNo != null ? String(draft.indexNo) : '';

  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.className = 'field';
  titleInput.placeholder = 'Song title';
  titleInput.value = draft.title || '';

  const noteInput = document.createElement('input');
  noteInput.type = 'text';
  noteInput.className = 'field';
  noteInput.placeholder = 'Optional raga / tune note';
  noteInput.value = draft.note || '';

  const metaGrid = el('div', 'grid-2');
  const numLabel = el('label', 'field-label');
  numLabel.append(el('span', null, 'Song #'), numInput);
  const idxLabel = el('label', 'field-label');
  idxLabel.append(el('span', null, 'Book index #'), idxInput);
  metaGrid.append(numLabel, idxLabel);

  const titleLabel = el('label', 'field-label');
  titleLabel.append(el('span', null, 'Title'), titleInput);

  const noteLabel = el('label', 'field-label');
  noteLabel.append(el('span', null, 'Note / Raga'), noteInput);

  const stanzasWrap = el('div', 'editor-stack');
  const previewWrap = el('div', 'preview-article');
  const msgEl = el('p', 'admin-err');
  msgEl.hidden = true;

  const buildCleanSong = () => {
    const num = Number(numInput.value);
    const title = titleInput.value.trim();
    const firstLine = draft.blocks.flatMap((b) => b.lines).find((l) => l.trim()) || '';
    const blocks = draft.blocks
      .map((b) => ({
        label: b.label ? b.label.trim() : null,
        n: b.n != null && b.n !== '' ? Number(b.n) : null,
        lines: (b.lines || []).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0),
        cue: b.cue ? b.cue.trim() : null,
      }))
      .filter((b) => b.lines.length || b.cue);

    return {
      number: num,
      title: title || firstLine || `Song ${num || ''}`,
      indexNo: idxInput.value ? Number(idxInput.value) : null,
      lang: /^[\x00-\x7F]+$/.test(firstLine) ? 'en' : 'ta',
      note: noteInput.value.trim() || null,
      blocks,
    };
  };

  const updatePreview = () => {
    const clean = buildCleanSong();
    renderSongBody(previewWrap, clean, { showHeaderTitle: true });
    fitSongLines(previewWrap);
  };

  numInput.oninput = updatePreview;
  idxInput.oninput = updatePreview;
  titleInput.oninput = updatePreview;
  noteInput.oninput = updatePreview;

  const renderStanzas = () => {
    stanzasWrap.replaceChildren(
      ...draft.blocks.map((block, idx) => {
        const sc = el('div', 'stanza-card');
        const top = el('div', 'stanza-top');
        const name = block.label || (block.n ? `Verse ${block.n}` : `Stanza ${idx + 1}`);
        top.append(el('span', 'stanza-title', `${idx + 1}. ${name}`));

        const btns = el('div', 'stanza-btns');
        const upBtn = btn('', '↑', () => {
          if (idx === 0) return;
          [draft.blocks[idx - 1], draft.blocks[idx]] = [draft.blocks[idx], draft.blocks[idx - 1]];
          renderStanzas();
          updatePreview();
        });
        upBtn.disabled = idx === 0;
        upBtn.setAttribute('aria-label', 'Move stanza up');

        const downBtn = btn('', '↓', () => {
          if (idx === draft.blocks.length - 1) return;
          [draft.blocks[idx + 1], draft.blocks[idx]] = [draft.blocks[idx], draft.blocks[idx + 1]];
          renderStanzas();
          updatePreview();
        });
        downBtn.disabled = idx === draft.blocks.length - 1;
        downBtn.setAttribute('aria-label', 'Move stanza down');

        const rmBtn = btn('', '✕', () => {
          if (draft.blocks.length <= 1) return;
          draft.blocks.splice(idx, 1);
          renderStanzas();
          updatePreview();
        });
        rmBtn.disabled = draft.blocks.length <= 1;
        rmBtn.setAttribute('aria-label', 'Remove stanza');

        btns.append(upBtn, downBtn, rmBtn);
        top.append(btns);

        const meta = el('div', 'stanza-meta');
        const labelSelect = document.createElement('select');
        labelSelect.className = 'field';
        const isPreset = !block.label || PRESET_LABELS.includes(block.label);
        const options = [
          { value: '', text: 'Label: None' },
          ...PRESET_LABELS.map((l) => ({ value: l, text: l })),
          { value: '__custom__', text: 'Custom…' },
        ];
        options.forEach((o) => {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.text;
          labelSelect.append(opt);
        });
        labelSelect.value = isPreset ? block.label || '' : '__custom__';

        const customLabelInput = document.createElement('input');
        customLabelInput.type = 'text';
        customLabelInput.className = 'field';
        customLabelInput.placeholder = 'Custom label';
        customLabelInput.value = !isPreset ? block.label : '';
        customLabelInput.hidden = isPreset;

        labelSelect.onchange = () => {
          if (labelSelect.value === '__custom__') {
            customLabelInput.hidden = false;
            block.label = customLabelInput.value;
          } else {
            customLabelInput.hidden = true;
            block.label = labelSelect.value || null;
          }
          updatePreview();
        };
        customLabelInput.oninput = () => {
          block.label = customLabelInput.value || null;
          updatePreview();
        };

        const verseNumInput = document.createElement('input');
        verseNumInput.type = 'number';
        verseNumInput.min = '1';
        verseNumInput.className = 'field';
        verseNumInput.placeholder = 'Verse #';
        verseNumInput.value = block.n != null ? String(block.n) : '';
        verseNumInput.oninput = () => {
          block.n = verseNumInput.value ? Number(verseNumInput.value) : null;
          top.firstChild.textContent = `${idx + 1}. ${block.label || (block.n ? `Verse ${block.n}` : `Stanza ${idx + 1}`)}`;
          updatePreview();
        };

        meta.append(labelSelect, verseNumInput);

        const linesArea = document.createElement('textarea');
        linesArea.className = 'textarea';
        linesArea.placeholder = 'One printed line per row';
        linesArea.value = (block.lines || []).join('\n');
        linesArea.rows = Math.max(2, Math.min(8, (block.lines || []).length + 1));

        const hint = el('p', 'line-hint');
        const refreshHint = () => {
          const nonEmpty = (block.lines || []).filter((l) => l.trim().length > 0);
          const maxLen = nonEmpty.reduce((m, l) => Math.max(m, l.trim().length), 0);
          hint.classList.toggle('warn', maxLen > 56);
          if (!nonEmpty.length) {
            hint.textContent = 'Enter one lyric line per row.';
          } else if (maxLen > 56) {
            hint.textContent = `${nonEmpty.length} lines · longest ${maxLen} chars (long line — consider splitting for mobile)`;
          } else {
            hint.textContent = `${nonEmpty.length} lines · longest ${maxLen} chars — fits 1 line cleanly`;
          }
        };
        refreshHint();

        linesArea.oninput = () => {
          block.lines = linesArea.value.split(/\r?\n/);
          linesArea.rows = Math.max(2, Math.min(8, block.lines.length));
          refreshHint();
          updatePreview();
        };

        const cueInput = document.createElement('input');
        cueInput.type = 'text';
        cueInput.className = 'field';
        cueInput.placeholder = 'Refrain cue (optional, e.g. சமாதானம்)';
        cueInput.value = block.cue || '';
        cueInput.oninput = () => {
          block.cue = cueInput.value || null;
          updatePreview();
        };

        sc.append(top, meta, customLabelInput, linesArea, hint, cueInput);
        return sc;
      }),
    );
  };

  renderStanzas();
  updatePreview();

  const nextVerseNumber = () => {
    const nums = draft.blocks.map((b) => Number(b.n)).filter((n) => Number.isFinite(n) && n > 0);
    return nums.length ? Math.max(...nums) + 1 : 1;
  };

  const addGrid = el('div', 'grid-2');
  addGrid.append(
    btn('alt', '+ Add Stanza', () => {
      const lastCue = draft.blocks.at(-1)?.cue || '';
      draft.blocks.push({ label: null, n: nextVerseNumber(), lines: [''], cue: lastCue });
      renderStanzas();
      updatePreview();
    }),
    btn('alt', '+ Add Pallavi', () => {
      draft.blocks.push({ label: 'பல்லவி', n: null, lines: [''], cue: '' });
      renderStanzas();
      updatePreview();
    }),
  );

  const saveBtn = btn('cta', 'Save song', async () => {
    msgEl.hidden = true;
    const clean = buildCleanSong();
    if (!Number.isInteger(clean.number) || clean.number < 1 || clean.number > 999) {
      msgEl.className = 'admin-err';
      msgEl.textContent = 'Song number must be between 1 and 999.';
      msgEl.hidden = false;
      return;
    }
    if (!titleInput.value.trim()) {
      msgEl.className = 'admin-err';
      msgEl.textContent = 'Please enter a song title.';
      msgEl.hidden = false;
      return;
    }
    if (!clean.blocks.length) {
      msgEl.className = 'admin-err';
      msgEl.textContent = 'Add at least one stanza line.';
      msgEl.hidden = false;
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    const res = await saveAdminSong(clean);
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save song';

    msgEl.className = res.ok ? 'admin-ok' : 'admin-err';
    msgEl.textContent = res.message;
    msgEl.hidden = false;

    if (res.ok) {
      setAdminStatus(`Saved song ${clean.number}`);
    }
  });

  const viewSavedBtn = btn('alt', 'Open song in reader', () => {
    const n = Number(numInput.value);
    if (getSong(n)) navigate(`#/song/${n}`);
  });

  stack.append(
    head,
    metaGrid,
    titleLabel,
    noteLabel,
    el('span', 'stanza-title', 'Stanzas'),
    stanzasWrap,
    addGrid,
    el('span', 'stanza-title', 'Mobile Preview'),
    previewWrap,
    msgEl,
    saveBtn,
    viewSavedBtn,
  );

  if (!isNew) {
    stack.append(
      btn('danger-btn', `Remove song #${existing.number}`, () => {
        openSheet(
          el('h2', null, `Remove song #${existing.number}?`),
          el('p', 'note', existing.title),
          btn('cta', 'Yes, remove', async () => {
            closeSheet();
            await deleteAdminSong(existing.number);
            navigate('#/admin/songs');
          }),
          btn('alt', 'Cancel', closeSheet),
        );
      }),
    );
  }

  card.append(stack);
  container.replaceChildren(card);
  window.scrollTo(0, 0);
}

export function renderStatus(message, actionLabel, onAction) {
  setVisibleScreen('statusView');
  const card = el('div', 'empty-card');
  card.append(el('p', null, message));
  if (actionLabel && onAction) {
    card.append(btn('cta', actionLabel, onAction));
  }
  $('statusView').replaceChildren(card);
  window.scrollTo(0, 0);
}

function renderFitPill(buttonEl) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 14');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (fitLines) {
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l.setAttribute('x1', '1');
    l.setAttribute('y1', '7');
    l.setAttribute('x2', '15');
    l.setAttribute('y2', '7');
    svg.append(l);
  } else {
    const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l1.setAttribute('x1', '1');
    l1.setAttribute('y1', '4');
    l1.setAttribute('x2', '12');
    l1.setAttribute('y2', '4');
    const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l2.setAttribute('x1', '1');
    l2.setAttribute('y1', '10');
    l2.setAttribute('x2', '10');
    l2.setAttribute('y2', '10');
    svg.append(l1, l2);
  }
  buttonEl.replaceChildren(svg, el('span', null, fitLines ? 'ஒரே வரி' : 'பல வரி'));
  buttonEl.setAttribute('aria-pressed', String(fitLines));
}

function attachSwipe() {
  let startX = 0;
  let startY = 0;
  let tracking = false;

  $('song').addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1 || !$('modal').hidden) {
        tracking = false;
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    },
    { passive: true },
  );

  $('song').addEventListener(
    'touchend',
    (e) => {
      if (!tracking || e.changedTouches.length !== 1 || currentView !== 'song') return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const target = getAdjacentSong(currentSong, dx < 0 ? 1 : -1);
      if (target) {
        navigate(`#/song/${target.number}`);
      }
    },
    { passive: true },
  );
}

function attachPinchZoom() {
  let startDist = 0;
  let startSize = fontSize;

  const dist = (touches) => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  };

  $('song').addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        startDist = dist(e.touches);
        startSize = fontSize;
      }
    },
    { passive: true },
  );

  $('song').addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length !== 2 || !startDist || currentView !== 'song') return;
      const scale = dist(e.touches) / startDist;
      const next = Math.round(startSize * scale);
      if (next !== fontSize) {
        setFontSize(next);
      }
    },
    { passive: true },
  );

  $('song').addEventListener(
    'touchend',
    (e) => {
      if (e.touches.length < 2) startDist = 0;
    },
    { passive: true },
  );
}

export function initUI() {
  applyFontSize(0);
  applyFontPreset(fontPresetId, { persist: false });
  const initialTheme =
    store.get('theme') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(initialTheme);

  const savedFollow = store.get('followAdmin');
  $('followAdmin').checked = savedFollow === 'true';
  $('followAdmin').onchange = () => {
    store.set('followAdmin', $('followAdmin').checked ? 'true' : 'false');
  };

  $('homeBtn').onclick = () => navigate('#/');
  $('songsBtn').onclick = () => navigate('#/songs');
  $('homeTabMost').onclick = () => {
    setSongOrder('sung');
    navigate('#/songs');
  };
  $('homeTabNo').onclick = () => {
    setSongOrder('number');
    navigate('#/songs');
  };
  $('homeTabAz').onclick = () => {
    setSongOrder('book');
    navigate('#/songs');
  };
  $('indexBtn').onclick = (e) => {
    e.stopPropagation();
    openIndexSheet();
  };

  $('adminEditThis').onclick = () => {
    if (currentSong != null) navigate(`#/admin/edit/${currentSong}`);
  };
  $('adminManageSongs').onclick = () => navigate('#/admin/songs');
  $('adminAddSong').onclick = () => navigate('#/admin/new');

  $('now').onclick = () => {
    const groupSong = getLiveState().groupSong;
    if (groupSong != null) {
      navigate(`#/song/${groupSong}`);
    }
  };

  $('prev').onclick = () => {
    const target = getAdjacentSong(currentSong, -1, getEffectiveSongOrder());
    if (target) navigate(`#/song/${target.number}`);
  };
  $('next').onclick = () => {
    const target = getAdjacentSong(currentSong, 1, getEffectiveSongOrder());
    if (target) navigate(`#/song/${target.number}`);
  };

  const openShareConfirm = (e) => {
    e?.stopPropagation?.();
    const n = currentSong;
    const song = getSong(n);
    if (!song) return;
    openCenteredSheet(
      el('h2', null, 'இந்தப் பாடலை எல்லோருக்கும் பகிரவா?'),
      el('div', 'num', n),
      el('p', 'note', song.title),
      btn('btn-pine', 'ஆம், பகிரவும்', async () => {
        closeSheet();
        sendingShare = true;
        shareErrorUntil = 0;
        updateShareButton();

        let ok = false;
        if (isAdminUser()) {
          ok = await sendAdminSongNow(n, setAdminStatus);
        } else {
          const res = await suggestSong(n);
          ok = Boolean(res.ok);
        }

        sendingShare = false;
        if (ok) {
          triggerBroadcastLock();
          showSimpleToast('பகிரப்பட்டது ✓', 3000);
        } else {
          shareErrorUntil = Date.now() + 3000;
          updateShareButton();
          clearTimeout(shareErrTimer);
          shareErrTimer = window.setTimeout(() => {
            shareErrorUntil = 0;
            updateShareButton();
          }, 3000);
        }
      }),
      btn('alt', 'வேண்டாம்', closeSheet),
    );
  };

  $('share').onclick = openShareConfirm;
  $('liveBanner').onclick = () => {
    if (bannerSong != null) {
      const target = bannerSong;
      hideLiveBanner();
      navigate(`#/song/${target}`);
    }
  };

  $('goLive').onchange = () => {
    if (!$('goLive').checked) {
      cancelPendingAdminSong();
    }
  };
  $('allowSuggest').onchange = async () => {
    const targetVal = $('allowSuggest').checked;
    const ok = await setSuggestionsEnabled(targetVal, setAdminStatus);
    if (!ok) {
      $('allowSuggest').checked = !targetVal;
    }
  };
  $('adminSignOut').onclick = async () => {
    await signOutAdmin();
    if (currentView === 'admin') {
      renderAdmin();
    }
  };

  $('q').oninput = renderRows;
  $('byMost').onclick = () => {
    setSongOrder('sung');
    renderRows();
  };
  $('byNo').onclick = () => {
    setSongOrder('number');
    renderRows();
  };
  $('byAz').onclick = () => {
    setSongOrder('book');
    renderRows();
  };
  syncOrderUI();

  const syncFitPills = () => {
    renderFitPill($('fitToggle'));
  };
  syncFitPills();

  const toggleFit = (e) => {
    e.stopPropagation();
    fitLines = !fitLines;
    store.set('fitLines', fitLines ? 'true' : 'false');
    syncFitPills();
    if (currentView === 'song') fitSongLines($('page'));
  };
  $('fitToggle').onclick = toggleFit;

  $('bigger').onclick = () => applyFontSize(2);
  $('smaller').onclick = () => applyFontSize(-2);
  $('theme').onclick = () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  };

  $('modal').onclick = (e) => {
    if (e.target === $('modal')) closeSheet();
  };
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('modal').hidden) closeSheet();
  });
  window.addEventListener('hashchange', () => {
    if (!$('modal').hidden) closeSheet();
  });

  window.addEventListener('resize', () => {
    if (currentView !== 'song') return;
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => fitSongLines($('page')));
  });

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (currentView === 'song') fitSongLines($('page'));
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentView === 'song') {
      acquireWakeLock();
    } else if (document.visibilityState === 'hidden') {
      releaseWakeLock();
    }
  });

  attachSwipe();
  attachPinchZoom();
  renderLiveChrome();
}
