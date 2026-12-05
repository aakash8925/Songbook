/**
 * Parse window.location.hash into a route descriptor.
 */
export function parseRoute(hash = window.location.hash) {
  const clean = hash.replace(/^#/, '');
  if (!clean || clean === '/') {
    return { screen: 'home' };
  }
  if (clean === '/songs') {
    return { screen: 'list' };
  }
  const songMatch = /^\/song\/(\d+)$/.exec(clean);
  if (songMatch) {
    return { screen: 'song', number: Number(songMatch[1]) };
  }
  if (clean === '/admin') {
    return { screen: 'admin' };
  }
  if (clean === '/admin/songs') {
    return { screen: 'adminSongs' };
  }
  if (clean === '/admin/new') {
    return { screen: 'adminEdit', number: null };
  }
  const editMatch = /^\/admin\/edit\/(\d+)$/.exec(clean);
  if (editMatch) {
    return { screen: 'adminEdit', number: Number(editMatch[1]) };
  }
  return { screen: 'home' };
}

export function navigate(hash) {
  if (window.location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = hash;
}

export function startRouter(onRoute) {
  const handle = () => onRoute(parseRoute());
  window.addEventListener('hashchange', handle);
  handle();
  return () => window.removeEventListener('hashchange', handle);
}
