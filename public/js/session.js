// Session id lives in the URL path: /01KY7HFE
// It is the user's key — progress is saved server-side against it.
// We also remember the last-used id in localStorage so this device reopens
// where it left off, and so a custom id typed into the URL becomes the default.

const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ID_RE = /^[0-9A-Za-z_-]{4,40}$/;
const STORE_KEY = 'worldflags:session';

export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function getSessionId() {
  const seg = window.location.pathname.split('/').filter(Boolean)[0];
  return seg ? decodeURIComponent(seg) : null;
}

export function newSessionId(length = 8) {
  let id = '';
  const rnd = new Uint32Array(length);
  crypto.getRandomValues(rnd);
  for (let i = 0; i < length; i++) {
    id += ID_ALPHABET[rnd[i] % ID_ALPHABET.length];
  }
  return id;
}

export function sessionUrl(id = getSessionId()) {
  return `${window.location.origin}/${id}`;
}

// --- Remembered session (this browser/device) ---
export function getStoredSession() {
  try {
    const v = localStorage.getItem(STORE_KEY);
    return isValidId(v) ? v : null;
  } catch {
    return null;
  }
}

export function storeSession(id) {
  try {
    if (isValidId(id)) localStorage.setItem(STORE_KEY, id);
  } catch {
    /* private mode / storage disabled — fine, URL still works */
  }
}
