// The game's calls to the server: the signed-in player's own progress.
// Through the template's Api (static/js/api.js), which sends the session
// cookie and the CSRF token. See server/routes/progress.go.

export async function loadProgress() {
  const reply = await Api.request('/api/progress');
  return reply.progress;
}

export async function saveProgress(progress) {
  const reply = await Api.post('/api/progress', { progress });
  return reply.progress;
}

export async function resetProgress() {
  const reply = await Api.post('/api/progress/reset', {});
  return reply.progress;
}

// A last save as the tab closes. keepalive lets it outlive the page; the
// body carries the CSRF token the way Api.post does.
export function saveProgressOnLeave(progress) {
  try {
    fetch('/api/progress', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ progress, csrf_token: Api.csrfToken }),
    });
  } catch {
    /* best effort */
  }
}
