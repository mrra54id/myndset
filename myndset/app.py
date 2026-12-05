"""Myndset: read live data from a NeuroSky MindWave Mobile headset.

Examples:
    python -m myndset --list-ports
    python -m myndset --port COM5                 # Windows
    python -m myndset --port /dev/tty.MindWaveMobile-SerialPo   # macOS
    python -m myndset --port /dev/rfcomm0         # Linux
    python -m myndset --simulate                  # no headset needed
    python -m myndset --port COM5 --csv session.csv --raw-csv raw.csv
    python -m myndset --port COM5 --plot          # live graph window
"""

from __future__ import annotations

import argparse
import csv
import sys
import threading
import time
from collections import deque
from datetime import datetime

from .simulator import SimulatedHeadset
from .thinkgear import BANDS, Parser

BAUD = 57600


def open_source(args):
    if args.simulate:
        return SimulatedHeadset(realtime=True)
    try:
        import serial  # pyserial
    except ImportError:
        sys.exit("pyserial is missing. Run: pip install pyserial")
    try:
        return serial.Serial(args.port, args.baud, timeout=1)
    except serial.SerialException as e:
        sys.exit(f"Could not open {args.port}: {e}\n"
                 "Check the headset is on, paired, and the port name is right "
                 "(try --list-ports).")


def list_ports() -> None:
    try:
        from serial.tools import list_ports as lp
    except ImportError:
        sys.exit("pyserial is missing. Run: pip install pyserial")
    ports = list(lp.comports())
    if not ports:
        print("No serial ports found. Pair the headset over Bluetooth first.")
    for p in ports:
        hint = "  <-- likely the MindWave" if "mindwave" in (p.description + p.device).lower() else ""
        print(f"{p.device:30} {p.description}{hint}")


