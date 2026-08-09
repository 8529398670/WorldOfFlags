// All DOM reading/writing lives here. main.js wires game logic to these.

import { $, el, pct } from './utils.js';
import { CONFIG, MODES } from './config.js';
import { REGIONS, COUNTS } from './countries.data.js';
import { confettiBurst, buzz } from './effects.js';

const R = {}; // cached element refs

export const UI = {
  // Per-question interaction state.
  _cur: null,

  init(handlers) {
    R.app = $('#app');
    R.loader = $('#loader');
    R.streakValue = $('#streakValue');
    R.metricStreak = $('#metricStreak');
    R.accuracyValue = $('#accuracyValue');
    R.masteryFill = $('#masteryFill');
    R.masteryLabel = $('#masteryLabel');
    R.stage = $('#stage');
    R.flagCard = $('#flagCard');
    R.flagImg = $('#flagImg');
    R.prompt = $('#prompt');
    R.options = $('#options');
    R.feedback = $('#feedback');
    R.feedbackMsg = $('#feedbackMsg');
    R.nextBtn = $('#nextBtn');
    R.nextLabel = $('#nextLabel');
    R.menuBtn = $('#menuBtn');
    R.sheet = $('#sheet');
    R.sheetBackdrop = $('#sheetBackdrop');
    R.statGrid = $('#statGrid');
    R.regionList = $('#regionList');
    R.regionSection = $('#regionSection');
    R.shareInput = $('#shareInput');
    R.shareCopyBtn = $('#shareCopyBtn');
    R.newGameBtn = $('#newGameBtn');
    R.resetBtn = $('#resetBtn');
    R.historyBtn = $('#historyBtn');
    R.historyScreen = $('#historyScreen');
    R.historyBody = $('#historyBody');
    R.historyBackBtn = $('#historyBackBtn');
    R.themeToggle = $('#themeToggle');
    R.modeToggle = $('#modeToggle');
    R.masterySlider = $('#masterySlider');
    R.masteryVal = $('#masteryVal');

    // Static wiring
    R.menuBtn.addEventListener('click', () => handlers.onOpenMenu());
    R.sheetBackdrop.addEventListener('click', () => this.closeSheet());
    R.shareCopyBtn.addEventListener('click', () => handlers.onCopyLink());
    R.newGameBtn.addEventListener('click', () => handlers.onNewGame());
    R.resetBtn.addEventListener('click', () => handlers.onReset());
    R.nextBtn.addEventListener('click', () => this._advance());
    R.historyBtn.addEventListener('click', () => handlers.onOpenHistory());
    R.historyBackBtn.addEventListener('click', () => this.closeHistory());
    R.themeToggle.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-theme-opt]');
      if (opt) handlers.onSetTheme(opt.dataset.themeOpt);
    });
    R.modeToggle.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-mode-opt]');
      if (opt) handlers.onSetMode(opt.dataset.modeOpt);
    });
    // Live label while dragging; commit (and persist) on release.
    R.masterySlider.addEventListener('input', () => {
      R.masteryVal.textContent = R.masterySlider.value;
    });
    R.masterySlider.addEventListener('change', () => {
      handlers.onSetMastery(Number(R.masterySlider.value));
    });

    // Keyboard: 1–4 pick an option, Enter/→ advances when resolved.
    document.addEventListener('keydown', (e) => this._onKey(e));

    this._handlers = handlers;
  },

  hideLoader() {
    R.loader.classList.add('is-hidden');
    R.app.setAttribute('aria-busy', 'false');
    setTimeout(() => R.loader.remove(), 500);
  },

  flashCopied() {
    R.shareCopyBtn.textContent = 'Copied!';
    setTimeout(() => {
      R.shareCopyBtn.textContent = 'Copy';
    }, 1400);
  },

  setShareUrl(url) {
    R.shareInput.value = url;
  },

  // Header metrics + mastery bar.
  renderStats(state) {
    const { currentStreak } = state.data.stats;
    R.streakValue.textContent = currentStreak;
    R.metricStreak.classList.toggle('is-hot', currentStreak >= 3);

    R.accuracyValue.textContent = `${state.accuracy()}%`;

    const s = state.summary();
    R.masteryFill.style.width = `${pct(s.mastered, s.total)}%`;
    R.masteryLabel.textContent = `${s.mastered} / ${s.total} mastered`;
  },

  renderStatGrid(state) {
    const st = state.data.stats;
    const s = state.summary();
    const cells = [
      ['Answered', st.answered],
      ['Correct', st.correct],
      ['Accuracy', `${state.accuracy()}%`],
      ['Streak', st.currentStreak],
      ['Best streak', st.bestStreak],
      ['Mastered', `${s.mastered}/${s.total}`],
    ];
    R.statGrid.replaceChildren(
      ...cells.map(([label, value]) =>
        el('div', { class: 'stat' }, [
          el('div', { class: 'stat__value' }, String(value)),
          el('div', { class: 'stat__label' }, label),
        ])
      )
    );
  },

  renderRegions(activeRegion, onPick) {
    const make = (key, label) =>
      el(
        'button',
        {
          class: 'region' + (activeRegion === key ? ' is-active' : ''),
          onClick: () => onPick(key),
        },
        [
          el('span', {}, label),
          el('span', { class: 'region__count' }, String(COUNTS[key] ?? '')),
        ]
      );
    R.regionList.replaceChildren(
      make('all', 'All regions'),
      ...REGIONS.map((r) => make(r, r))
    );
  },

  // Build a fresh question. onSelect(country) is called on the first tap.
  // `mode` (see MODES) decides what the prompt asks and how each option and the
  // revealed answer are labelled — the flag and everything else are unchanged.
  renderQuestion(question, mode, onSelect) {
    const { answer, options } = question;
    const spec = MODES[mode] || MODES.flags;
    this._cur = {
      answer,
      mode: spec,
      onSelect,
      resolved: false,
      locked: false,
      advanceTimer: null,
      buttons: new Map(),
      countryByCode: new Map(options.map((c) => [c.code, c])),
      advanceFn: null,
    };

    R.prompt.textContent = spec.prompt(answer);

    // Feedback reset — the block keeps its reserved space, it just fades out.
    R.feedback.classList.remove('is-active', 'feedback--correct', 'feedback--wrong');
    R.feedbackMsg.innerHTML = '';

    // Flag: replay entrance + load new image
    R.stage.classList.remove('is-advancing');
    void R.stage.offsetWidth; // reflow to restart animation
    R.stage.classList.add('is-advancing');

    R.flagCard.classList.remove('is-loaded');
    R.flagImg.classList.remove('is-loaded');
    R.flagImg.dataset.flag = answer.code.toLowerCase();
    // Preload, then paint as a background so there's no intrinsic-size ambiguity.
    const url = answer.flag;
    const reveal = () => {
      R.flagImg.style.backgroundImage = `url("${url}")`;
      R.flagImg.classList.add('is-loaded');
      R.flagCard.classList.add('is-loaded');
    };
    const pre = new Image();
    pre.onload = reveal;
    pre.onerror = reveal;
    pre.src = url;
    if (pre.complete && pre.naturalWidth) reveal();

    // Options
    const buttons = options.map((c, i) => {
      const optLabel = spec.labelFor(c);
      const btn = el(
        'button',
        {
          class: 'option',
          type: 'button',
          'data-code': c.code,
          'aria-label': optLabel,
        },
        [el('span', { class: 'option__label' }, optLabel)]
      );
      btn.addEventListener('click', () => this._pick(c, btn));
      this._cur.buttons.set(c.code, btn);
      return btn;
    });

    R.options.classList.remove('is-fresh');
    void R.options.offsetWidth;
    R.options.classList.add('is-fresh');
    R.options.replaceChildren(...buttons);
  },

  _pick(country, btn) {
    const cur = this._cur;
    if (!cur || cur.locked) return;
    cur.locked = true;
    buzz.tap();
    cur.onSelect(country, btn);
  },

  // Show the outcome. correct => celebrate + auto-advance; wrong => reveal + wait.
  showResult({ chosenCode, correct, onNext }) {
    const cur = this._cur;
    if (!cur) return;
    cur.advanceFn = () => {
      if (cur.resolved) return;
      cur.resolved = true;
      clearTimeout(cur.advanceTimer);
      onNext();
    };

    // Lock every option, dim the non-answers.
    for (const [code, btn] of cur.buttons) {
      btn.disabled = true;
      if (code !== cur.answer.code && code !== chosenCode) {
        btn.classList.add('option--dim');
      }
    }

    const answerBtn = cur.buttons.get(cur.answer.code);
    const answerLabel = cur.mode.labelFor(cur.answer);
    R.feedback.classList.add('is-active'); // fade in — space was already reserved

    if (correct) {
      answerBtn?.classList.add('option--correct');
      R.feedback.classList.add('feedback--correct');
      R.feedbackMsg.innerHTML = `Correct — <span class="ans">${answerLabel}</span>`;
      buzz.correct();
      const rect = (answerBtn || R.flagCard).getBoundingClientRect();
      confettiBurst(rect.left + rect.width / 2, rect.top);
      R.nextLabel.textContent = 'Next';
      cur.advanceTimer = setTimeout(cur.advanceFn, CONFIG.correctAdvanceDelay);
    } else {
      cur.buttons.get(chosenCode)?.classList.add('option--wrong');
      answerBtn?.classList.add('option--correct'); // reveal the right answer
      R.feedback.classList.add('feedback--wrong');
      R.feedbackMsg.innerHTML = `It's <span class="ans">${answerLabel}</span>`;
      buzz.wrong();
      R.nextLabel.textContent = 'Got it';
      // No auto-advance: the player acknowledges before moving on.
      // preventScroll so focusing the button never scrolls the page on mobile.
      requestAnimationFrame(() => R.nextBtn.focus({ preventScroll: true }));
    }
  },

  _advance() {
    this._cur?.advanceFn?.();
  },

  _onKey(e) {
    if (this.isHistoryOpen()) {
      if (e.key === 'Escape') this.closeHistory();
      return;
    }
    if (R.sheet.classList.contains('is-open')) {
      if (e.key === 'Escape') this.closeSheet();
      return;
    }
    const cur = this._cur;
    if (!cur) return;
    if (!cur.locked && /^[1-4]$/.test(e.key)) {
      const btn = [...cur.buttons.values()][Number(e.key) - 1];
      if (btn) this._pick(cur.countryByCode.get(btn.dataset.code), btn);
    } else if (cur.locked && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) {
      e.preventDefault();
      this._advance();
    }
  },

  renderMastery(value) {
    R.masterySlider.value = String(value);
    R.masteryVal.textContent = String(value);
  },

  renderThemeToggle(active) {
    for (const btn of R.themeToggle.querySelectorAll('[data-theme-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.themeOpt === active);
    }
  },

  // The game-mode picker. Each mode shows its OWN mastered/total count, so the
  // independent per-mode progress is visible without switching.
  renderModes(activeMode, state) {
    R.modeToggle.replaceChildren(
      ...Object.values(MODES).map((m) => {
        const s = state.summaryFor(m.id);
        return el(
          'button',
          {
            class: 'region' + (m.id === activeMode ? ' is-active' : ''),
            type: 'button',
            'data-mode-opt': m.id,
          },
          [
            el('span', {}, m.label),
            el('span', { class: 'region__count' }, `${s.mastered}/${s.total}`),
          ]
        );
      })
    );
  },

  // The region filter only applies to country modes — hide it otherwise.
  setRegionVisible(show) {
    R.regionSection.hidden = !show;
  },

  openHistory() {
    R.historyScreen.hidden = false;
  },
  closeHistory() {
    R.historyScreen.hidden = true;
  },
  get historyBody() {
    return R.historyBody;
  },
  isHistoryOpen() {
    return !R.historyScreen.hidden;
  },

  openSheet() {
    R.sheetBackdrop.hidden = false;
    // Cancel any pending open/close so rapid open→close can't leave the sheet
    // stuck open (the rAF would otherwise re-add the class after closing).
    cancelAnimationFrame(this._sheetRaf);
    clearTimeout(this._sheetTimer);
    this._sheetRaf = requestAnimationFrame(() => R.sheet.classList.add('is-open'));
    R.sheet.setAttribute('aria-hidden', 'false');
  },
  closeSheet() {
    cancelAnimationFrame(this._sheetRaf);
    clearTimeout(this._sheetTimer);
    R.sheet.classList.remove('is-open');
    R.sheet.setAttribute('aria-hidden', 'true');
    this._sheetTimer = setTimeout(() => (R.sheetBackdrop.hidden = true), 300);
  },
};
