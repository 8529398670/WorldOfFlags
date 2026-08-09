// Bootstraps the game: loads progress, wires the UI, runs the question loop.

import {
  getSessionId,
  newSessionId,
  sessionUrl,
  getStoredSession,
  storeSession,
  isValidId,
} from './session.js';
import { GameState } from './state.js';
import { pickQuestion } from './engine.js';
import { MODES } from './config.js';
import { UI } from './ui.js';
import { getTheme, setTheme, applyTheme } from './theme.js';
import { renderHistory } from './history.js';

async function main() {
  applyTheme(getTheme()); // light by default; the <head> script already ran

  // Resolve which session to use:
  //  • /<id> in the URL  → adopt it (custom, shared or bookmarked) and remember
  //    it as this device's session.
  //  • bare "/"          → reopen the remembered session, or mint a fresh one.
  let id = getSessionId();
  if (isValidId(id)) {
    storeSession(id);
  } else {
    id = getStoredSession() || newSessionId();
    storeSession(id);
    history.replaceState(null, '', `/${id}`);
  }

  const state = new GameState(id);

  const handlers = {
    onOpenMenu() {
      UI.renderStatGrid(state);
      UI.renderModes(state.mode, state);
      UI.setRegionVisible(MODES[state.mode].regional);
      UI.renderRegions(state.region, handlers.onPickRegion);
      UI.renderThemeToggle(getTheme());
      UI.renderMastery(state.mastery);
      UI.setShareUrl(sessionUrl(id));
      UI.openSheet();
    },
    onSetMode(mode) {
      const m = state.setMode(mode);
      UI.renderModes(m, state);
      UI.setRegionVisible(MODES[m].regional);
      UI.renderStatGrid(state); // stat grid reflects the new mode's mastery
      nextQuestion();
      setTimeout(() => UI.closeSheet(), 180);
    },
    onSetMastery(n) {
      const v = state.setMastery(n);
      UI.renderMastery(v);
      UI.renderStatGrid(state);
    },
    onOpenHistory() {
      renderHistory(UI.historyBody, state);
      UI.closeSheet();
      UI.openHistory();
    },
    onSetTheme(theme) {
      setTheme(theme);
      UI.renderThemeToggle(theme);
    },
    async onCopyLink() {
      const url = sessionUrl(id);
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        UI.setShareUrl(url);
      }
      UI.flashCopied();
    },
    onNewGame() {
      // Spawn a brand-new session and make it this device's default.
      const nid = newSessionId();
      storeSession(nid);
      state.flushNow();
      window.location.href = `/${nid}`;
    },
    onReset() {
      if (!confirm('Reset all progress for this game? This clears every mode and cannot be undone.')) return;
      state.data.progress = {};
      state.data.stats = { answered: 0, correct: 0, currentStreak: 0, bestStreak: 0 };
      state.data.streaks = [];
      state.lastCode = null;
      state.emit();
      state._save();
      UI.renderStatGrid(state);
      UI.renderModes(state.mode, state);
      UI.closeSheet();
      nextQuestion();
    },
    onPickRegion(region) {
      state.setRegion(region);
      UI.renderRegions(region, handlers.onPickRegion);
      UI.renderStatGrid(state);
      nextQuestion();
      setTimeout(() => UI.closeSheet(), 180);
    },
  };

  function nextQuestion() {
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

  UI.setShareUrl(sessionUrl(id));
  UI.hideLoader();
  nextQuestion();

  // Best-effort save when leaving.
  addEventListener('pagehide', () => state.flushNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') state.flushNow();
  });
}

main().catch((err) => {
  console.error(err);
  document.getElementById('loader').innerHTML =
    '<div class="loader__error">Failed to load. Check the server and refresh.</div>';
});
