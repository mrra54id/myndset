"""Parser for the NeuroSky ThinkGear serial packet protocol.

The MindWave Mobile (MW003) streams packets over a Bluetooth serial port
(SPP) at 57600 baud. Each packet looks like:

    0xAA 0xAA  PLENGTH  PAYLOAD[PLENGTH]  CHECKSUM

CHECKSUM is the low byte of the payload sum, inverted. The payload is a
sequence of data rows: optional 0x55 EXCODE bytes, a CODE byte, then for
CODE >= 0x80 a VLENGTH byte followed by VLENGTH value bytes, otherwise a
single value byte.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterator

SYNC = 0xAA
EXCODE = 0x55
MAX_PLENGTH = 169

# Single-byte codes
CODE_POOR_SIGNAL = 0x02   # 0 = good contact, 200 = no contact
CODE_HEART_RATE = 0x03
CODE_ATTENTION = 0x04     # eSense 0-100
CODE_MEDITATION = 0x05    # eSense 0-100
CODE_8BIT_RAW = 0x06
CODE_RAW_MARKER = 0x07
CODE_BLINK = 0x16         # blink strength 1-255

# Multi-byte codes
CODE_RAW_WAVE = 0x80      # 2 bytes, signed big-endian
CODE_EEG_POWER = 0x81     # legacy: 8 x 4-byte floats
CODE_ASIC_EEG_POWER = 0x83  # 8 x 3-byte unsigned big-endian
CODE_RRINTERVAL = 0x86

BANDS = (
    "delta", "theta", "low_alpha", "high_alpha",
    "low_beta", "high_beta", "low_gamma", "mid_gamma",
)


@dataclass
class Packet:
    """Decoded values from one packet. Fields are None when absent."""

    poor_signal: int | None = None
    attention: int | None = None
    meditation: int | None = None
    blink: int | None = None
    raw: int | None = None
    bands: dict[str, int] | None = None
    unknown: list[tuple[int, int, bytes]] = field(default_factory=list)


def checksum(payload: bytes) -> int:
    return (~sum(payload)) & 0xFF


def parse_payload(payload: bytes) -> Packet:
    pkt = Packet()
    i, n = 0, len(payload)
    while i < n:
        excode = 0
        while i < n and payload[i] == EXCODE:
            excode += 1
            i += 1
        if i >= n:
            break
        code = payload[i]
        i += 1
        if code >= 0x80:
            if i >= n:
                break
            vlen = payload[i]
            i += 1
            value = payload[i:i + vlen]
            i += vlen
            if len(value) < vlen:
                break
        else:
            if i >= n:
                break
            value = payload[i:i + 1]
            i += 1

        if excode:
            pkt.unknown.append((excode, code, bytes(value)))
        elif code == CODE_POOR_SIGNAL:
            pkt.poor_signal = value[0]
        elif code == CODE_ATTENTION:
            pkt.attention = value[0]
        elif code == CODE_MEDITATION:
            pkt.meditation = value[0]
        elif code == CODE_BLINK:
            pkt.blink = value[0]
        elif code == CODE_RAW_WAVE and len(value) == 2:
            pkt.raw = int.from_bytes(value, "big", signed=True)
        elif code == CODE_ASIC_EEG_POWER and len(value) == 24:
            pkt.bands = {
                name: int.from_bytes(value[k * 3:k * 3 + 3], "big")
                for k, name in enumerate(BANDS)
            }
        else:
            pkt.unknown.append((excode, code, bytes(value)))
    return pkt


class Parser:
    """Incremental byte-stream parser. Feed it bytes, get Packets back."""

    def __init__(self) -> None:
        self._buf = bytearray()
        self.good_packets = 0
        self.bad_checksums = 0

    def feed(self, data: bytes) -> Iterator[Packet]:
        buf = self._buf
        buf.extend(data)
        while True:
            # Find the double sync.
            start = buf.find(b"\xaa\xaa")
            if start < 0:
                # Keep a trailing 0xAA in case the next sync byte is coming.
                del buf[:-1 if buf[-1:] == b"\xaa" else len(buf)]
                return
            if start:
                del buf[:start]
            # Extra 0xAA bytes may precede PLENGTH.
            j = 2
            while j < len(buf) and buf[j] == SYNC:
                j += 1
            if j >= len(buf):
                return
            plen = buf[j]
            if plen > MAX_PLENGTH:
                del buf[:j]
                continue
            end = j + 1 + plen + 1
            if len(buf) < end:
                return
            payload = bytes(buf[j + 1:j + 1 + plen])
            chk = buf[end - 1]
            del buf[:end]
            if checksum(payload) != chk:
                self.bad_checksums += 1
                continue
            self.good_packets += 1
            yield parse_payload(payload)


def build_packet(payload: bytes) -> bytes:
    """Wrap a payload in sync bytes, length and checksum."""
    return bytes([SYNC, SYNC, len(payload)]) + payload + bytes([checksum(payload)])
