// Thin wrapper around the progress API.

export async function loadSession(id) {
  const res = await fetch(`/api/session/${id}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`load failed: ${res.status}`);
  return res.json();
}

export async function saveSession(id, data) {
  const res = await fetch(`/api/session/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
  return res.json();
}
