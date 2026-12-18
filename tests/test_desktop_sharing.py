"""Local-only network tests. No advertisements or access from other devices."""

import socket
import threading
import time
import unittest
from unittest.mock import patch

from desktop.sharing import Sharing, lan_address


class SharingTests(unittest.TestCase):
    def test_no_network_or_public_address(self):
        for ip in ("127.0.0.1", "0.0.0.0", "8.8.8.8"):
            with patch("desktop.sharing.get_lan_ip", return_value=ip):
                self.assertIsNone(lan_address())

    @patch("desktop.sharing.lan_address", return_value="127.0.0.2")
    @patch("desktop.sharing.Sharing.advertise")
    def test_stop_during_stream(self, advertise, address):
        with socket.create_server(("127.0.0.1", 0)) as local:
            port = local.getsockname()[1]
            sharing = Sharing(port)
            self.addCleanup(sharing.close)
            remote = ("127.0.0.2", port)
            local.settimeout(3)

            def send():
                with local.accept()[0] as conn:
                    conn.settimeout(3)
                    try:
                        while True:
                            conn.sendall(b"x" * 65536)
                    except OSError:
                        pass

            for _ in range(3):
                sharing.start()
                thread = threading.Thread(target=send, daemon=True)
                thread.start()
                with socket.create_connection(remote, timeout=3) as client:
                    self.assertEqual(client.recv(1), b"x")
                    # A slow receiver must not delay the off switch.
                    time.sleep(0.1)
                    start = time.monotonic()
                    sharing.stop()
                    self.assertLess(time.monotonic() - start, 2)
                    with self.assertRaises(ConnectionRefusedError):
                        socket.create_connection(remote, timeout=1)
                thread.join(3)
                self.assertFalse(thread.is_alive())
            self.assertEqual(advertise.call_count, 3)

    @patch("desktop.sharing.lan_address", return_value="127.0.0.2")
    def test_conflicting_port(self, address):
        with socket.create_server(("127.0.0.2", 0)) as occupied:
            sharing = Sharing(occupied.getsockname()[1])
            self.addCleanup(sharing.close)
            sharing.start()
            self.assertFalse(sharing.status()["enabled"])
            self.assertTrue(sharing.error)
