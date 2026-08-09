#!/usr/bin/env bash
#
# Build the WorldFlags image and (re)start it as a permanently-running
# container. Safe to run repeatedly — it rebuilds and replaces the container.
#
#   ./dockerRun.sh                      # build + run on port 9361
#   PORT=8080 ./dockerRun.sh            # publish on a different host port
#   BIND_ADDR=127.0.0.1 ./dockerRun.sh  # this machine only, no LAN access
#
set -euo pipefail

IMAGE="worldflags"
CONTAINER="worldflags"
PORT="${PORT:-9361}"
DATA_VOLUME="worldflags-data"   # named volume: progress survives rebuilds
# Empty means every interface, which is what you want for playing on a phone
# over the LAN. Set BIND_ADDR=127.0.0.1 to keep it on this machine.
BIND_ADDR="${BIND_ADDR:-}"

# Always run from the project directory (where the Dockerfile lives).
cd "$(dirname "$0")"

# Fail early with a friendly message if the Docker daemon isn't up.
if ! docker info >/dev/null 2>&1; then
  echo "✗ Docker daemon isn't running. Start Docker Desktop and try again." >&2
  exit 1
fi

echo "▶ Building '${IMAGE}' image…"
# --pull so a rebuild picks up a patched base image instead of reusing the
# copy that was cached whenever this machine first saw the tag.
docker build --pull -t "${IMAGE}" .

echo "▶ Replacing any existing '${CONTAINER}' container…"
docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true

# The container serves static files and writes small JSON files to one
# directory. It needs no privileges beyond that, so it is given none:
#
#   --cap-drop ALL          binding 9361 is above 1024, so no capability is
#                           required; nothing else here wants one either.
#   --no-new-privileges     a setuid binary in the image can never be used to
#                           regain what --cap-drop just removed.
#   --read-only             /app/data is the only thing written, and it is a
#                           volume. Sealing the rest means a bug that gets to
#                           write a file has nowhere to put it — no dropped
#                           payload, no rewritten server.py. This works only
#                           because PYTHONDONTWRITEBYTECODE is set in the
#                           image; otherwise Python tries to write .pyc files
#                           into /app at import and the container dies on boot.
#   --tmpfs /tmp            somewhere for the stdlib to fall back to, mounted
#                           noexec so it cannot become a place to run things.
#   --pids-limit            a thread per connection is how ThreadingHTTPServer
#                           works, and threads count here — this is the ceiling
#                           on how far a connection flood can push that.
#   --memory                bounds the same flood in the other dimension.
#
# There is deliberately no --user override: the progress volume is owned by
# uid 1000 and the image already runs as uid 1000, so forcing the host's uid
# would just lock the container out of its own data. (This differs from the
# bind-mount setup in WSWO-LP, where --user is what keeps host file ownership
# correct.)
docker run -d \
  --name "${CONTAINER}" \
  --restart unless-stopped \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=16m \
  --pids-limit 512 \
  --memory 256m \
  -p "${BIND_ADDR:+${BIND_ADDR}:}${PORT}:9361" \
  -v "${DATA_VOLUME}:/app/data" \
  "${IMAGE}" >/dev/null

cat <<EOF

✅ WorldFlags is live → http://localhost:${PORT}

   It will keep running and restart automatically (on crash or reboot)
   until you explicitly stop it.

   Follow logs:   docker logs -f ${CONTAINER}
   Stop:          docker stop ${CONTAINER}
   Start again:   docker start ${CONTAINER}
   Remove:        docker rm -f ${CONTAINER}

   Saved games live in the '${DATA_VOLUME}' volume (survives rebuilds).
   Back up:       docker run --rm -v ${DATA_VOLUME}:/data -v "\$PWD":/backup alpine \\
                    tar czf /backup/worldflags-sessions.tgz -C /data .
EOF
