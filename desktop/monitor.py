"""Linux status from procfs. No tracking or changes to streaming requests."""

import os
import time
from pathlib import Path


class Monitor:
    def __init__(self):
        self.previous = None
        self.metrics = {}

    def sample(self, pid, port):
        try:
            cpu = list(
                map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9])
            )
            transmitted = sum(
                int(line.split(":")[1].split()[8])
                for line in Path("/proc/net/dev").read_text().splitlines()[2:]
                if line.split(":")[0].strip() != "lo"
            )
            now = time.monotonic()
            total, idle = sum(cpu), cpu[3] + cpu[4]
            resident = int(Path(f"/proc/{pid}/statm").read_text().split()[1])
            self.metrics["memory"] = round(
                resident * os.sysconf("SC_PAGE_SIZE") / 1048576
            )
            clients = set()
            for line in Path("/proc/net/tcp").read_text().splitlines()[1:]:
                _, local, peer, state, *_ = line.split()
                if (
                    state == "01"
                    and int(local.split(":")[1], 16) == port
                    and not peer.startswith("0100007F:")
                ):
                    clients.add(peer.split(":")[0])
            self.metrics["clients"] = len(clients)
            if self.previous:
                last, previous_total, previous_idle, sent = self.previous
                self.metrics["cpu"] = min(
                    100,
                    max(
                        0,
                        round(
                            100
                            * (
                                1
                                - (idle - previous_idle)
                                / max(1, total - previous_total)
                            )
                        ),
                    ),
                )
                self.metrics["upload"] = round(
                    max(0, transmitted - sent) * 8 / 1e6 / max(0.1, now - last), 2
                )
            self.previous = (now, total, idle, transmitted)
        except (OSError, ValueError, IndexError):
            self.metrics.clear()
