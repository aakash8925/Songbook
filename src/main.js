import '@fontsource/noto-sans-tamil/500.css';
import '@fontsource/noto-sans-tamil/600.css';
import '@fontsource/noto-sans-tamil/700.css';
import '@fontsource/hind-madurai/500.css';
import '@fontsource/hind-madurai/700.css';
import '@fontsource/mukta-malar/500.css';
import '@fontsource/mukta-malar/700.css';
import '@fontsource/noto-serif-tamil/400.css';
import '@fontsource/noto-serif-tamil/600.css';
import '@fontsource/noto-serif-tamil/700.css';
import './styles.css';

import {
  getSong,
  loadSongs,
  setOnSongsChange,
  setOrderSnapshot,
  subscribeRemoteSongEdits,
  syncRemoteSongEdits,
} from './songs.js';
import { startRouter } from './router.js';
import { startLiveSync, supabase } from './live.js';
import { initAdmin } from './admin.js';
import {
  applyFontPreset,
  handleIncomingBroadcast,
  initUI,
  onOrderSnapshotChange,
  renderAdmin,
  renderAdminEdit,
  renderAdminSongs,
  renderHome,
  renderList,
  renderLiveChrome,
  renderSong,
  renderStatus,
} from './ui.js';

initUI();

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const cacheLoadedResources = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) return;
      const urls = performance
        .getEntriesByType('resource')
        .map((r) => r.name)
        .filter((u) => u.startsWith(window.location.origin));
      reg.active.postMessage({ type: 'CACHE_URLS', urls });
    } catch {
      // Ignore silently.
    }
  };
  try {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then(() => {
        if (document.readyState === 'complete') {
          cacheLoadedResources();
        } else {
          window.addEventListener('load', cacheLoadedResources, { once: true });
        }
      })
      .catch(() => {
        // Ignore service worker registration errors on unsupported / insecure origins.
      });
  } catch {
    // Ignore silently.
  }
}

async function boot() {
  try {
    await loadSongs();
  } catch (err) {
    renderStatus(err.message || 'Unable to load songs.', 'Retry', () => window.location.reload());
    return;
  }

  let activeRoute = { screen: 'home' };

  const renderCurrentRoute = () => {
    if (activeRoute.screen === 'list') {
      renderList();
      return;
    }
    if (activeRoute.screen === 'song') {
      renderSong(activeRoute.number);
      return;
    }
    if (activeRoute.screen === 'admin') {
      renderAdmin();
      return;
    }
    if (activeRoute.screen === 'adminSongs') {
      renderAdminSongs();
      return;
    }
    if (activeRoute.screen === 'adminEdit') {
      renderAdminEdit(activeRoute.number);
      return;
    }
    renderHome();
  };

  setOnSongsChange(() => {
    renderLiveChrome();
    if (activeRoute.screen === 'list') renderList();
    else if (activeRoute.screen === 'song' && getSong(activeRoute.number)) {
      renderSong(activeRoute.number);
    }
  });

  startRouter((route) => {
    activeRoute = route;
    renderCurrentRoute();
  });

  initAdmin(() => {
    renderLiveChrome();
    if (
      activeRoute.screen === 'admin' ||
      activeRoute.screen === 'adminSongs' ||
      activeRoute.screen === 'adminEdit'
    ) {
      renderCurrentRoute();
    }
  });

  if (supabase) {
    syncRemoteSongEdits(supabase);
    subscribeRemoteSongEdits(supabase);
    const applySettingRow = (row) => {
      if (!row?.key) return;
      if (row.key === 'font' && row.value) {
        applyFontPreset(row.value);
      } else if (row.key === 'song_order') {
        try {
          const parsed = row.value ? JSON.parse(row.value) : null;
          setOrderSnapshot(parsed);
        } catch {
          setOrderSnapshot(null);
        }
        onOrderSnapshotChange();
      }
    };
    supabase
      .from('app_settings')
      .select('key,value')
      .in('key', ['font', 'song_order'])
      .then(({ data, error }) => {
        if (error || !Array.isArray(data)) return;
        const fontRow = data.find((r) => r.key === 'font');
        if (fontRow?.value) applyFontPreset(fontRow.value);

        const orderRow = data.find((r) => r.key === 'song_order');
        if (orderRow?.value) {
          try {
            setOrderSnapshot(JSON.parse(orderRow.value));
          } catch {
            setOrderSnapshot(null);
          }
        } else {
          // Server has no active snapshot (or was reset) — clear any stale localStorage snapshot.
          setOrderSnapshot(null);
        }
        onOrderSnapshotChange();
      })
      .catch(() => {});
    try {
      supabase
        .channel('app-settings-sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'app_settings' },
          (payload) => applySettingRow(payload.new),
        )
        .subscribe();
    } catch {
      // Ignore if optional app_settings table has not been applied yet.
    }
  }

  startLiveSync({
    onStateChange: () => renderLiveChrome(),
    onConnectionChange: () => renderLiveChrome(),
    onAdminSong: (n) => handleIncomingBroadcast(n),
    onSuggestion: (n) => handleIncomingBroadcast(n),
    onAccepted: (n) => handleIncomingBroadcast(n),
  });

  registerServiceWorker();
}

boot();
