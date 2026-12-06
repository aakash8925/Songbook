import { refetchLiveState, supabase } from './live.js';
import { applyLocalSongDelete, applyLocalSongSave } from './songs.js';

const ADMIN_DEBOUNCE_MS = 1500;

let adminActive = false;
let debounceTimer = null;
let onAdminChange = () => {};

async function checkIsAdmin() {
  if (!supabase) return false;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return false;
    const { data, error } = await supabase.rpc('is_admin');
    return !error && Boolean(data);
  } catch {
    return false;
  }
}

function setAdminActive(next) {
  const val = Boolean(next);
  if (adminActive === val) return;
  adminActive = val;
  if (!adminActive) {
    cancelPendingAdminSong();
  }
  onAdminChange(adminActive);
}

export function isAdminUser() {
  return adminActive;
}

export async function initAdmin(handler) {
  onAdminChange = handler;
  if (!supabase) {
    setAdminActive(false);
    return false;
  }

  const initial = await checkIsAdmin();
  setAdminActive(initial);

  supabase.auth.onAuthStateChange((_event, session) => {
    if (!session) {
      setAdminActive(false);
      return;
    }
    window.setTimeout(async () => {
      const ok = await checkIsAdmin();
      setAdminActive(ok);
    }, 0);
  });

  return initial;
}

export async function signInAdmin(email, password) {
  if (!supabase) {
    return { ok: false, message: 'Live sync is not configured.' };
  }
  try {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      return { ok: false, message: error.message || 'Sign in failed.' };
    }
    const ok = await checkIsAdmin();
    if (!ok) {
      await supabase.auth.signOut();
      setAdminActive(false);
      return { ok: false, message: 'This account is not an admin.' };
    }
    setAdminActive(true);
    return { ok: true };
  } catch {
    return { ok: false, message: 'Unable to sign in. Check your connection.' };
  }
}

export async function signOutAdmin() {
  cancelPendingAdminSong();
  setAdminActive(false);
  if (!supabase) return;
  try {
    await supabase.auth.signOut();
  } catch {
    // Ignore sign-out errors.
  }
}

export function cancelPendingAdminSong() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

export async function sendAdminSongNow(songNumber, onStatus) {
  if (!supabase || !adminActive) return false;
  cancelPendingAdminSong();
  onStatus?.('Sending…', false);
  try {
    const { error } = await supabase.rpc('admin_set_song', { p_song: songNumber });
    if (error) {
      onStatus?.('Failed to send', true);
      return false;
    }
    await refetchLiveState();
    onStatus?.(`Sent song ${songNumber}`, false);
    return true;
  } catch {
    onStatus?.('Failed to send', true);
    return false;
  }
}

export function scheduleAdminSong(songNumber, onStatus) {
  if (!supabase || !adminActive) return;
  cancelPendingAdminSong();
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    sendAdminSongNow(songNumber, onStatus);
  }, ADMIN_DEBOUNCE_MS);
}

export async function setSuggestionsEnabled(enabled, onStatus) {
  if (!supabase || !adminActive) return false;
  onStatus?.('Saving…', false);
  try {
    const { error } = await supabase.rpc('admin_set_suggestions', { p_enabled: Boolean(enabled) });
    if (error) {
      onStatus?.('Failed to update', true);
      return false;
    }
    await refetchLiveState();
    onStatus?.(enabled ? 'Suggestions on' : 'Suggestions paused', false);
    return true;
  } catch {
    onStatus?.('Failed to update', true);
    return false;
  }
}

export async function saveAdminSong(songObj) {
  if (!adminActive) {
    return { ok: false, message: 'Admin sign-in required.' };
  }
  if (supabase) {
    try {
      const { error } = await supabase.rpc('admin_upsert_song', {
        p_number: songObj.number,
        p_song: songObj,
      });
      if (!error) {
        applyLocalSongSave(songObj, { syncedRemote: true });
        return { ok: true, synced: true, message: 'Saved and synced to all devices.' };
      }
    } catch {
      // Fall through to local save if migration table is not yet applied.
    }
  }
  applyLocalSongSave(songObj, { syncedRemote: false });
  return {
    ok: true,
    synced: false,
    message: 'Saved on this device. Run supabase_songs_migration.sql (or export songs.json) to share with all phones.',
  };
}

export async function deleteAdminSong(number) {
  if (!adminActive) {
    return { ok: false, message: 'Admin sign-in required.' };
  }
  if (supabase) {
    try {
      const { error } = await supabase.rpc('admin_delete_song', { p_number: number });
      if (!error) {
        applyLocalSongDelete(number, { syncedRemote: true });
        return { ok: true, synced: true, message: 'Removed and synced to all devices.' };
      }
    } catch {
      // Fall through to local delete.
    }
  }
  applyLocalSongDelete(number, { syncedRemote: false });
  return {
    ok: true,
    synced: false,
    message: 'Removed on this device.',
  };
}

export async function saveAppSetting(key, value) {
  if (!adminActive || !supabase) {
    return { synced: false, error: !supabase ? 'Supabase not configured' : 'Not signed in as admin' };
  }
  try {
    const { error } = await supabase.rpc('admin_set_setting', {
      p_key: key,
      p_value: String(value),
    });
    if (error) {
      console.error('saveAppSetting failed:', key, error);
      return { synced: false, error: error.message || 'Database error' };
    }
    return { synced: true, error: null };
  } catch (err) {
    console.error('saveAppSetting exception:', key, err);
    return { synced: false, error: err?.message || 'Network error' };
  }
}

export async function readAppSetting(key) {
  if (!supabase) return { data: null, error: 'Supabase not configured' };
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();
    if (error) return { data: null, error: error.message || 'Read failed' };
    return { data: data?.value ?? null, error: null };
  } catch (err) {
    return { data: null, error: err?.message || 'Network error' };
  }
}

export async function fetchBroadcastCounts() {
  if (!adminActive || !supabase) return null;
  try {
    const { data, error } = await supabase.rpc('admin_get_broadcast_counts');
    if (error || !data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}
