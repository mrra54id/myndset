import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from myndset.simulator import SimulatedHeadset
from myndset.thinkgear import Parser, build_packet, checksum


def test_checksum_from_neurosky_example():
    # Example packet from the ThinkGear protocol docs.
    payload = bytes([0x02, 0x20, 0x01, 0x7E, 0x04, 0x12, 0x05, 0x60])
    assert checksum(payload) == 0xE3


def test_parse_example_packet():
    pkt_bytes = bytes([0xAA, 0xAA, 0x08, 0x02, 0x20, 0x01, 0x7E, 0x04, 0x12, 0x05, 0x60, 0xE3])
    pkts = list(Parser().feed(pkt_bytes))
    assert len(pkts) == 1
    p = pkts[0]
    assert (p.poor_signal, p.attention, p.meditation) == (0x20, 0x12, 0x60)


def test_raw_wave_signed():
    p = list(Parser().feed(build_packet(bytes([0x80, 2, 0xFF, 0x38]))))[0]
    assert p.raw == -200


def test_bands():
    vals = list(range(1, 9))
    payload = bytes([0x83, 24]) + b"".join(v.to_bytes(3, "big") for v in vals)
    p = list(Parser().feed(build_packet(payload)))[0]
    assert list(p.bands.values()) == vals


def test_bad_checksum_and_garbage_and_split_feeds():
    good = build_packet(bytes([0x04, 77]))
    bad = bytearray(build_packet(bytes([0x04, 10])))
    bad[-1] ^= 0xFF
    stream = b"\x00\x13\xaa" + bytes(bad) + good + good
    parser = Parser()
    out = []
    for i in range(len(stream)):
        out += parser.feed(stream[i:i + 1])
    assert [p.attention for p in out] == [77, 77]
    assert parser.bad_checksums == 1


def test_simulator_stream():
    sim = SimulatedHeadset(realtime=False, seed=1)
    parser = Parser()
    pkts = list(parser.feed(sim.read(8 * 512 * 3)))
    assert parser.bad_checksums == 0
    assert sum(p.raw is not None for p in pkts) > 500
    assert any(p.attention is not None for p in pkts)
    assert any(p.bands is not None for p in pkts)
