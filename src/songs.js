const LOCAL_EDITS_KEY = 'songbook_local_edits';
const ORDER_SNAPSHOT_KEY = 'songbook_order_snapshot';

let baseSongs = [];
let songs = [];
let bookTitle = 'கிறிஸ்துமஸ் பாடல்கள்';
let remoteEdits = new Map();
let localEdits = readLocalEdits();
let orderSnapshot = readOrderSnapshot();
let onSongsChange = () => {};

function readOrderSnapshot() {
  try {
    const raw = window.localStorage.getItem(ORDER_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.order) ? parsed : null;
  } catch {
    return null;
  }
}

export function getOrderSnapshot() {
  return orderSnapshot;
}

export function setOrderSnapshot(snapshot) {
  if (snapshot && Array.isArray(snapshot.order) && snapshot.order.length) {
    orderSnapshot = snapshot;
    try {
      window.localStorage.setItem(ORDER_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage errors.
    }
  } else {
    orderSnapshot = null;
    try {
      window.localStorage.removeItem(ORDER_SNAPSHOT_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
}

function readLocalEdits() {
  try {
    const raw = window.localStorage.getItem(LOCAL_EDITS_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    return new Map(Object.entries(parsed).map(([k, v]) => [Number(k), v]));
  } catch {
    return new Map();
  }
}

function writeLocalEdits() {
  try {
    const obj = {};
    for (const [k, v] of localEdits.entries()) {
      obj[k] = v;
    }
    window.localStorage.setItem(LOCAL_EDITS_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors.
  }
}

const TAMIL_CONSONANTS = {
  க: 'k', ங: 'ng', ச: 's', ஞ: 'ny', ட: 't', ண: 'n',
  த: 'th', ந: 'n', ன: 'n', ப: 'p', ம: 'm', ய: 'y',
  ர: 'r', ற: 'r', ல: 'l', ள: 'l', ழ: 'zh', வ: 'v',
  ஷ: 'sh', ஸ: 's', ஹ: 'h', ஜ: 'j', ஶ: 'sh',
};

const TAMIL_VOWELS = {
  அ: 'a', ஆ: 'aa', இ: 'i', ஈ: 'ee', உ: 'u', ஊ: 'oo',
  எ: 'e', ஏ: 'ye', ஐ: 'ai', ஒ: 'o', ஓ: 'oo', ஔ: 'au',
};

const TAMIL_SIGNS = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo',
  'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au',
};

/**
 * Transliterate Tamil Unicode text into phonetic Latin for search indexing.
 */
export function tamilToLatin(text) {
  const chars = Array.from(String(text || '').normalize('NFC'));
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (TAMIL_CONSONANTS[ch]) {
      const next = chars[i + 1];
      if (next === '்') {
        out += TAMIL_CONSONANTS[ch];
        i += 1;
      } else if (TAMIL_SIGNS[next]) {
        out += TAMIL_CONSONANTS[ch] + TAMIL_SIGNS[next];
        i += 1;
      } else {
        out += `${TAMIL_CONSONANTS[ch]}a`;
      }
    } else if (TAMIL_VOWELS[ch]) {
      out += TAMIL_VOWELS[ch];
    } else if (ch === 'ஃ') {
      out += 'h';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Canonicalize English/transliterated spellings so common variants match identically.
 */
export function normalizePhonetic(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/ph/g, 'p')
    .replace(/bh/g, 'p')
    .replace(/b/g, 'p')
    .replace(/dh/g, 't')
    .replace(/th/g, 't')
    .replace(/d/g, 't')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'k')
    .replace(/g/g, 'k')
    .replace(/ch/g, 's')
    .replace(/sh/g, 's')
    .replace(/zh/g, 'l')
    .replace(/ny/g, 'n')
    .replace(/ng/g, 'n')
    .replace(/w/g, 'v')
    .replace(/y(?=[ei])/g, '')
    .replace(/aa/g, 'a')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a, b, maxDist) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[b.length];
}

function buildSearchMeta(song) {
  const titleLower = String(song.title || '').toLowerCase();
  const lyricsText = (song.blocks || []).flatMap((b) => b.lines || []).join(' ');
  const lyricsLower = lyricsText.toLowerCase();
  const phoneticTitle = normalizePhonetic(tamilToLatin(song.title));
  const phoneticLyrics = normalizePhonetic(tamilToLatin(lyricsText));
  const phoneticWords = Array.from(
    new Set(`${phoneticTitle} ${phoneticLyrics}`.split(' ').filter((w) => w.length >= 3)),
  );
  return { titleLower, lyricsLower, phoneticTitle, phoneticLyrics, phoneticWords };
}

function rebuildSongs() {
  const map = new Map();
  for (const s of baseSongs) {
    map.set(s.number, s);
  }
  const applyEdit = (num, entry) => {
    if (!entry) return;
    if (entry.deleted) {
      map.delete(num);
    } else if (entry.song) {
      map.set(num, entry.song);
    }
  };
  for (const [num, entry] of remoteEdits.entries()) {
    applyEdit(num, entry);
  }
  for (const [num, entry] of localEdits.entries()) {
    applyEdit(num, entry);
  }
  songs = Array.from(map.values())
    .sort((a, b) => a.number - b.number)
    .map((s) => ({ ...s, _search: buildSearchMeta(s) }));
}

/**
 * Fetch and cache songbook data from public/songs.json.
 * @returns {Promise<Array>}
 */
export async function loadSongs() {
  if (baseSongs.length) return songs;
  const res = await fetch(`${import.meta.env.BASE_URL}songs.json`);
  if (!res.ok) {
    throw new Error(`Could not load songs.json (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.songs)) {
    throw new Error('Invalid songs.json format');
  }
  if (data.title) bookTitle = data.title;
  baseSongs = data.songs;
  rebuildSongs();
  return songs;
}

export function setOnSongsChange(fn) {
  onSongsChange = fn || (() => {});
}

export async function syncRemoteSongEdits(supabase) {
  if (!supabase) return false;
  try {
    const { data, error } = await supabase.from('song_edits').select('number,song,deleted');
    if (error) return false;
    remoteEdits = new Map();
    for (const row of data || []) {
      remoteEdits.set(Number(row.number), { song: row.song, deleted: Boolean(row.deleted) });
    }
    rebuildSongs();
    onSongsChange();
    return true;
  } catch {
    return false;
  }
}

export function subscribeRemoteSongEdits(supabase) {
  if (!supabase) return null;
  try {
    return supabase
      .channel('song-edits-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'song_edits' },
        (payload) => {
          const row = payload.new || payload.old;
          if (!row?.number) return;
          if (payload.eventType === 'DELETE') {
            remoteEdits.delete(Number(row.number));
          } else {
            remoteEdits.set(Number(row.number), {
              song: payload.new.song,
              deleted: Boolean(payload.new.deleted),
            });
          }
          rebuildSongs();
          onSongsChange();
        },
      )
      .subscribe();
  } catch {
    return null;
  }
}

export function applyLocalSongSave(songObj, { syncedRemote = false } = {}) {
  if (syncedRemote) {
    remoteEdits.set(songObj.number, { song: songObj, deleted: false });
    localEdits.delete(songObj.number);
  } else {
    localEdits.set(songObj.number, { song: songObj, deleted: false });
  }
  writeLocalEdits();
  rebuildSongs();
  onSongsChange();
}

export function applyLocalSongDelete(number, { syncedRemote = false } = {}) {
  if (syncedRemote) {
    remoteEdits.set(number, { song: null, deleted: true });
    localEdits.delete(number);
  } else {
    localEdits.set(number, { song: null, deleted: true });
  }
  writeLocalEdits();
  rebuildSongs();
  onSongsChange();
}

export function getBookTitle() {
  return bookTitle;
}

export function getSongs() {
  return songs;
}

export function getSong(number) {
  return songs.find((s) => s.number === number) || null;
}

export function hasBaseSong(number) {
  return baseSongs.some((s) => s.number === number);
}

export function isSongCustomized(number) {
  return localEdits.has(number) || remoteEdits.has(number);
}

export function getNextAvailableNumber() {
  const existing = new Set(songs.map((s) => s.number));
  const max = songs.length ? songs[songs.length - 1].number : 0;
  for (let n = 1; n <= max + 1; n += 1) {
    if (!existing.has(n)) return n;
  }
  return max + 1;
}

export function buildSongsJsonExport() {
  const maxNum = songs.length ? songs[songs.length - 1].number : 0;
  return JSON.stringify(
    {
      title: bookTitle,
      total: Math.max(maxNum, songs.length),
      songs,
    },
    null,
    1,
  );
}

function getOrderComparator(order) {
  if (order === 'sung' && orderSnapshot?.order?.length) {
    const rankMap = new Map(orderSnapshot.order.map((num, idx) => [Number(num), idx]));
    return (a, b) => {
      const ra = rankMap.has(a.number) ? rankMap.get(a.number) : Number.MAX_SAFE_INTEGER;
      const rb = rankMap.has(b.number) ? rankMap.get(b.number) : Number.MAX_SAFE_INTEGER;
      return ra - rb || a.number - b.number;
    };
  }
  if (order === 'book') {
    return (a, b) => {
      const ai = a.indexNo ?? Number.MAX_SAFE_INTEGER;
      const bi = b.indexNo ?? Number.MAX_SAFE_INTEGER;
      return ai - bi || a.number - b.number;
    };
  }
  return (a, b) => a.number - b.number;
}

/**
 * Walk the songs array in the active songOrder.
 */
export function getAdjacentSong(number, delta, order = 'number') {
  const ordered = order === 'number' ? songs : songs.slice().sort(getOrderComparator(order));
  if (!ordered.length) return null;
  const index = ordered.findIndex((s) => s.number === number);
  if (index === -1) {
    return delta > 0 ? ordered[0] : ordered[ordered.length - 1];
  }
  return ordered[index + delta] || null;
}

export function getLastNumber() {
  return songs.length ? songs[songs.length - 1].number : 0;
}

function scoreSongMatch(song, rawQuery, phoneticTokens) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  if (/^\d+$/.test(q)) {
    if (String(song.number) === q) return 100;
    return String(song.number).startsWith(q) ? 90 : 0;
  }

  const meta = song._search || buildSearchMeta(song);
  if (meta.titleLower.includes(q)) return 85;
  if (meta.lyricsLower.includes(q)) return 65;

  if (!phoneticTokens.length) return 0;

  let totalScore = 0;
  for (const tok of phoneticTokens) {
    if (meta.phoneticTitle.includes(tok)) {
      totalScore += 70;
      continue;
    }
    if (meta.phoneticLyrics.includes(tok)) {
      totalScore += 45;
      continue;
    }
    if (tok.length < 4) return 0;
    const maxDist = tok.length >= 7 ? 2 : 1;
    const fuzzyHit = meta.phoneticWords.some((w) => editDistance(tok, w, maxDist) <= maxDist);
    if (!fuzzyHit) return 0;
    totalScore += 20;
  }
  return totalScore;
}

export function filterSongs(query, order = 'number') {
  const q = query.trim();
  const sortFn = getOrderComparator(order);
  if (!q) {
    return songs.slice().sort(sortFn);
  }

  const phoneticTokens = normalizePhonetic(tamilToLatin(q))
    .split(' ')
    .filter(Boolean);

  return songs
    .map((s) => ({ song: s, score: scoreSongMatch(s, q, phoneticTokens) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || sortFn(a.song, b.song))
    .map((item) => item.song);
}
