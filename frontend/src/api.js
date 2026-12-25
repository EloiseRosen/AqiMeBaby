// Production serves the API and frontend together. A legacy cross-site
// backend URL would prevent the host-only SameSite cookie from working.
const base = import.meta.env.DEV ? import.meta.env.REACT_APP_URL || '' : '';

export function api(path, options = {}) {
  return fetch(base + '/api/' + path, {
    ...options,
    credentials: 'include',
    headers: { 'X-AQI-Request': '1', ...options.headers },
  });
}
