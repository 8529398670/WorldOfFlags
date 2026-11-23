// Renders the Streak history screen (/history).

import { el, t } from './utils.js';

function relativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return t('game.ago_now');
  if (min < 60) return t('game.ago_minutes', { n: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t('game.ago_hours', { n: hr });
  const d = Math.floor(hr / 24);
  if (d < 7) return t('game.ago_days', { n: d });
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
      statCell(current, t('game.history_current')),
      statCell(stats.bestStreak, t('game.history_best')),
    ])
  );

  if (!runs.length && !current) {
    nodes.push(
      el('div', { class: 'hist-empty' }, t('game.history_empty'))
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
    nodes.push(el('h3', { class: 'hist-section-title' }, t('game.history_recent')));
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
              title: t(d.live ? 'game.history_bar_current' : 'game.history_bar', { n: d.len }),
            },
            [el('span', { class: 'hist-bar__val' }, String(d.len))]
          )
        )
      )
    );
  }

  // --- List, newest first ---
  nodes.push(el('h3', { class: 'hist-section-title' }, t('game.history_all')));
  const max = Math.max(...runs.map((r) => r.len), current, 1);
  const rows = [];

  if (current > 0) {
    rows.push(
      el('div', { class: 'hist-row hist-row--current' }, [
        el('div', { class: 'hist-row__len' }, `${current}`),
        el('div', { class: 'hist-row__bar' }, [
          el('div', { class: 'hist-row__fill', style: `width:${(current / max) * 100}%` }),
        ]),
        el('div', { class: 'hist-row__when' }, t('game.history_in_progress')),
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
