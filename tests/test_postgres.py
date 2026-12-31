"""The reuse of Postgres connections, without a database: connections are fakes."""
import socket
import unittest
from unittest import mock

try:
    import psycopg2
    import postgres
except ImportError:
    psycopg2 = None


@unittest.skipIf(psycopg2 is None, "psycopg2 not installed")
class PoolTest(unittest.TestCase):
    def setUp(self):
        self.opened = []

        def open_new():
            self.opened.append(mock.Mock(name=f"connection {len(self.opened)}"))
            return self.opened[-1]
        self.pool = postgres.Pool(open_new)

    def test_a_finished_connection_is_used_again_with_nothing_left_over(self):
        first = self.pool.get(); first.cursor(); first.close()
        self.opened[0].rollback.assert_called_once()
        self.opened[0].close.assert_not_called()
        self.pool.get()
        self.assertEqual(len(self.opened), 1)

    def test_two_requests_never_share_one(self):
        a, b = self.pool.get(), self.pool.get()
        self.assertIsNot(a._conn, b._conn)
        a.close(); a.close()                       # closing twice gives it back once
        self.pool.get(); self.pool.get()
        self.assertEqual(len(self.opened), 3)

    def test_it_cant_be_used_after_close(self):
        a = self.pool.get(); a.close()
        with self.assertRaises(psycopg2.InterfaceError):
            a.cursor()

    def test_one_the_database_closed_is_replaced(self):
        self.pool.get().close()
        self.opened[0].cursor.return_value.execute.side_effect = psycopg2.OperationalError("closed")
        self.assertIs(self.pool.get()._conn, self.opened[1])
        self.opened[0].close.assert_called_once()

    def test_a_broken_one_is_not_kept(self):
        a = self.pool.get()
        self.opened[0].rollback.side_effect = psycopg2.InterfaceError("closed")
        a.close()
        self.opened[0].close.assert_called_once()
        self.assertEqual(len(self.pool._unused), 0)

    def test_old_and_spare_ones_are_closed(self):
        with mock.patch.object(postgres.time, "monotonic", return_value=1000):
            self.pool.get().close()
        with mock.patch.object(postgres.time, "monotonic", return_value=1000 + postgres.KEEP_SECONDS):
            self.pool.get()
        self.opened[0].close.assert_called_once()
        busy = [self.pool.get() for _ in range(postgres.KEEP_UNUSED + 2)]
        for conn in busy:
            conn.close()
        self.assertEqual(len(self.pool._unused), postgres.KEEP_UNUSED)
        self.assertEqual(sum(c.close.called for c in self.opened), 3)


@unittest.skipIf(psycopg2 is None, "psycopg2 not installed")
class AddressTest(unittest.TestCase):
    URL = "postgresql://user:pw@db.example.com/app?sslmode=require"

    def look_up(self, url, *ips):
        found = [(socket.AF_INET6 if ":" in ip else socket.AF_INET, 1, 6, "", (ip, 0)) for ip in ips]
        with mock.patch.object(postgres.socket, "getaddrinfo", return_value=found):
            return postgres.addresses(url)

    def test_ipv4_comes_first_and_ipv6_stays_as_a_fallback(self):
        self.assertEqual(self.look_up(self.URL, "2001:db8::1", "192.0.2.1", "192.0.2.2"), {
            "host": "db.example.com,db.example.com,db.example.com", "hostaddr": "192.0.2.1,192.0.2.2,2001:db8::1"})

    def test_unusual_addresses_are_left_alone(self):
        for url in ("postgresql:///app?host=/var/run/postgresql", "postgresql://a,b/app", "postgresql://db/app?hostaddr=192.0.2.9"):
            self.assertEqual(self.look_up(url, "192.0.2.1"), {}, url)
        with mock.patch.object(postgres.socket, "getaddrinfo", side_effect=socket.gaierror):
            self.assertEqual(postgres.addresses(self.URL), {})


if __name__ == "__main__":
    unittest.main()
