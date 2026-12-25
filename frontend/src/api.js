// The browser keeps the session in an HttpOnly cookie. All mutations must
// make a CORS preflight if the API is served on a separate origin.
export function api(path, options = {}) {
  return fetch((import.meta.env.REACT_APP_URL || '') + '/api/' + path, {
    ...options,
    credentials: 'include',
    headers: { 'X-AQI-Request': '1', ...options.headers },
  });
}
