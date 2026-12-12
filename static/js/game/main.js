// Starts the game once someone is signed in: loads their progress, wires the
// Play and Streak history screens, and runs the question loop. app.js calls
// Game.init( me ) (static/js/game.js), which runs start() below.

import { GameState } from './state.js';
import { pickQuestion } from './engine.js';
import { MODES } from './config.js';
import { UI } from './ui.js';
import { renderHistory } from './history.js';
import { resetProgress, saveProgress } from './api.js';

async function start(me) {
  const state = new GameState();
  // Viewing (a view link, or any viewer): show the stats and history, but never
  // ask a question, record an answer or change a setting.
  const viewOnly = Boolean(me?.viewing) || me?.role === 'viewer';
  state.readOnly = viewOnly;
  const historyBody = document.getElementById('historyBody');

  function refreshSheet() {
    UI.renderStatGrid(state);
    UI.renderModes(state.mode, state);
    UI.setRegionVisible(MODES[state.mode].regional);
    UI.renderRegions(state.region, handlers.onPickRegion);
    UI.renderMastery(state.mastery);
  }

  // A settings change, undoable with Ctrl+Z (template's Undo). The game
  // itself — answering — is not: undoing answers would be cheating.
  function change(labelKey, merge, apply, before) {
    if (viewOnly) return;
    Undo.run({
      label: I18n.get(labelKey),
      merge,
      do: () => {
        apply();
        refreshSheet();
        nextQuestion();
      },
      undo: () => {
        before();
        refreshSheet();
        nextQuestion();
      },
    });
  }

  const handlers = {
    onOpenMenu() {
      refreshSheet();
      UI.openSheet();
    },
    onSetMode(mode) {
      const previous = state.mode;
      if (mode === previous) return;
      change('undo.game_mode', 'game-mode', () => state.setMode(mode), () => state.setMode(previous));
      setTimeout(() => UI.closeSheet(), 180);
    },
    onSetMastery(n) {
      const previous = state.mastery;
      if (n === previous) return;
      change('undo.game_mastery', 'game-mastery', () => state.setMastery(n), () => state.setMastery(previous));
    },
    onPickRegion(region) {
      const previous = state.region;
      if (region === previous) return;
      change('undo.game_region', 'game-region', () => state.setRegion(region), () => state.setRegion(previous));
      setTimeout(() => UI.closeSheet(), 180);
    },
    // Start over, from the sheet. Undo puts the whole record back, so it
    // needs no confirm (the toast's Undo button is the way back).
    async onReset() {
      if (viewOnly) return;
      const before = structuredClone(state.data);
      await Undo.run({
        label: I18n.get('undo.game_reset'),
        toast: true,
        do: async () => {
          state.replace(await resetProgress());
          refreshSheet();
          nextQuestion();
        },
        undo: async () => {
          state.replace(await saveProgress(before));
          refreshSheet();
          nextQuestion();
        },
      });
      UI.closeSheet();
    },
  };

  function nextQuestion() {
    if (viewOnly) return;
    const q = pickQuestion(state.progress, state.mode, state.region, state.lastCode);
    UI.renderQuestion(q, state.mode, (chosen) => {
      const correct = chosen.code === q.answer.code;
      state.answer(q.answer.code, correct);
      UI.showResult({ chosenCode: chosen.code, correct, onNext: nextQuestion });
    });
  }

  UI.init(handlers);

  // Keep header metrics live on every state change.
  state.subscribe(() => UI.renderStats(state));

  await state.init();

  UI.showGame();
  if (viewOnly) document.getElementById('viewNote').hidden = false;
  nextQuestion();

  // The history screen draws itself each time it is opened.
  window.addEventListener('nav', (event) => {
    if (event.detail?.screen === 'history') renderHistory(historyBody, state);
  });
  renderHistory(historyBody, state);

  // Best-effort save when leaving.
  addEventListener('pagehide', () => state.flushNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') state.flushNow();
  });
  // Fresh.js reloads onto a new build between screens; never with a save
  // still waiting.
  if (typeof Fresh !== 'undefined' && Fresh.holdWhile) Fresh.holdWhile(() => state.dirty);
}

Game.ready(start);
