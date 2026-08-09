# 🌍 WorldFlags — Adaptive Flag Trainer

A mobile-first, sleek country-flag learning game. It shows a flag and four
options; pick the right one. Miss it and the **correct answer is revealed**
before you move on. Progress is saved per **session** — your URL is your key.

Built on the [hampusborgos/country-flags](https://github.com/hampusborgos/country-flags)
SVG set (kept in `country-flags/`).

## Run it

```bash
python3 server.py
```

Then open **http://localhost:9361** — you'll be redirected to a fresh game id
such as `http://localhost:9361/01KY7HFE`. **Bookmark or share that URL** to keep
your progress, on any device.

No build step, no `pip install`, no third-party packages — the backend is pure
Python standard library (`http.server`, threaded, atomic writes) and runs on
Python 3.8+. Override the port with `PORT=8080 python3 server.py`.

## How the game helps you learn

- **Spaced repetition (Leitner boxes).** Every flag has a mastery box 0–5. A
  correct answer promotes it (shown less often); a miss demotes it (comes back
  sooner). Reaching box 5 marks the flag **mastered**.
- **Adaptive selection.** The next flag is chosen by weighted random draw —
  unseen and recently-missed flags get the most airtime.
- **Smart distractors.** ~75% of the time the three wrong options come from the
  **same continent**, so the choices are genuinely tricky.
- **Region focus.** Drill a single continent from the menu.
- **Streaks, accuracy, mastery bar** keep momentum visible.

## The session URL

`/<sessionId>` (e.g. `/01KY7HFE`) is both a **bookmarkable link** and the
**key** progress is stored under, server-side in `data/sessions/<id>.json`.

- **This device remembers its session.** The id is cached in `localStorage`, so
  visiting `/` reopens right where you left off (the first visit mints one).
- **Custom ids work.** Type any id into the URL (`/team-europe`, 4–40 chars of
  `A–Z a–z 0–9 _ -`) and it's adopted, saved, and used from then on.
- **"New session"** in the menu spawns a fresh id and makes it this device's
  default. Any old session stays saved at its own URL.

## Project layout — small files for fast iteration

```
server.py                 Pure-stdlib Python server: static + flags + progress API + SPA routing
country-flags/            The cloned flag SVG repo (source assets)
data/sessions/            Saved progress, one JSON file per session id

public/
  index.html              App shell
  css/
    reset.css             Modern reset
    tokens.css            Design tokens (colors, type scale, motion) + light/dark
    base.css              Background, typography, ambient glow
    layout.css            App shell layout (mobile-first, safe-area aware)
    components.css        Chip, metrics, flag card, options, sheet, buttons, loader
    animations.css        Keyframes (pop, shake, shimmer, confetti…)
  js/
    main.js               Bootstrap + the question loop
    config.js             Tunable knobs (timings, weights, option count)
    session.js            Session id <-> URL helpers
    api.js                fetch wrappers for the progress API
    countries.data.js     Curated 197 sovereign states: code, name, region
    engine.js             The learning brain: selection, distractors, scoring
    state.js              Live game state + debounced server sync (pub/sub)
    ui.js                 All DOM rendering + interaction
    effects.js            Haptics + confetti
    utils.js              Tiny helpers (el, shuffle, weightedPick…)
```

## API

- `GET  /api/session/:id` — load saved progress (returns an empty shell if new)
- `PUT  /api/session/:id` — save progress (payload is validated/sanitized)
- `GET  /flags/<code>.svg` — a flag (proxied from `country-flags/svg`)

## Tuning

Open `public/js/config.js` to adjust option count, Leitner weights, the
same-region distractor bias, and auto-advance timing. Add or edit countries in
`public/js/countries.data.js`.

## Keyboard

`1`–`4` pick an option · `Enter` / `→` advance after answering.
