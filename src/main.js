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
  subscribeRemoteSongEdits,
  syncRemoteSongEdits,
} from './songs.js';
import { startRouter } from './router.js';
import { startLiveSync, supabase } from './live.js';
import { initAdmin } from './admin.js';
import {
  applyFontPreset,
  initUI,
  renderAdmin,
  renderAdminEdit,
  renderAdminSongs,
  renderHome,
  renderList,
  renderLiveChrome,
  renderSong,
  renderStatus,
  showAdminSongPopup,
  showToast,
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

  await initAdmin(() => {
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
    await syncRemoteSongEdits(supabase);
    subscribeRemoteSongEdits(supabase);
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'font')
        .maybeSingle();
      if (!error && data?.value) {
        applyFontPreset(data.value);
      }
      supabase
        .channel('app-settings-sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'app_settings', filter: 'key=eq.font' },
          (payload) => {
            if (payload.new?.value) applyFontPreset(payload.new.value);
          },
        )
        .subscribe();
    } catch {
      // Ignore if optional app_settings table has not been applied yet.
    }
  }

  startRouter((route) => {
    activeRoute = route;
    renderCurrentRoute();
  });

  startLiveSync({
    onStateChange: () => renderLiveChrome(),
    onConnectionChange: () => renderLiveChrome(),
    onAdminSong: (n) => {
      renderLiveChrome();
      showAdminSongPopup(n);
    },
    onSuggestion: (n) => {
      showToast('Someone suggests', n, { allowMakeGroup: true });
    },
    onAccepted: (n) => {
      renderLiveChrome();
      showToast('Admin accepted your song', n, { allowMakeGroup: false });
    },
  });

  registerServiceWorker();
}

boot();
