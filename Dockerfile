# WorldFlags — lightweight container.
# Pure-stdlib Python: no pip install, no build step. Tiny Alpine base.
#
# Pinned to an exact interpreter and Alpine release rather than the floating
# 3.12-alpine tag, so a rebuild months from now produces the same thing instead
# of silently landing on a new Alpine major. Bump it deliberately; `docker
# build --pull` still picks up rebuilds of this tag, which is where CVE fixes
# for the base arrive. For byte-for-byte reproducibility, replace the tag with
# the digest printed by: docker image inspect --format '{{.RepoDigests}}'
FROM python:3.12.13-alpine3.24

# Unbuffered logs; the server reads PORT/HOST from the environment.
# No .pyc files: nothing here benefits from them, and they are the one thing
# the app would otherwise try to write outside /app/data — which matters
# because dockerRun.sh mounts the root filesystem read-only.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=9361 \
    HOST=0.0.0.0

# Run as an unprivileged user. The uid is fixed rather than left to adduser's
# next-free choice: the progress volume is owned by whoever wrote it, and a uid
# that drifts between rebuilds locks the container out of its own data.
RUN adduser -D -H -u 1000 app

WORKDIR /app

# Only what the server needs at runtime (server + frontend + flag images).
COPY server.py ./
COPY public ./public
COPY country-flags/svg ./country-flags/svg
COPY us-states/images/flags ./us-states/images/flags

# Progress is written here. A volume is mounted over it (see dockerRun.sh)
# so saved games survive container restarts and rebuilds.
#
# Only data/ is handed to the app user. The code stays owned by root and
# read-only to the process serving it, so nothing the server does at runtime
# can rewrite server.py or swap out a frontend file.
RUN mkdir -p data/sessions && chown -R app:app /app/data

USER app

EXPOSE 9361

# Healthcheck: a static asset returns 200 with no side effects. It deliberately
# avoids /api/, which is rate limited — a probe every 30s should never be
# spending a client's request budget.
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:9361/favicon.svg', timeout=3).status==200 else 1)"

CMD ["python", "server.py"]
