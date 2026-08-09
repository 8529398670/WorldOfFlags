#!/usr/bin/env python3
"""WorldFlags backend — Python standard library only (no pip, no npm).

Responsibilities:
  1. Serve the static frontend from ./public
  2. Serve flag SVGs from ./country-flags/svg at /flags/<code>.svg
  3. Persist per-session progress under data/sessions/<id>.json (the API)
  4. SPA routing: /<sessionId> serves the app, / mints a new id and redirects

Run:
    python3 server.py            # binds 0.0.0.0:9361
    PORT=8080 python3 server.py  # override the port

Threaded (ThreadingHTTPServer) so concurrent players don't block each other,
and progress writes are atomic (write-temp-then-rename). No third-party
packages — it runs anywhere Python 3.8+ is installed.

There is no login, by design: whoever has the URL has the session, and ids
travel in plain sight. So the hardening here defends everything *around* that
choice — path traversal, malformed or oversized payloads, unbounded disk
growth, slow clients holding threads open, and the browser-side attacks a
strict CSP shuts down. See dockerRun.sh for the container-level half.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

# --- Paths ------------------------------------------------------------------
# Resolved once, at import: the containment checks below compare against these,
# and re-resolving per request would let a symlink swapped in mid-flight be
# judged against a different base than the one it was checked with.
ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = (ROOT / "public").resolve()
FLAGS_DIR = (ROOT / "country-flags" / "svg").resolve()
STATE_FLAGS_DIR = (ROOT / "us-states" / "images" / "flags").resolve()
SESSIONS_DIR = ROOT / "data" / "sessions"
SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
SESSIONS_DIR = SESSIONS_DIR.resolve()

PORT = int(os.environ.get("PORT", "9361"))
HOST = os.environ.get("HOST", "0.0.0.0")

# Access logging is off by default (it was silent before); set to 1 to get it
# back when something needs debugging.
VERBOSE = os.environ.get("WORLDFLAGS_VERBOSE", "") not in ("", "0", "false")

# --- Session ids ------------------------------------------------------------
# Ids are minted client-side; the server only validates their shape. Custom
# ids (e.g. /my-flags) are allowed as long as they match this pattern.
ID_PATTERN = re.compile(r"^[0-9A-Za-z_-]{4,40}$")
FLAG_PATTERN = re.compile(r"^[a-z0-9-]+\.svg$")
STATE_FLAG_PATTERN = re.compile(r"^[a-z-]+-large\.png$")
CODE_PATTERN = re.compile(r"^[A-Z]{2}$")

# Game modes with their own mastery progress (see public/js/config.js).
KNOWN_MODES = ("flags", "capitals", "us-states", "us-capitals")
# Mirrors REGIONS in public/js/countries.data.js. Anything else is stored as
# "all" rather than persisted verbatim — the field used to accept any string,
# which made it the one unbounded thing a client could park in a session file.
KNOWN_REGIONS = ("all", "Africa", "Asia", "Europe", "North America",
                 "South America", "Oceania")

# --- Limits -----------------------------------------------------------------
# A full session payload — every country, every mode, 100 streaks — is a few
# tens of KB. 256 KB is generous and still far below the old 1 MB.
MAX_BODY_BYTES = 256 * 1024
# Overshoot we're willing to read and throw away to keep a connection usable
# (see _read_body). Past this it's cheaper to close the connection.
DRAIN_LIMIT = 1024 * 1024
MAX_PATH_LEN = 2048
# Counters are per-flag tallies, not money: anything past a billion is a client
# bug or someone playing games with the payload.
MAX_COUNTER = 10 ** 9
MAX_TIMESTAMP = 10 ** 15  # ms since epoch, ~33000 AD
# Nothing prunes data/sessions, so an unauthenticated POST loop would otherwise
# fill the volume one 4 KB file at a time. Existing sessions keep working after
# the cap; only *new* ids are refused.
MAX_SESSIONS = int(os.environ.get("WORLDFLAGS_MAX_SESSIONS", "20000"))
# Per-client budget for /api/ requests: a burst of 60, refilling 2/second. A
# human answering questions needs a small fraction of that.
RATE_BURST = 60
RATE_REFILL_PER_SEC = 2.0
# How long a client may hold a connection without completing a request. Without
# this, a handful of sockets opened and left idle pin threads forever.
REQUEST_TIMEOUT = 30

# Guard concurrent writes to the same session file.
_write_lock = threading.Lock()

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
    ".woff2": "font/woff2",
}


# --- Response headers -------------------------------------------------------
# The CSP is built from the page itself at startup rather than hardcoded: the
# theme bootstrap in index.html has to run inline (it sets data-theme before
# first paint, or the light theme flashes), and hashing whatever is actually in
# the file means editing that script can't silently break the page. Everything
# else is 'self', and default-src 'none' means anything added later has to be
# allowed deliberately.
_INLINE_SCRIPT_RE = re.compile(
    rb"<script(?![^>]*\bsrc\s*=)[^>]*>(.*?)</script>", re.IGNORECASE | re.DOTALL
)


def _inline_script_hashes(html: bytes):
    return [
        "'sha256-" + base64.b64encode(hashlib.sha256(m.group(1)).digest()).decode() + "'"
        for m in _INLINE_SCRIPT_RE.finditer(html)
    ]


def _build_csp() -> str:
    try:
        html = (PUBLIC_DIR / "index.html").read_bytes()
    except OSError:
        html = b""
    script_src = " ".join(["'self'"] + _inline_script_hashes(html))
    return "; ".join([
        "default-src 'none'",
        "script-src " + script_src,
        "style-src 'self'",
        "img-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "manifest-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ])


SECURITY_HEADERS = {
    "Content-Security-Policy": _build_csp(),
    # Flag SVGs are served as image/svg+xml; without nosniff a browser is free
    # to sniff a stray file as HTML and run it in this origin.
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    # Session ids live in the URL, so keeping this app out of frames also keeps
    # the id out of a framing page's reach.
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=(), payment=()",
}


# --- Rate limiting ----------------------------------------------------------
# Token bucket per client address. Behind a reverse proxy every request appears
# to come from the proxy, so this throttles the proxy as a whole — fine for the
# thing it defends against here (one client hammering the write path), but
# worth revisiting if this ever sits behind a shared ingress.
_rate_lock = threading.Lock()
_buckets: dict[str, tuple[float, float]] = {}  # ip -> (tokens, last_seen)


def rate_limit_ok(client_ip: str) -> bool:
    now = time.monotonic()
    with _rate_lock:
        tokens, last = _buckets.get(client_ip, (float(RATE_BURST), now))
        tokens = min(RATE_BURST, tokens + (now - last) * RATE_REFILL_PER_SEC)
        allowed = tokens >= 1.0
        _buckets[client_ip] = (tokens - 1.0 if allowed else tokens, now)
        if len(_buckets) > 4096:
            cutoff = now - 300
            for ip in [k for k, (_, seen) in _buckets.items() if seen < cutoff]:
                del _buckets[ip]
        return allowed


# --- Session storage --------------------------------------------------------
_count_lock = threading.Lock()
_session_count = None  # counted lazily on the first new-session attempt


def reserve_session_slot() -> bool:
    """Claim room for one new session file, or refuse once the cap is hit."""
    global _session_count
    with _count_lock:
        if _session_count is None:
            try:
                _session_count = sum(1 for _ in SESSIONS_DIR.glob("*.json"))
            except OSError:
                _session_count = 0
        if _session_count >= MAX_SESSIONS:
            return False
        _session_count += 1
        return True


def safe_child(base: Path, rel: str):
    """Resolve `rel` beneath `base`, or None if it escapes or isn't resolvable.

    Every caller already matches the name against a pattern with no dots or
    slashes in it, so this is the second lock on the same door — it's here so
    that loosening a pattern later can't turn into a file-read primitive.
    """
    try:
        target = (base / rel).resolve()
    except (OSError, ValueError, RuntimeError):
        return None
    return target if base in target.parents else None


# --- Flags -----------------------------------------------------------------
# Every flag is displayed at an identical size, so the SVG must stretch to fill
# its box instead of letterboxing itself. SVGs default to
# preserveAspectRatio="xMidYMid meet", which keeps their own proportions no
# matter what CSS asks for — so we rewrite it to "none" as we serve. The source
# files in country-flags/ are never modified. Results are cached in memory.
# The cache is bounded by FLAG_PATTERN plus the files that actually exist:
# misses are never cached, so a flood of bogus names can't grow it.
_flag_cache: dict[str, bytes] = {}
_flag_lock = threading.Lock()
_SVG_TAG_RE = re.compile(rb"<svg\b", re.IGNORECASE)
_PAR_RE = re.compile(rb'\s+preserveAspectRatio\s*=\s*"[^"]*"', re.IGNORECASE)


def load_flag(path: Path, name: str):
    cached = _flag_cache.get(name)
    if cached is not None:
        return cached
    try:
        data = path.read_bytes()
    except OSError:
        return None
    data = _PAR_RE.sub(b"", data, count=1)  # drop any existing value
    data = _SVG_TAG_RE.sub(b'<svg preserveAspectRatio="none"', data, count=1)
    with _flag_lock:
        _flag_cache[name] = data
    return data


def session_file(session_id: str) -> Path:
    return SESSIONS_DIR / f"{session_id}.json"


def now_ms() -> int:
    return int(time.time() * 1000)


def empty_session(session_id: str) -> dict:
    ts = now_ms()
    return {
        "id": session_id,
        "createdAt": ts,
        "updatedAt": ts,
        "settings": {"region": "all", "mode": "flags", "mastery": 3},
        "stats": {"answered": 0, "correct": 0, "currentStreak": 0, "bestStreak": 0},
        # Per-mode mastery progress: {mode: {CODE: {...}}}.
        "progress": {},
        "streaks": [],  # completed streak runs: {"len": n, "endedAt": ms}
    }


def read_session(session_id: str):
    try:
        with session_file(session_id).open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def write_session(session_id: str, data: dict) -> None:
    path = session_file(session_id)
    tmp = path.with_suffix(".json.tmp")
    with _write_lock:
        with tmp.open("w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
            fh.flush()
            # rename() is atomic, but only orders the *name* change. Without
            # this the rename can land before the bytes do, so a power cut
            # leaves a session file that exists and is empty.
            os.fsync(fh.fileno())
        tmp.replace(path)  # atomic on the same filesystem


def _num(value, default=0, lo=None, hi=None):
    try:
        out = type(default)(value)
    except (TypeError, ValueError, OverflowError):
        return default
    if lo is not None or hi is not None:
        out = clamp(out, lo if lo is not None else out, hi if hi is not None else out)
    return out


def clamp(value, lo, hi):
    return max(lo, min(hi, value))


def _counter(value):
    return _num(value, 0, 0, MAX_COUNTER)


def _timestamp(value):
    return _num(value, 0, 0, MAX_TIMESTAMP)


def _clean_item_map(raw) -> dict:
    """Sanitize one mode's { CODE: {progress} } map."""
    out = {}
    if isinstance(raw, dict):
        for code, v in raw.items():
            if not CODE_PATTERN.match(code) or not isinstance(v, dict):
                continue
            out[code] = {
                "seen": _counter(v.get("seen")),
                "correct": _counter(v.get("correct")),
                "wrong": _counter(v.get("wrong")),
                "box": clamp(_num(v.get("box"), 0), 0, 10),
                "streak": _counter(v.get("streak")),
                "mastered": bool(v.get("mastered")),
                "needsRetry": bool(v.get("needsRetry")),
                "lastSeen": _timestamp(v.get("lastSeen")),
            }
    return out


