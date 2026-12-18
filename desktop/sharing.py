"""Session-only LAN access to the running loopback library."""

import asyncio
import ipaddress
import logging
import socket
import threading
from concurrent.futures import ThreadPoolExecutor

from backend import __version__
from backend.services.mdns_service import get_lan_ip


def lan_address():
    address = get_lan_ip()
    ip = ipaddress.ip_address(address)
    if ip.is_loopback or not ip.is_private or ip.is_unspecified or ip.is_reserved:
        return None
    return address


async def copy_stream(reader, writer):
    while data := await reader.read(128 * 1024):
        writer.write(data)
        await writer.drain()


async def relay(reader, writer, port):
    """Forward HTTP, range requests and WebSockets with bounded buffering."""
    peers = [writer]
    transfers = []
    try:
        local_reader, local_writer = await asyncio.open_connection("127.0.0.1", port)
        peers.append(local_writer)
        transfers = [
            asyncio.create_task(copy_stream(reader, local_writer)),
            asyncio.create_task(copy_stream(local_reader, writer)),
        ]
        await asyncio.wait(transfers, return_when=asyncio.FIRST_COMPLETED)
    except OSError:
        pass
    except asyncio.CancelledError:
        for peer in peers:
            peer.transport.abort()
        raise
    finally:
        for task in transfers:
            task.cancel()
        for peer in peers:
            peer.close()
        await asyncio.gather(*transfers, return_exceptions=True)


class Sharing:
    """One listener on the selected network interface, never a wildcard bind."""

    def __init__(self, port):
        self.port = port
        self.address = None
        self.error = ""
        self.thread = None
        self.discovery = ThreadPoolExecutor(max_workers=1)
        self.publisher = None

    def status(self):
        return {
            "enabled": bool(self.address),
            "address": self.address,
            "port": self.port,
            "error": self.error,
        }

    def start(self):
        if self.address:
            return
        self.error = ""
        address = lan_address()
        if not address:
            self.error = "Connect to a private home network, then try again."
            return
        try:
            listener = socket.create_server((address, self.port))
        except OSError:
            self.error = "Cannot share on this address. Check your network and port."
            return
        self.address = address
        self.loop = asyncio.new_event_loop()
        self.stop_event = asyncio.Event()
        self.thread = threading.Thread(target=self.serve, args=(listener,), daemon=True)
        self.thread.start()
        self.discovery.submit(self.advertise, address)

    def serve(self, listener):
        loop = self.loop
        asyncio.set_event_loop(loop)

        async def listen():
            server = await asyncio.start_server(
                lambda r, w: relay(r, w, self.port), sock=listener
            )
            try:
                await self.stop_event.wait()
            finally:
                # Stop accepting before cancelling active streams. Waiting for
                # clients to finish first could block for the entire film.
                server.close()

        try:
            loop.run_until_complete(listen())
        finally:
            listener.close()
            pending = asyncio.all_tasks(loop)
            for task in pending:
                task.cancel()
            loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.close()

    def advertise(self, address):
        # Serialize registration and withdrawal, including rapid on/off clicks.
        if address != self.address:
            return
        try:
            from zeroconf import ServiceInfo, Zeroconf

            info = ServiceInfo(
                "_http._tcp.local.",
                "CineTrack Media Center._http._tcp.local.",
                addresses=[socket.inet_aton(address)],
                port=self.port,
                properties={"name": "CineTrack", "version": __version__, "path": "/"},
                server="cinema.local.",
            )
            self.publisher = Zeroconf(interfaces=[address])
            self.publisher.register_service(info)
        except Exception:
            logging.warning(
                "Discovery unavailable. Use the displayed address.", exc_info=True
            )
            self.withdraw()

    def withdraw(self):
        if self.publisher:
            self.publisher.close()
            self.publisher = None

    def stop(self):
        self.error = ""
        if not self.address:
            return
        self.address = None
        try:
            self.loop.call_soon_threadsafe(self.stop_event.set)
        except RuntimeError:
            pass  # Listener already failed and closed its event loop.
        self.thread.join()
        self.thread = None
        self.discovery.submit(self.withdraw)

    def close(self):
        self.stop()
        self.discovery.shutdown(wait=True)
