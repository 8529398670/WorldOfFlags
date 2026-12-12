// Owns the live game state, syncs it to the server, and exposes a tiny
// pub/sub so the UI can react to changes.

import { CONFIG, MODES } from './config.js';
import { loadProgress, saveProgress, saveProgressOnLeave } from './api.js';
import { scoreAnswer, summarize, recomputeMastery } from './engine.js';
import { debounce } from './utils.js';

export class GameState {
  constructor() {
    this.data = null;
    this.dirty = false; // changed since the last save reached the server
    this.lastCode = null;
    // A viewer (view link or viewer role) only looks: nothing is ever saved.
    this.readOnly = false;
    this._subs = new Set();
    const flush = debounce(() => this._flush(), CONFIG.saveDebounce);
    this._save = () => {
      if (this.readOnly) return;
      this.dirty = true;
      flush();
    };
  }

  async init() {
    this.data = await loadProgress();
    // Defensive defaults in case the server returned a sparse object.
    this.data.settings ||= { region: 'all' };
    this.data.stats ||= { answered: 0, correct: 0, currentStreak: 0, bestStreak: 0 };
    // Per-mode mastery progress: { [modeId]: { CODE: {...} } }.
    this.data.progress ||= {};
    // Migrate legacy sessions that stored a single flat `flags` map (which was
    // the country-flags mode) into the per-mode structure.
    if (this.data.flags && Object.keys(this.data.flags).length && !this.data.progress.flags) {
      this.data.progress.flags = this.data.flags;
    }
    delete this.data.flags;
    this.data.streaks ||= []; // completed streak runs: { len, endedAt }
    this.emit();
    return this.data;
  }

  // The progress map for a given mode (created on first use).
  progressFor(modeId) {
    return (this.data.progress[modeId] ||= {});
  }

  // The progress map for the mode currently being played.
  get progress() {
    return this.progressFor(this.mode);
  }

  subscribe(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  emit() {
    for (const fn of this._subs) fn(this.data);
  }

  get region() {
    return this.data?.settings?.region || 'all';
  }

  // Swap in a whole record (a reset, or undoing one) and save it.
  replace(data) {
    this.data = data;
    this.lastCode = null;
    this.emit();
  }

  setRegion(region) {
    this.data.settings.region = region;
    this.lastCode = null;
    this.emit();
    this._save();
  }

  // Which question the game asks (see MODES): 'flags' or 'capitals'.
  get mode() {
    const m = this.data?.settings?.mode;
    return MODES[m] ? m : CONFIG.modeDefault;
  }

  setMode(mode) {
    const m = MODES[mode] ? mode : CONFIG.modeDefault;
    this.data.settings.mode = m;
    this.lastCode = null;
    this.emit();
    this._save();
    return m;
  }

  // Correct answers needed before a flag counts as mastered (user setting).
  get mastery() {
    const n = Number(this.data?.settings?.mastery);
    return Number.isFinite(n) && n > 0 ? n : CONFIG.masteryDefault;
  }

  setMastery(n) {
    const v = Math.round(Math.max(CONFIG.masteryMin, Math.min(CONFIG.masteryMax, n)));
    this.data.settings.mastery = v;
    // Re-evaluate existing progress in every mode against the new threshold.
    for (const map of Object.values(this.data.progress)) recomputeMastery(map, v);
    this.emit();
    this._save();
    return v;
  }

  // Record an answer. Returns whether it was correct.
  answer(code, correct) {
    scoreAnswer(this.progress, code, correct, this.mastery);

    const s = this.data.stats;
    s.answered += 1;
    if (correct) {
      s.correct += 1;
      s.currentStreak += 1;
      s.bestStreak = Math.max(s.bestStreak, s.currentStreak);
    } else {
      // A run just ended — log it for the streak history.
      if (s.currentStreak > 0) {
        this.data.streaks.push({ len: s.currentStreak, endedAt: Date.now() });
        if (this.data.streaks.length > 100) {
          this.data.streaks = this.data.streaks.slice(-100);
        }
      }
      s.currentStreak = 0;
    }

    this.lastCode = code;
    this.emit();
    this._save();
    return correct;
  }

  // Mastery summary for the active mode (drives the top progress bar).
  summary() {
    return summarize(this.progress, this.mode, this.region, this.mastery);
  }

  // Mastery summary for any mode (drives the per-mode counts in the picker).
  summaryFor(modeId) {
    return summarize(this.progressFor(modeId), modeId, this.region, this.mastery);
  }

  accuracy() {
    const { answered, correct } = this.data.stats;
    return answered ? Math.round((correct / answered) * 100) : 0;
  }

  async _flush() {
    if (this.readOnly) return;
    this.dirty = false;
    try {
      const saved = await saveProgress(this.data);
      // Keep createdAt authoritative from the server.
      if (saved?.createdAt) this.data.createdAt = saved.createdAt;
    } catch (err) {
      this.dirty = true;
      console.warn('progress save failed (will retry on next answer):', err);
    }
  }

  // Save now, as the tab closes, if anything is still waiting to be saved.
  flushNow() {
    if (this.dirty && !this.readOnly) saveProgressOnLeave(this.data);
    this.dirty = false;
  }
}