def sanitize_session(session_id: str, incoming, existing) -> dict:
    """Never trust the client payload — rebuild a known-good structure."""
    base = empty_session(session_id)
    if not isinstance(incoming, dict):
        return base

    settings = incoming.get("settings")
    if not isinstance(settings, dict):
        settings = {}
    region = settings.get("region")
    mode = settings.get("mode")
    base["settings"] = {
        "region": region if region in KNOWN_REGIONS else "all",
        # Which question the game asks: identify the flag, or its capital.
        "mode": mode if mode in KNOWN_MODES else "flags",
        # Correct answers needed to master a flag (per-user slider).
        "mastery": clamp(_num(settings.get("mastery"), 3), 1, 10),
    }

    stats = incoming.get("stats")
    if not isinstance(stats, dict):
        stats = {}
    base["stats"] = {
        "answered": _counter(stats.get("answered")),
        "correct": _counter(stats.get("correct")),
        "currentStreak": _counter(stats.get("currentStreak")),
        "bestStreak": _counter(stats.get("bestStreak")),
    }

    # Per-mode mastery progress. Only known modes are kept.
    progress = {}
    raw_progress = incoming.get("progress")
    if isinstance(raw_progress, dict):
        for mode_id, m in raw_progress.items():
            if mode_id in KNOWN_MODES:
                progress[mode_id] = _clean_item_map(m)
    # Migrate a legacy flat `flags` map (pre-multimode sessions) into 'flags'.
    if "flags" not in progress:
        legacy = _clean_item_map(incoming.get("flags"))
        if legacy:
            progress["flags"] = legacy
    base["progress"] = progress

    # Streak history — keep the most recent 100 well-formed entries.
    streaks = []
    raw_streaks = incoming.get("streaks")
    if isinstance(raw_streaks, list):
        for s in raw_streaks[-100:]:
            if not isinstance(s, dict):
                continue
            length = _counter(s.get("len"))
            if length <= 0:
                continue
            streaks.append({"len": length, "endedAt": _timestamp(s.get("endedAt"))})
    base["streaks"] = streaks

    # Keep createdAt authoritative from the first write.
    if existing and existing.get("createdAt"):
        base["createdAt"] = _timestamp(existing.get("createdAt")) or base["createdAt"]
    elif incoming.get("createdAt"):
        base["createdAt"] = _timestamp(incoming.get("createdAt")) or base["createdAt"]
    base["updatedAt"] = now_ms()
    return base


