"""Desktop-only library and player reports. Only the native process can send controls."""

import asyncio
import json
import math
import os
import re
import secrets
import socket
import time
from contextlib import asynccontextmanager

from fastapi import WebSocket, WebSocketDisconnect
from sqlalchemy.dialects.sqlite import insert

from backend.config import DEFAULT_SETTINGS
from backend.database import SessionLocal, init_db
from backend.main import app
from backend.models import Settings


def report(data):
    if not isinstance(data, dict) or data.get("kind") not in ("movie", "episode"):
        raise ValueError
    if data.get("state") not in ("playing", "paused", "buffering", "ended", "error"):
        raise ValueError
    if not re.fullmatch(r"[a-zA-Z0-9-]{8,64}", str(data.get("device", ""))):
        raise ValueError

    def number(key, limit):
        n = data.get(key, 0)
        if type(n) not in (int, float) or not 0 <= n <= limit or not math.isfinite(n):
            raise ValueError
        return n

    return dict(
        kind=data["kind"],
        id=int(number("id", 2147483647)),
        state=data["state"],
        position=number("position", 604800),
        duration=number("duration", 604800),
        device=str(data["device"]),
        name=str(data.get("name", ""))[:60].strip() or "Player",
        width=int(number("width", 16384)),
        height=int(number("height", 16384)),
        hdr=data.get("hdr") is True,
        client="tv" if data.get("client") == "tv" else "browser",
    )


players = {}


@asynccontextmanager
async def local_lifespan(application):
    init_db()
    with SessionLocal.begin() as db:
        db.execute(
            insert(Settings).on_conflict_do_nothing(index_elements=["key"]),
            [{"key": key, "value": value} for key, value in DEFAULT_SETTINGS.items()],
        )
    # The other end of this private socket belongs to the Qt window.
    with socket.socket(fileno=int(os.environ.pop("CINETRACK_CONTROL_FD"))) as channel:
        channel.setblocking(False)
        application.state.channel = channel
        loop = asyncio.get_running_loop()

        def dispatch():
            packet = json.loads(channel.recv(1024))
            queue = players.get(packet.pop("session"))
            if queue is not None and not queue.full():
                queue.put_nowait(packet)

        loop.add_reader(channel, dispatch)
        try:
            yield
        finally:
            loop.remove_reader(channel)


app.router.lifespan_context = local_lifespan


@app.websocket("/api/desktop/player")
async def player(ws: WebSocket):
    if len(players) >= 48:
        await ws.close()
        return
    await ws.accept()
    key = secrets.token_hex(12)
    queue = players[key] = asyncio.Queue(maxsize=16)

    def publish(payload):
        try:
            ws.app.state.channel.send(json.dumps({"session": key, **payload}).encode())
        except OSError:
            pass

    async def receive():
        last = 0
        while True:
            text = await asyncio.wait_for(ws.receive_text(), timeout=15)
            if len(text) > 2048:
                raise ValueError
            now = time.monotonic()
            if now - last < 0.1:
                continue
            last = now
            publish(report(json.loads(text)))

    async def send():
        while True:
            await ws.send_json(await queue.get())

    tasks = [asyncio.create_task(receive()), asyncio.create_task(send())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        players.pop(key, None)
        publish({"closed": True})
        try:
            await ws.close()
        except (RuntimeError, WebSocketDisconnect, OSError):
            pass
