"""Fake MindWave Mobile byte stream, for trying the app without a headset.

Matches the real device's cadence: 512 raw-wave packets per second, plus
one packet per second with signal quality, band powers, attention and
meditation.
"""

from __future__ import annotations

import math
import random
import time

from .thinkgear import (
    CODE_ASIC_EEG_POWER, CODE_ATTENTION, CODE_BLINK, CODE_MEDITATION,
    CODE_POOR_SIGNAL, CODE_RAW_WAVE, build_packet,
)


class SimulatedHeadset:
    """Has a read(n) method like a pyserial port."""

    def __init__(self, realtime: bool = True, seed: int | None = None) -> None:
        self.realtime = realtime
        self.rng = random.Random(seed)
        self.t = 0  # sample index
        self.buf = bytearray()
        self.start = time.monotonic()
        self.attention = 50
        self.meditation = 50

    def _raw_packet(self) -> bytes:
        s = self.t / 512
        v = (300 * math.sin(2 * math.pi * 10 * s)      # alpha
             + 150 * math.sin(2 * math.pi * 3 * s)     # delta/theta
             + self.rng.gauss(0, 60))
        v = max(-2048, min(2047, int(v)))
        return build_packet(bytes([CODE_RAW_WAVE, 2]) + v.to_bytes(2, "big", signed=True))

    def _summary_packet(self) -> bytes:
        r = self.rng
        self.attention = max(1, min(100, self.attention + r.randint(-8, 8)))
        self.meditation = max(1, min(100, self.meditation + r.randint(-8, 8)))
        bands = b"".join(
            min(0xFFFFFF, int(r.lognormvariate(math.log(base), 0.5))).to_bytes(3, "big")
            for base in (400000, 80000, 30000, 20000, 15000, 12000, 6000, 3000)
        )
        payload = (bytes([CODE_POOR_SIGNAL, 0])
                   + bytes([CODE_ASIC_EEG_POWER, 24]) + bands
                   + bytes([CODE_ATTENTION, self.attention,
                            CODE_MEDITATION, self.meditation]))
        return build_packet(payload)

    def _generate(self) -> None:
        self.buf += self._raw_packet()
        self.t += 1
        if self.t % 512 == 0:
            self.buf += self._summary_packet()
        if self.rng.random() < 1 / 2000:
            self.buf += build_packet(bytes([CODE_BLINK, self.rng.randint(40, 200)]))

    def read(self, n: int = 1) -> bytes:
        if self.realtime:
            # Don't run ahead of wall-clock time.
            due = int((time.monotonic() - self.start) * 512)
            while self.t < due and len(self.buf) < n:
                self._generate()
            if not self.buf:
                time.sleep(1 / 512)
                return b""
        else:
            while len(self.buf) < n:
                self._generate()
        out = bytes(self.buf[:n])
        del self.buf[:n]
        return out

    def close(self) -> None:
        pass
