// The learning brain: which item to show next, which distractors to offer,
// and how an item's mastery changes when answered. Works for any mode/dataset
// (world countries or US states) — the mode decides the pool and labels.

import { CONFIG, MODES } from './config.js';
import { COUNTRIES, BY_CODE } from './countries.data.js';
import { US_STATES } from './states.data.js';
import { shuffle, sample, weightedPick } from './utils.js';

// The full item list backing a mode (before any region filter).
function datasetFor(mode) {
  return MODES[mode]?.dataset === 'us' ? US_STATES : COUNTRIES;
}

// Items in the active pool for a mode. The region filter only applies to
// modes that opt in (`regional`) — US states are always one pool.
export function poolFor(mode, region) {
  const items = datasetFor(mode);
  if (!MODES[mode]?.regional || !region || region === 'all') return items;
  return items.filter((c) => c.region === region);
}

function itemProgress(progress, code) {
  return progress[code] || null;
}

// Weight for how much an item "wants" to be asked.
//
// Every item is equally likely (true random) EXCEPT one you just got wrong —
// that carries `retryWeight` so it comes back within a few questions. Answering
// it correctly clears the flag, so it floats straight back into the normal
// random pool rather than being drilled.
function selectionWeight(prog) {
  return prog?.needsRetry ? CONFIG.retryWeight : 1;
}

// Choose the next item to quiz (never the one just shown).
export function pickQuestion(progress, mode, region, lastCode = null) {
  const pool = poolFor(mode, region);
  const avoided = pool.filter((c) => c.code !== lastCode);
  const list = avoided.length ? avoided : pool;

  const answer = weightedPick(
    list.map((c) => ({ item: c, weight: selectionWeight(itemProgress(progress, c.code)) }))
  );

  const options = buildOptions(answer, datasetFor(mode));
  return { answer, options };
}

// Build the four options: the answer plus plausible distractors, drawn from the
// SAME dataset. For countries, prefer same-region distractors most of the time
// (harder + more instructive); US states have no region, so this is a no-op and
// distractors are any other state.
function buildOptions(answer, dataset) {
  const need = CONFIG.optionCount - 1;
  const all = dataset.filter((c) => c.code !== answer.code);

  let distractors = [];
  if (answer.region && Math.random() < CONFIG.sameRegionBias) {
    const sameRegion = all.filter((c) => c.region === answer.region);
    distractors = sample(sameRegion, need);
  }
  // Top up from the whole dataset if a region was too small (or no bias round).
  if (distractors.length < need) {
    const chosen = new Set(distractors.map((c) => c.code));
    const rest = sample(
      all.filter((c) => !chosen.has(c.code)),
      need - distractors.length
    );
    distractors = distractors.concat(rest);
  }

  return shuffle([answer, ...distractors]);
}

// Mutate (and return) an item's progress after an answer.
// `threshold` is the user's mastery setting (correct answers needed).
export function scoreAnswer(progress, code, correct, threshold) {
  const prog =
    progress[code] ||
    (progress[code] = {
      seen: 0,
      correct: 0,
      wrong: 0,
      box: 0,
      streak: 0,
      mastered: false,
      needsRetry: false,
      lastSeen: 0,
    });

  prog.seen += 1;
  prog.lastSeen = Date.now();

  if (correct) {
    prog.correct += 1;
    prog.streak += 1;
    // Accumulate up to the max the slider allows — NOT the current threshold —
    // so lowering then raising the slider never destroys earned progress.
    prog.box = Math.min(CONFIG.masteryMax, prog.box + 1);
    prog.needsRetry = false; // redeemed — back into the true-random pool
    prog.mastered = prog.box >= threshold;
  } else {
    prog.wrong += 1;
    prog.streak = 0;
    prog.box = Math.max(0, prog.box - 1);
    prog.needsRetry = true; // bring it back soon
    prog.mastered = false; // must re-earn mastery
  }
  return prog;
}

// Re-evaluate every item against a new mastery threshold (slider moved).
// Only the derived `mastered` flag changes — `box` (earned progress) is left
// alone, so moving the slider is always non-destructive and reversible.
export function recomputeMastery(progress, threshold) {
  for (const prog of Object.values(progress)) {
    prog.mastered = prog.box >= threshold;
  }
}

// Aggregate mastery stats for a mode, used by the header / progress bar and the
// per-mode counts in the mode picker.
export function summarize(progress, mode, region, threshold) {
  const pool = poolFor(mode, region);
  let mastered = 0;
  let seen = 0;
  for (const c of pool) {
    const p = progress[c.code];
    if (!p || p.seen === 0) continue;
    seen += 1;
    if (p.box >= threshold) mastered += 1;
  }
  return { total: pool.length, seen, mastered };
}

export function countryName(code) {
  return BY_CODE[code]?.name || code;
}
