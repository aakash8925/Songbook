const LOCAL_EDITS_KEY = 'songbook_local_edits';

let baseSongs = [];
let songs = [];
let bookTitle = 'கிறிஸ்துமஸ் பாடல்கள்';
let remoteEdits = new Map();
let localEdits = readLocalEdits();
let onSongsChange = () => {};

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
  songs = Array.from(map.values()).sort((a, b) => a.number - b.number);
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

/**
 * Walk the songs array rather than number +/- 1 so gaps (e.g. missing 93) are skipped cleanly.
 */
export function getAdjacentSong(number, delta) {
  const index = songs.findIndex((s) => s.number === number);
  if (index === -1) return null;
  return songs[index + delta] || null;
}

export function getLastNumber() {
  return songs.length ? songs[songs.length - 1].number : 0;
}

export function filterSongs(query, order = 'number') {
  const q = query.trim().toLowerCase();
  const isDigits = /^\d+$/.test(q);
  return songs
    .filter((s) => {
      if (!q) return true;
      return isDigits
        ? String(s.number).startsWith(q)
        : s.title.toLowerCase().includes(q);
    })
    .slice()
    .sort((a, b) => {
      if (order === 'number') return a.number - b.number;
      const ai = a.indexNo ?? Number.MAX_SAFE_INTEGER;
      const bi = b.indexNo ?? Number.MAX_SAFE_INTEGER;
      return ai - bi || a.number - b.number;
    });
}