class State:
    """Latest values, shared between the reader thread and the display."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.poor_signal = None
        self.attention = None
        self.meditation = None
        self.bands = None
        self.last_blink = None
        self.blinks = 0
        self.raw = deque(maxlen=512 * 4)
        self.raw_count = 0
        self.running = True
        self.error = None


def signal_label(ps) -> str:
    if ps is None:
        return "waiting..."
    if ps == 0:
        return "good (0)"
    if ps >= 200:
        return f"no contact ({ps}) - adjust the forehead sensor and ear clip"
    return f"noisy ({ps})"


def reader(src, state: State, parser: Parser, csv_writer, raw_writer) -> None:
    try:
        while state.running:
            data = src.read(256)
            if not data:
                continue
            for pkt in parser.feed(data):
                now = time.time()
                with state.lock:
                    if pkt.raw is not None:
                        state.raw.append(pkt.raw)
                        state.raw_count += 1
                        if raw_writer:
                            raw_writer.writerow([f"{now:.4f}", pkt.raw])
                    if pkt.poor_signal is not None:
                        state.poor_signal = pkt.poor_signal
                    if pkt.attention is not None:
                        state.attention = pkt.attention
                    if pkt.meditation is not None:
                        state.meditation = pkt.meditation
                    if pkt.blink is not None:
                        state.last_blink = pkt.blink
                        state.blinks += 1
                    if pkt.bands is not None:
                        state.bands = pkt.bands
                if csv_writer and (pkt.bands is not None or pkt.attention is not None):
                    csv_writer.writerow(
                        [datetime.fromtimestamp(now).isoformat(timespec="milliseconds"),
                         pkt.poor_signal, pkt.attention, pkt.meditation, pkt.blink]
                        + [pkt.bands[b] if pkt.bands else "" for b in BANDS])
                elif csv_writer and pkt.blink is not None:
                    csv_writer.writerow(
                        [datetime.fromtimestamp(now).isoformat(timespec="milliseconds"),
                         "", "", "", pkt.blink] + [""] * len(BANDS))
    except Exception as e:  # serial disconnects etc.
        state.error = e
        state.running = False


def bar(v, width=30) -> str:
    if v is None:
        return "-" * width + "   -"
    n = round(v / 100 * width)
    return "#" * n + "." * (width - n) + f" {v:3d}"


def run_terminal(state: State, parser: Parser) -> None:
    last_count, last_t = 0, time.monotonic()
    rate = 0.0
    while state.running:
        time.sleep(0.25)
        now = time.monotonic()
        with state.lock:
            if now - last_t >= 1:
                rate = (state.raw_count - last_count) / (now - last_t)
                last_count, last_t = state.raw_count, now
            raw = state.raw[-1] if state.raw else None
            lines = [
                "Myndset - MindWave Mobile reader   (Ctrl+C to quit)",
                "",
                f"Signal     : {signal_label(state.poor_signal)}",
                f"Attention  : {bar(state.attention)}",
                f"Meditation : {bar(state.meditation)}",
                f"Blinks     : {state.blinks}  (last strength {state.last_blink or '-'})",
                f"Raw EEG    : {raw if raw is not None else '-':>6}   {rate:5.0f} samples/s",
                f"Packets    : {parser.good_packets} ok, {parser.bad_checksums} bad checksum",
                "",
                "Band power (relative units):",
            ]
            if state.bands:
                top = max(state.bands.values()) or 1
                for b in BANDS:
                    v = state.bands[b]
                    n = round(v / top * 30)
                    lines.append(f"  {b:10} {'#' * n:30} {v}")
            else:
                lines.append("  waiting...")
        sys.stdout.write("\x1b[H\x1b[2J" + "\n".join(lines) + "\n")
        sys.stdout.flush()


def run_plot(state: State) -> None:
    try:
        import matplotlib.pyplot as plt
        from matplotlib.animation import FuncAnimation
    except ImportError:
        sys.exit("matplotlib is missing. Run: pip install matplotlib")

    hist = 120
    att, med = deque(maxlen=hist), deque(maxlen=hist)
    fig, (ax_raw, ax_es, ax_bands) = plt.subplots(3, 1, figsize=(10, 8))
    fig.canvas.manager.set_window_title("Myndset")
    (raw_line,) = ax_raw.plot([], [], lw=0.8)
    ax_raw.set_title("Raw EEG (last 2 s)")
    ax_raw.set_xlim(0, 1024)
    (att_line,) = ax_es.plot([], [], label="Attention")
    (med_line,) = ax_es.plot([], [], label="Meditation")
    ax_es.set_ylim(0, 100)
    ax_es.set_xlim(0, hist)
    ax_es.set_title("eSense (last 2 min)")
    ax_es.legend(loc="upper left")
    bars = ax_bands.bar(BANDS, [0] * len(BANDS))
    ax_bands.set_yscale("log")
    ax_bands.set_ylim(1, 2 ** 24)
    ax_bands.set_title("Band power")
    fig.tight_layout()
    last = {"att": None}

    def update(_):
        with state.lock:
            raw = list(state.raw)[-1024:]
            a, m, bands, ps = state.attention, state.meditation, state.bands, state.poor_signal
        raw_line.set_data(range(len(raw)), raw)
        if raw:
            lo, hi = min(raw), max(raw)
            ax_raw.set_ylim(lo - 20, hi + 20)
        if a is not None and (a, m) != last["att"]:
            att.append(a)
            med.append(m)
            last["att"] = (a, m)
        att_line.set_data(range(len(att)), list(att))
        med_line.set_data(range(len(med)), list(med))
        if bands:
            for rect, b in zip(bars, BANDS):
                rect.set_height(max(1, bands[b]))
        fig.suptitle(f"Signal: {signal_label(ps)}")
        if not state.running:
            plt.close(fig)
        return raw_line, att_line, med_line, *bars

    _anim = FuncAnimation(fig, update, interval=100, cache_frame_data=False)
    plt.show()


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(prog="myndset", description="Read a NeuroSky MindWave Mobile headset.")
    ap.add_argument("--port", help="serial port of the paired headset (e.g. COM5, /dev/rfcomm0)")
    ap.add_argument("--baud", type=int, default=BAUD)
    ap.add_argument("--simulate", action="store_true", help="use a fake headset")
    ap.add_argument("--list-ports", action="store_true", help="list serial ports and exit")
    ap.add_argument("--csv", help="log signal, attention, meditation, blinks and bands to this CSV")
    ap.add_argument("--raw-csv", help="log raw EEG samples (512/s) to this CSV")
    ap.add_argument("--plot", action="store_true", help="show a live graph window")
    ap.add_argument("--duration", type=float, help="stop after this many seconds")
    args = ap.parse_args(argv)

    if args.list_ports:
        list_ports()
        return
    if not args.port and not args.simulate:
        ap.error("give --port (see --list-ports) or --simulate")

    src = open_source(args)
    state, parser = State(), Parser()
    files, csv_writer, raw_writer = [], None, None
    if args.csv:
        f = open(args.csv, "w", newline="")
        files.append(f)
        csv_writer = csv.writer(f)
        csv_writer.writerow(["time", "poor_signal", "attention", "meditation", "blink", *BANDS])
    if args.raw_csv:
        f = open(args.raw_csv, "w", newline="")
        files.append(f)
        raw_writer = csv.writer(f)
        raw_writer.writerow(["unix_time", "raw"])

    t = threading.Thread(target=reader, args=(src, state, parser, csv_writer, raw_writer), daemon=True)
    t.start()
    if args.duration:
        threading.Timer(args.duration, lambda: setattr(state, "running", False)).start()
    try:
        if args.plot:
            run_plot(state)
        else:
            run_terminal(state, parser)
    except KeyboardInterrupt:
        pass
    finally:
        state.running = False
        t.join(timeout=2)
        src.close()
        for f in files:
            f.close()
    if state.error:
        sys.exit(f"Connection lost: {state.error}")