def _reject_constant(name):
    """json.loads accepts Infinity/NaN by default; nothing downstream wants them."""
    raise ValueError("unsupported JSON constant: " + name)


class BadRequestBody(Exception):
    """Unusable request framing — kept distinct from a merely oversized body."""


class Handler(BaseHTTPRequestHandler):
    server_version = "WorldFlags/1.0"
    protocol_version = "HTTP/1.1"
    timeout = REQUEST_TIMEOUT

    def version_string(self):
        # The default appends "Python/3.12.13", handing over the exact
        # interpreter build to anyone shopping for a matching CVE. (Overriding
        # this rather than blanking sys_version avoids the trailing space the
        # base implementation would leave behind.)
        return self.server_version

    # --- helpers ---------------------------------------------------------
    def _send(self, status, body=b"", content_type="text/plain; charset=utf-8",
              cache=False, extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        headers = dict(SECURITY_HEADERS)
        headers["Cache-Control"] = "public, max-age=3600" if cache else "no-cache"
        if self.close_connection:
            # Say so rather than just hanging up: a client that has been told
            # not to reuse the socket won't pipeline another request into a
            # connection that is about to disappear.
            headers["Connection"] = "close"
        headers.update(extra or {})
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_json(self, status, obj):
        # no-store, not no-cache: session progress has no business sitting in a
        # shared cache on the way back to a browser.
        self._send(status, json.dumps(obj), "application/json; charset=utf-8",
                   extra={"Cache-Control": "no-store"})

    def _serve_file(self, path: Path, cache=False):
        try:
            body = path.read_bytes()
        except (OSError, ValueError):
            return False
        ctype = MIME.get(path.suffix.lower(), "application/octet-stream")
        self._send(200, body, ctype, cache=cache)
        return True

    def _drain(self, count: int) -> None:
        """Swallow `count` bytes of a body we don't want, so the socket stays sane."""
        while count > 0:
            try:
                chunk = self.rfile.read(min(count, 64 * 1024))
            except OSError:
                break
            if not chunk:
                break
            count -= len(chunk)
        if count > 0:
            self.close_connection = True

    def _read_body(self, limit=MAX_BODY_BYTES):
        """Read a request body, refusing — and where cheap, draining — big ones.

        The draining is the part that matters. This is HTTP/1.1 with keep-alive,
        so bytes left unread in the socket aren't discarded: they become the
        start of whatever the client sends next, and the connection carries on
        answering nonsense. Returns None when the body is too large; raises
        BadRequestBody when the framing itself is unusable.
        """
        raw_len = self.headers.get("Content-Length", "")
        try:
            length = int(raw_len) if raw_len else 0
        except ValueError:
            # No way to know where this body ends, so the connection can't be
            # reused — there is no safe offset to start the next request from.
            self.close_connection = True
            raise BadRequestBody(raw_len)
        if length < 0:
            self.close_connection = True
            raise BadRequestBody(raw_len)
        if length == 0:
            return b""

        if length > limit:
            # The answer is already 413, so reading the body buys nothing.
            # Deciding here — before the first read — is what keeps a client
            # from announcing 50 MB, sending nothing, and parking a thread
            # until the socket timeout fires.
            if length <= DRAIN_LIMIT:
                self._drain(length)  # small enough that keep-alive is worth saving
            else:
                self.close_connection = True
            return None

        try:
            body = self.rfile.read(length)
        except OSError:
            self.close_connection = True
            return None
        if len(body) < length:  # client hung up mid-body
            self.close_connection = True
            raise BadRequestBody(raw_len)
        return body

    def _same_site(self) -> bool:
        """Reject writes a browser started from someone else's page.

        Not classic CSRF defence — there are no cookies to ride on — but it
        does stop an unrelated site from quietly overwriting the progress of a
        session id it happens to have seen. Non-browser clients send neither
        header and are unaffected.
        """
        site = self.headers.get("Sec-Fetch-Site")
        if site and site not in ("same-origin", "same-site", "none"):
            return False
        origin = self.headers.get("Origin")
        if origin:
            return urlparse(origin).netloc == self.headers.get("Host", "")
        return True

    # --- routing ---------------------------------------------------------
    def do_GET(self):
        self._route("GET")

    def do_HEAD(self):
        self._route("GET")

    def do_PUT(self):
        self._route("PUT")

    def do_POST(self):
        self._route("POST")

    def _route(self, method):
        if len(self.path) > MAX_PATH_LEN:
            return self._send(414, "URI too long")
        path = unquote(urlparse(self.path).path)
        # %00 survives unquote and blows up deeper down, in Path; there is no
        # legitimate request that contains one.
        if "\x00" in path:
            return self._send(400, "Bad request")

        # --- API: session progress -------------------------------------
        if path.startswith("/api/session/"):
            if not rate_limit_ok(self.client_address[0]):
                return self._send_json(429, {"error": "slow down"})

            session_id = path[len("/api/session/"):]
            if not ID_PATTERN.match(session_id):
                return self._send_json(400, {"error": "bad id"})

            if method == "GET":
                existing = read_session(session_id)
                return self._send_json(200, existing or empty_session(session_id))

            if method in ("PUT", "POST"):
                if not self._same_site():
                    return self._send_json(403, {"error": "cross-origin write"})
                try:
                    raw = self._read_body()
                except BadRequestBody:
                    return self._send_json(400, {"error": "bad content-length"})
                if raw is None:
                    return self._send_json(413, {"error": "payload too large"})
                try:
                    incoming = json.loads(raw or b"{}",
                                          parse_constant=_reject_constant)
                except (ValueError, UnicodeDecodeError):
                    return self._send_json(400, {"error": "bad json"})
                existing = read_session(session_id)
                if existing is None and not session_file(session_id).exists():
                    if not reserve_session_slot():
                        return self._send_json(507, {"error": "session limit reached"})
                clean = sanitize_session(session_id, incoming, existing)
                write_session(session_id, clean)
                return self._send_json(200, clean)

            return self._send_json(405, {"error": "method not allowed"})

        # Everything past here is a read; nothing else answers PUT or POST.
        if method != "GET":
            return self._send(405, "Method not allowed")

        # --- Flags -----------------------------------------------------
        if path.startswith("/flags/"):
            name = path[len("/flags/"):]
            if not FLAG_PATTERN.match(name):
                return self._send(404, "Not found")
            target = safe_child(FLAGS_DIR, name)
            body = load_flag(target, name) if target else None
            if body is None:
                return self._send(404, "Flag not found")
            return self._send(200, body, "image/svg+xml", cache=True)

        # --- US state flags (PNG, served as-is) ------------------------
        if path.startswith("/state-flags/"):
            name = path[len("/state-flags/"):]
            if not STATE_FLAG_PATTERN.match(name):
                return self._send(404, "Not found")
            target = safe_child(STATE_FLAGS_DIR, name)
            if not target or not self._serve_file(target, cache=True):
                return self._send(404, "Flag not found")
            return

        # --- Static assets ---------------------------------------------
        if (
            path.startswith("/css/")
            or path.startswith("/js/")
            or path.startswith("/assets/")
            or path in ("/favicon.svg", "/manifest.webmanifest")
        ):
            target = safe_child(PUBLIC_DIR, path.lstrip("/"))
            if not target or not self._serve_file(target):
                return self._send(404, "Not found")
            return

        # --- Root: serve the app; the client restores the remembered
        #     session id from localStorage (or mints a fresh one). ---------
        if path in ("/", ""):
            if self._serve_file(PUBLIC_DIR / "index.html"):
                return

        # --- SPA: /<sessionId> serves the app --------------------------
        maybe_id = path.lstrip("/")
        if "/" not in maybe_id and ID_PATTERN.match(maybe_id):
            if self._serve_file(PUBLIC_DIR / "index.html"):
                return

        return self._send(404, "Not found")

    # Quiet by default; WORLDFLAGS_VERBOSE=1 turns request logging back on.
    def log_message(self, fmt, *args):
        if VERBOSE:
            super().log_message(fmt, *args)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # Both are read during __init__ (server_activate calls listen() with the
    # queue size), so they have to be class attributes — assigning them to an
    # instance afterwards is too late to have any effect. Default backlog is 5;
    # a burst past that is refused by the kernel before the server sees it.
    request_queue_size = 128


def _on_sigterm(signum, frame):
    # `docker stop` sends SIGTERM, which by default kills the process outright
    # and then waits ten seconds before SIGKILL. Raising here interrupts
    # serve_forever's poll loop and reuses the Ctrl-C path, so shutdown is
    # clean and immediate.
    raise KeyboardInterrupt


def run():
    httpd = Server((HOST, PORT), Handler)
    signal.signal(signal.SIGTERM, _on_sigterm)

    print(f"\n  🌍 WorldFlags running → http://localhost:{PORT}\n", flush=True)
    print("  Open the root URL and you will be redirected to a fresh game id.",
          flush=True)
    print("  Share/bookmark that URL to keep your progress.\n", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Shutting down.")
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    run()
