# WorldFlags

A flag trainer: learn every country's flag and capital, and the US states'
flags and capitals. Built on the `go-webserver` template (Go + Fiber, bolt
storage, link-based sign-in), so it works like the other ProjectPortal apps.

Flags from [hampusborgos/country-flags](https://github.com/hampusborgos/country-flags)
and [iamsenorespana/us-states](https://github.com/iamsenorespana/us-states);
their READMEs and license are in `static/game/credits/`. Capitals come from
`captitals.csv`.

## Run it

```bash
scripts/run.sh            # build if needed and start on http://127.0.0.1:9361
scripts/login.sh          # a login link for the owner
```

```bash
docker/run.sh             # the hardened container, for anything long-lived
```

Settings live in `config/config.yaml` (copy `config/config.example.yaml` on a
fresh clone). The database is in `~/.config/worldflags/` when run from a
checkout. Players get in through a login link or an invite link the owner
makes on the Users and Invite links screens.

## The game

- **Play** (`/play`, the home screen): a flag and four answers. The menu
  button opens game mode, mastery, region and Start over.
- **Four modes**, each with its own mastery: Flags, Capitals, US States,
  US Capitals.
- **Mastery.** A correct answer raises an item's box, a miss lowers it; at the
  mastery setting (1–10, default 3) it counts as mastered.
- **Selection** is random, except a flag you just missed comes back soon.
- **Distractors** come from the same continent about 75% of the time.
- **Streak history** (`/history`): every streak run, with a chart.

Progress belongs to the signed-in account and follows it to any device. It is
stored encrypted, one record per account (`server/models/progress.go`), and
saved after answers through `GET/POST /api/progress` and
`POST /api/progress/reset` (also MCP tools `get_progress`, `save_progress`,
`reset_progress`). The game itself is `static/js/game/`, its look
`static/css/game.css`, and its text the `game:` section of
`config/language.yaml`.
