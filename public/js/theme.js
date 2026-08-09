// Theme handling. Light is the default; dark is opt-in and remembered.

const KEY = 'worldflags:theme';
export const THEMES = ['light', 'dark'];

export function getTheme() {
  try {
    const t = localStorage.getItem(KEY);
    return THEMES.includes(t) ? t : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme) {
  const t = THEMES.includes(theme) ? theme : 'light';
  // Light is the bare default, so only dark needs the attribute.
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0a0e1a' : '#eef1f8');
  return t;
}

export function setTheme(theme) {
  const t = applyTheme(theme);
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage disabled — theme still applies for this session */
  }
  return t;
}
