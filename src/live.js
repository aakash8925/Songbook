import { createClient } from '@supabase/supabase-js';
import { getSong } from './songs.js';

const SUGGEST_MAX_AGE_MS = 2 * 60 * 1000;
const POLL_INTERVAL_MS = 20 * 1000;
const DEVICE_KEY = 'songbook_device_id';

const SUGGEST_ERRORS = {
  off: 'Suggestions are paused',
  admin_recent: 'Admin just chose a song',
  busy: 'Another suggestion just went out, try in 20s',
  wait: 'You can suggest again in a minute',
};

let memoryDeviceId = null;

/**
 * Generate a UUID v4 using crypto.getRandomValues so it works over plain HTTP LAN.
 */
export function makeUuid() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getDeviceId() {
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = makeUuid();
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = makeUuid();
    return memoryDeviceId;
  }
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || import.meta.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const isLiveConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = isLiveConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      realtime: {
        params: { eventsPerSecond: 2 },
      },
    })
  : null;

const state = {
  initialized: false,
  lastAdminSeq: -1,
  lastSuggestSeq: -1,
  groupSong: null,
  suggestionsEnabled: true,
  pendingSuggestedSong: null,
  connected: false,
  sentRequests: new Set(),
};

let callbacks = {
  onStateChange: () => {},
  onAdminSong: () => {},
  onSuggestion: () => {},
  onAccepted: () => {},
  onConnectionChange: () => {},
};

let channel = null;
let channelSeq = 0;
let pollTimer = null;
let started = false;

export function getLiveState() {
  return {
    configured: isLiveConfigured,
    groupSong: state.groupSong,
    suggestionsEnabled: state.suggestionsEnabled,
    pendingSuggestedSong: state.pendingSuggestedSong,
    connected: state.connected,
  };
}

function updateConnection(isConnected) {
  const next = Boolean(isConnected) && navigator.onLine !== false;
  if (state.connected === next) return;
  state.connected = next;
  callbacks.onConnectionChange(next);
}

function applyRow(row) {
  if (!row) return;
  const adminSeq = Number(row.admin_seq ?? 0);
  const suggestSeq = Number(row.suggest_seq ?? 0);
  const nextGroupSong = row.admin_song != null && getSong(row.admin_song) ? row.admin_song : null;
  const nextSuggestionsEnabled = Boolean(row.suggestions_enabled);

  if (!state.initialized) {
    state.initialized = true;
    state.lastAdminSeq = adminSeq;
    state.lastSuggestSeq = suggestSeq;
    state.groupSong = nextGroupSong;
    state.suggestionsEnabled = nextSuggestionsEnabled;
    callbacks.onStateChange(getLiveState());
    return;
  }

  let stateUpdated = false;

  if (state.suggestionsEnabled !== nextSuggestionsEnabled) {
    state.suggestionsEnabled = nextSuggestionsEnabled;
    stateUpdated = true;
  }

  if (adminSeq > state.lastAdminSeq) {
    state.lastAdminSeq = adminSeq;
    const prevGroup = state.groupSong;
    state.groupSong = nextGroupSong;
    stateUpdated = true;

    if (state.pendingSuggestedSong != null && nextGroupSong === state.pendingSuggestedSong) {
      const acceptedSong = state.pendingSuggestedSong;
      state.pendingSuggestedSong = null;
      callbacks.onAccepted(acceptedSong);
    } else if (nextGroupSong != null && nextGroupSong !== prevGroup) {
      callbacks.onAdminSong(nextGroupSong);
    }
  } else if (state.groupSong !== nextGroupSong) {
    state.groupSong = nextGroupSong;
    stateUpdated = true;
  }

  if (suggestSeq > state.lastSuggestSeq) {
    state.lastSuggestSeq = suggestSeq;
    const suggestSong = row.suggest_song;
    const suggestAtMs = row.suggest_at ? Date.parse(row.suggest_at) : NaN;
    const isFresh = Number.isFinite(suggestAtMs) && Date.now() - suggestAtMs <= SUGGEST_MAX_AGE_MS;
    const isMine = row.suggest_request && state.sentRequests.has(row.suggest_request);

    if (!isMine && isFresh && suggestSong != null && getSong(suggestSong)) {
      callbacks.onSuggestion(suggestSong);
    }
  }

  if (stateUpdated) {
    callbacks.onStateChange(getLiveState());
  }
}

export async function refetchLiveState() {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('live_state')
      .select('id,admin_song,admin_seq,admin_at,suggest_song,suggest_seq,suggest_at,suggest_request,suggestions_enabled')
      .eq('id', 1)
      .single();
    if (!error && data) {
      applyRow(data);
    }
    return data || null;
  } catch {
    return null;
  }
}

function subscribeChannel() {
  if (!supabase) return;
  if (channel) {
    supabase.removeChannel(channel);
    channel = null;
  }
  channelSeq += 1;
  channel = supabase
    .channel(`live-state-sync-${channelSeq}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'live_state', filter: 'id=eq.1' },
      (payload) => {
        applyRow(payload.new);
      },
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        updateConnection(true);
        refetchLiveState();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        updateConnection(false);
      }
    });
}

export async function startLiveSync(handlers) {
  callbacks = { ...callbacks, ...handlers };
  if (!supabase || started) return;
  started = true;

  updateConnection(false);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refetchLiveState();
      if (!state.connected && navigator.onLine !== false) {
        subscribeChannel();
      }
    }
  });

  window.addEventListener('online', () => {
    refetchLiveState();
    subscribeChannel();
  });

  window.addEventListener('offline', () => {
    updateConnection(false);
  });

  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      refetchLiveState();
    }
  }, POLL_INTERVAL_MS);

  await refetchLiveState();
  subscribeChannel();
}

export function stopLiveSync() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (supabase && channel) {
    supabase.removeChannel(channel);
    channel = null;
  }
  started = false;
}

export async function suggestSong(songNumber) {
  if (!supabase) {
    return { ok: false, message: 'Live sync is unavailable' };
  }
  const requestId = makeUuid();
  state.sentRequests.add(requestId);
  const deviceId = getDeviceId();

  try {
    const { data, error } = await supabase.rpc('suggest_song', {
      p_song: songNumber,
      p_device: deviceId,
      p_request: requestId,
    });
    if (error) {
      state.sentRequests.delete(requestId);
      return { ok: false, message: 'Not sent. Check your connection' };
    }
    if (data === 'ok') {
      state.pendingSuggestedSong = songNumber;
      callbacks.onStateChange(getLiveState());
      return { ok: true, code: 'ok' };
    }
    state.sentRequests.delete(requestId);
    return {
      ok: false,
      code: data,
      message: SUGGEST_ERRORS[data] || 'Not sent. Check your connection',
    };
  } catch {
    state.sentRequests.delete(requestId);
    return { ok: false, message: 'Not sent. Check your connection' };
  }
}
