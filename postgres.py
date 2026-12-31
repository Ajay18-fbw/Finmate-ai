"""Postgres connections, reused between requests.

Opening one takes several trips to the database: seconds on a slow line, against a fraction of
a second for a query. So a connection the app has finished with is kept for the next request.
"""
import socket
import time
from collections import deque

import psycopg2
import psycopg2.extras

CONNECT_TIMEOUT = 15      # seconds, per address
# Notice a connection the network dropped silently, instead of waiting on it for minutes.
NOTICE_DROPS = {"keepalives_idle": 30, "keepalives_interval": 5, "keepalives_count": 3, "tcp_user_timeout": 15000}
KEEP_UNUSED = 5           # finished connections to keep at most
KEEP_SECONDS = 240        # Neon's free plan sleeps after 5 minutes without queries


def addresses(url):
    """Extra settings that try the database's IPv4 addresses before its IPv6 ones. On a network
    with broken IPv6, the driver otherwise waits out the time limit on every IPv6 address first."""
    parts = psycopg2.extensions.parse_dsn(url)
    host = parts.get("host", "")
    if not host or host.startswith("/") or "," in host or "hostaddr" in parts:
        return {}
    try:
        found = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return {}             # let the driver report it
    found.sort(key=lambda a: a[0] != socket.AF_INET)
    ips = list(dict.fromkeys(a[4][0] for a in found))
    return {"host": ",".join([host] * len(ips)), "hostaddr": ",".join(ips)}


def open_connection(url):
    # Encrypted unless the address itself says otherwise (?sslmode=disable, for a local database).
    ssl = {} if "sslmode=" in url else {"sslmode": "require"}
    return psycopg2.connect(url, connect_timeout=CONNECT_TIMEOUT,
                            cursor_factory=psycopg2.extras.RealDictCursor,
                            **NOTICE_DROPS, **ssl, **addresses(url))


class Pool:
    def __init__(self, open_new):
        self._open_new = open_new
        self._unused = deque()        # (connection, when it was given back), newest last

    def get(self):
        while True:
            try:
                conn, since = self._unused.pop()
            except IndexError:
                return Borrowed(self, self._open_new())
            if time.monotonic() - since < KEEP_SECONDS and self._works(conn):
                return Borrowed(self, conn)
            self._drop(conn)

    def give_back(self, conn):
        try:
            conn.rollback()           # what wasn't committed is undone, as closing would do
        except psycopg2.Error:
            return self._drop(conn)
        if len(self._unused) < KEEP_UNUSED:
            self._unused.append((conn, time.monotonic()))
        else:
            self._drop(conn)

    @staticmethod
    def _works(conn):
        """The database may have closed it since: it slept, restarted or moved."""
        try:
            conn.cursor().execute("SELECT 1")
            return True
        except psycopg2.Error:
            return False

    @staticmethod
    def _drop(conn):
        try:
            conn.close()
        except psycopg2.Error:
            pass


class Borrowed:
    """A connection from the pool. close() gives it back."""
    def __init__(self, pool, conn):
        self._pool, self._conn = pool, conn

    def __getattr__(self, name):
        if self._conn is None:
            raise psycopg2.InterfaceError("connection already closed")
        return getattr(self._conn, name)

    def close(self):
        conn, self._conn = self._conn, None
        if conn is not None:
            self._pool.give_back(conn)
