// Renders the "Streak history" screen.

import { el } from './utils.js';

function relativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

function statCell(value, label) {
  return el('div', { class: 'stat' }, [
    el('div', { class: 'stat__value' }, String(value)),
    el('div', { class: 'stat__label' }, label),
  ]);
}

// runs = [{ len, endedAt }] oldest→newest; current = ongoing streak length
export function renderHistory(container, state) {
  const runs = (state.data.streaks || []).slice();
  const stats = state.data.stats;
  const current = stats.currentStreak;

  const nodes = [];

  // Hero numbers
  nodes.push(
    el('div', { class: 'hist-hero' }, [
      statCell(current, 'Current streak'),
      statCell(stats.bestStreak, 'Best streak'),
    ])
  );

  if (!runs.length && !current) {
    nodes.push(
      el('div', { class: 'hist-empty' }, 'No streaks yet — answer a few flags correctly in a row and they’ll show up here.')
    );
    container.replaceChildren(...nodes);
    return;
  }

  // --- Chart of the most recent runs (plus the live one) ---
  const recent = runs.slice(-24);
  const chartData = recent.map((r) => ({ len: r.len, live: false }));
  if (current > 0) chartData.push({ len: current, live: true });

  if (chartData.length) {
    const max = Math.max(...chartData.map((d) => d.len), 1);
    nodes.push(el('h2', { class: 'hist-section-title' }, 'Recent runs'));
    nodes.push(
      el(
        'div',
        { class: 'hist-chart' },
        chartData.map((d) =>
          el(
            'div',
            {
              class: 'hist-bar' + (d.len === max ? ' hist-bar--best' : ''),
              style: `height:${Math.max(4, (d.len / max) * 100)}%`,
              title: d.live ? `Current streak: ${d.len}` : `Streak of ${d.len}`,
            },
            [el('span', { class: 'hist-bar__val' }, String(d.len))]
          )
        )
      )
    );
  }

  // --- List, newest first ---
  nodes.push(el('h2', { class: 'hist-section-title' }, 'All streaks'));
  const max = Math.max(...runs.map((r) => r.len), current, 1);
  const rows = [];

  if (current > 0) {
    rows.push(
      el('div', { class: 'hist-row hist-row--current' }, [
        el('div', { class: 'hist-row__len' }, `${current}`),
        el('div', { class: 'hist-row__bar' }, [
          el('div', { class: 'hist-row__fill', style: `width:${(current / max) * 100}%` }),
        ]),
        el('div', { class: 'hist-row__when' }, 'in progress'),
      ])
    );
  }

  for (const r of runs.slice().reverse()) {
    rows.push(
      el('div', { class: 'hist-row' }, [
        el('div', { class: 'hist-row__len' }, `${r.len}`),
        el('div', { class: 'hist-row__bar' }, [
          el('div', { class: 'hist-row__fill', style: `width:${(r.len / max) * 100}%` }),
        ]),
        el('div', { class: 'hist-row__when' }, relativeTime(r.endedAt)),
      ])
    );
  }

  nodes.push(el('div', { class: 'hist-list' }, rows));
  container.replaceChildren(...nodes);
}
