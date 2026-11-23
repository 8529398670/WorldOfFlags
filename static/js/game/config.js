// Tunable knobs for the learning game, kept in one place.

import { t } from './utils.js';

// Game modes. A mode picks a DATASET (world countries or US states) and what
// the question asks about the flag shown. Each mode:
//   • dataset  — which pool to draw from ('countries' | 'us')
//   • regional — whether the region filter applies (US states are one pool)
//   • prompt   — the question shown above the options
//   • labelFor — how each option (and the revealed answer) is labelled
// Every mode keeps its OWN mastery progress (see GameState.progressFor).
export const MODES = {
  flags: {
    id: 'flags',
    label: () => t('game.mode_flags'),
    icon: 'bi-flag',
    dataset: 'countries',
    regional: true,
    prompt: () => t('game.prompt_country'),
    labelFor: (item) => item.name,
  },
  capitals: {
    id: 'capitals',
    label: () => t('game.mode_capitals'),
    icon: 'bi-bank',
    dataset: 'countries',
    regional: true,
    prompt: (answer) => t('game.prompt_capital', { name: answer.name }),
    labelFor: (item) => item.capital,
  },
  'us-states': {
    id: 'us-states',
    label: () => t('game.mode_us_states'),
    icon: 'bi-geo-alt',
    dataset: 'us',
    regional: false,
    prompt: () => t('game.prompt_state'),
    labelFor: (item) => item.name,
  },
  'us-capitals': {
    id: 'us-capitals',
    label: () => t('game.mode_us_capitals'),
    icon: 'bi-building',
    dataset: 'us',
    regional: false,
    prompt: (answer) => t('game.prompt_capital', { name: answer.name }),
    labelFor: (item) => item.capital,
  },
};

export const CONFIG = {
  optionCount: 4, // answers shown per question

  // Which mode a fresh session starts in (see MODES above).
  modeDefault: 'flags',

  // How many correct answers make a flag "mastered". This is a per-user
  // setting (slider in the menu) — these are just the bounds and the default.
  masteryDefault: 3,
  masteryMin: 1,
  masteryMax: 10,

  // Selection is TRUE RANDOM (every flag equally likely) except for flags you
  // just got wrong: those carry `retryWeight` so they come back quickly. Once
  // you answer one correctly it drops back to weight 1 — i.e. floats back into
  // the normal random pool instead of being drilled.
  retryWeight: 60,

  // Prefer distractors from the same region this fraction of the time
  // (harder, more instructive). Otherwise pull globally.
  sameRegionBias: 0.75,

  // Timing (ms)
  correctAdvanceDelay: 950, // auto-advance after a correct answer
  revealMinTime: 250, // debounce accidental double taps

  // How often to flush progress to the server after answering (ms).
  saveDebounce: 700,
};
