import {
  buildSongsJsonExport,
  filterSongs,
  getAdjacentSong,
  getLastNumber,
  getNextAvailableNumber,
  getSong,
  getSongs,
  isSongCustomized,
} from './songs.js';
import { navigate } from './router.js';
import { getLiveState, isLiveConfigured, suggestSong } from './live.js';
import {
  cancelPendingAdminSong,
  deleteAdminSong,
  fetchBroadcastCounts,
  isAdminUser,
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
let order = 'number';
let fontSize = Number(store.get('size')) || 21;
let fitLines = store.get('fitLines') !== 'false';
let fontPresetId = store.get('fontPreset') || 'noto-sans';
let wakeSentinel = null;
let toastTimer = null;
let shareMsgTimer = null;
let adminMsgTimer = null;
let barsTimer = null;
let barsVisible = false;
let sendingShare = false;
let skipNextAdminDebounceFor = null;
let resizeRaf = null;

function applyFontSize(delta) {
  fontSize = Math.min(30, Math.max(14, fontSize + delta));
  document.documentElement.style.setProperty('--size', `${fontSize}px`);
  store.set('size', fontSize);
  if (currentView === 'song') {
    fitSongLines($('page'));
  }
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

function applyTheme(themeName) {
  document.documentElement.dataset.theme = themeName;
  store.set('theme', themeName);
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
  const nodes = [el('div', 'num', song.number)];
  if (showHeaderTitle && song.title) {
    nodes.push(el('h2', null, song.title));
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

function hideBars() {
  clearTimeout(barsTimer);
  barsVisible = false;
  document.body.classList.remove('bars-open');
  document.querySelector('header')?.classList.remove('is-visible');
  $('nav')?.classList.remove('is-visible');
}

function scheduleHideBars() {
  clearTimeout(barsTimer);
  barsTimer = window.setTimeout(hideBars, 3000);
}

function showBars() {
  barsVisible = true;
  document.body.classList.add('bars-open');
  document.querySelector('header')?.classList.add('is-visible');
  $('nav')?.classList.add('is-visible');
  scheduleHideBars();
}

function toggleBars() {
  if (barsVisible) {
    hideBars();
  } else {
    showBars();
  }
}

function setVisibleScreen(screenId) {
  if (currentView === 'song' && screenId !== 'song') {
    cancelPendingAdminSong();
  }
  currentView = screenId;
  document.body.classList.toggle('in-reader', screenId === 'song');
  ['home', 'list', 'song', 'admin', 'statusView'].forEach((id) => {
    $(id).hidden = id !== screenId;
  });
  $('nav').hidden = screenId !== 'song';
  $('fitToggle').hidden = screenId !== 'song';
  $('adminEditThis').hidden = !(isAdminUser() && screenId === 'song' && currentSong != null);
  hideBars();
  if (screenId === 'song') {
    acquireWakeLock();
  } else {
    releaseWakeLock();
  }
}

function setShareMsg(message) {
  clearTimeout(shareMsgTimer);
  const node = $('shareMsg');
  if (!message) {
    node.hidden = true;
    node.textContent = '';
    return;
  }
  node.textContent = message;
  node.hidden = false;
  shareMsgTimer = window.setTimeout(() => {
    node.hidden = true;
    node.textContent = '';
  }, 8000);
}

function setAdminStatus(message, isError = false) {
  clearTimeout(adminMsgTimer);
  const node = $('adminMsg');
  node.textContent = message || '';
  node.classList.toggle('err', Boolean(isError));
  if (message && message !== 'Sending…' && message !== 'Saving…') {
    adminMsgTimer = window.setTimeout(() => {
      node.textContent = '';
      node.classList.remove('err');
    }, 5000);
  }
}

function updateShareButton() {
  const live = getLiveState();
  const admin = isAdminUser();
  const share = $('share');
  share.hidden = !live.configured || admin || currentView !== 'song' || currentSong === live.groupSong;
  if (share.hidden) return;
  if (sendingShare) {
    share.disabled = true;
    share.textContent = 'Sending…';
    return;
  }
  if (live.pendingSuggestedSong === currentSong) {
    share.disabled = true;
    share.textContent = 'Sent ✓ waiting for admin';
    return;
  }
  share.disabled = false;
  share.textContent = 'Broadcast to everyone';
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
  now.hidden = !groupSongObj;
  if (groupSongObj) {
    const info = el('div');
    info.append(
      el('small', null, 'The group is singing'),
      el('span', null, `${groupSongObj.number}. ${groupSongObj.title}`),
    );
    now.replaceChildren(info, el('span', 'now-arrow', '›'));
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

export function closeSheet() {
  $('modal').hidden = true;
}

export function openSheet(...nodes) {
  $('sheet').replaceChildren(...nodes);
  $('modal').hidden = false;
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

export function renderRows() {
  const live = getLiveState();
  const list = filterSongs($('q').value, order);
  const rows = list.map((s) => {
    const row = el('button', `row${s.number === live.groupSong ? ' live' : ''}`);
    row.type = 'button';
    row.append(el('b', null, s.number), el('span', null, s.title));
    row.onclick = () => navigate(`#/song/${s.number}`);
    return row;
  });
  if (!rows.length) {
    rows.push(el('p', 'note', 'No song matches. Try the number.'));
  }
  $('rows').replaceChildren(...rows);
}

export function renderList() {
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

  if (currentSong !== number) {
    setShareMsg('');
  }
  currentSong = number;
  recordRecentSong(number);
  setVisibleScreen('song');

  const live = getLiveState();
  const page = $('page');
  renderSongBody(page, song);

  const prevSong = getAdjacentSong(number, -1);
  const nextSong = getAdjacentSong(number, 1);
  $('where').textContent = `${number} / ${getLastNumber()} ▾`;
  $('fsWhere').textContent = `${number} / ${getLastNumber()}`;
  $('prev').disabled = !prevSong;
  $('next').disabled = !nextSong;
  $('fsPrev').hidden = !prevSong;
  $('fsNext').hidden = !nextSong;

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

    statsBox.append(
      el('span', 'stanza-title', 'Most sung today'),
      daySelect,
      statsSummary,
      statsList,
      exportGrid,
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
  $('openPad').onclick = openKeypad;
  $('browseAll').onclick = () => navigate('#/songs');
  $('where').onclick = openKeypad;

  $('adminEditThis').onclick = () => {
    if (currentSong != null) navigate(`#/admin/edit/${currentSong}`);
  };
  $('adminManageSongs').onclick = () => navigate('#/admin/songs');
  $('adminAddSong').onclick = () => navigate('#/admin/new');

  $('now').onclick = () => {
    const groupSong = getLiveState().groupSong;
    if (groupSong != null) navigate(`#/song/${groupSong}`);
  };

  $('prev').onclick = () => {
    const target = getAdjacentSong(currentSong, -1);
    if (target) navigate(`#/song/${target.number}`);
  };
  $('next').onclick = () => {
    const target = getAdjacentSong(currentSong, 1);
    if (target) navigate(`#/song/${target.number}`);
  };

  $('share').onclick = () => {
    const n = currentSong;
    const song = getSong(n);
    if (!song) return;
    openSheet(
      el('h2', null, `Suggest song ${n} to everyone?`),
      el('p', 'note', song.title),
      btn('cta', 'Yes, broadcast', async () => {
        closeSheet();
        setShareMsg('');
        sendingShare = true;
        updateShareButton();
        const res = await suggestSong(n);
        sendingShare = false;
        updateShareButton();
        if (!res.ok) {
          setShareMsg(res.message);
        }
      }),
      btn('alt', 'Cancel', closeSheet),
    );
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
  const setOrder = (nextOrder) => {
    order = nextOrder;
    $('byNo').setAttribute('aria-pressed', String(order === 'number'));
    $('byAz').setAttribute('aria-pressed', String(order === 'index'));
    renderRows();
  };
  $('byNo').onclick = () => setOrder('number');
  $('byAz').onclick = () => setOrder('index');

  const syncFitPills = () => {
    renderFitPill($('fitToggle'));
    renderFitPill($('fsFitToggle'));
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
  $('fsFitToggle').onclick = toggleFit;

  $('fsPrev').onclick = (e) => {
    e.stopPropagation();
    const target = getAdjacentSong(currentSong, -1);
    if (target) navigate(`#/song/${target.number}`);
  };
  $('fsNext').onclick = (e) => {
    e.stopPropagation();
    const target = getAdjacentSong(currentSong, 1);
    if (target) navigate(`#/song/${target.number}`);
  };

  $('bigger').onclick = () => applyFontSize(2);
  $('smaller').onclick = () => applyFontSize(-2);
  $('theme').onclick = () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  };

  $('song').addEventListener('click', () => {
    const sel = window.getSelection?.();
    if (sel && sel.toString().length > 0) return;
    toggleBars();
  });

  const headerEl = document.querySelector('header');
  const navEl = $('nav');
  for (const bar of [headerEl, navEl]) {
    if (!bar) continue;
    bar.addEventListener('click', (e) => {
      e.stopPropagation();
      if (currentView === 'song') scheduleHideBars();
    });
    bar.addEventListener(
      'touchstart',
      (e) => {
        e.stopPropagation();
        if (currentView === 'song') scheduleHideBars();
      },
      { passive: true },
    );
  }

  $('modal').onclick = (e) => {
    if (e.target === $('modal')) closeSheet();
  };
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('modal').hidden) closeSheet();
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
  renderLiveChrome();
}
