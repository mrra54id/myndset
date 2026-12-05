# Myndset

**Open the app:** https://mrra54id.github.io/myndset/

![Myndset on desktop](docs/screenshot-desktop.png)

![Technical view](docs/screenshot-technical.png)

Live reader for the NeuroSky MindWave Mobile 2 (MW003) EEG headset. A smiling
meditating character floats higher as your focus and calm rise and sinks as
they drop. A **Technical** view (switch at the top) shows the 8 brainwave bands
as a labelled starburst of light radiating from a central core: ray length is
band power, ray width is its share of the total, and particles stream outward
faster for higher frequencies. Under "Brainwave details" it also shows
signal quality, attention and meditation, blinks, the raw EEG wave (512
samples/s) and the 8 brainwave band powers, and can record everything to CSV.

## Which devices it runs on

The headset talks Bluetooth Classic serial (SPP) to PCs and Android, and a
proprietary Bluetooth Low Energy profile to iPhone/iPad.

| Device | Works? | How |
|---|---|---|
| Windows / Mac / Linux PC | Yes | Chrome or Edge (version 117+) |
| Android phone or tablet | Yes | Chrome 137+ |
| iPhone / iPad | No (demo mode only) | Safari has no Bluetooth serial access; needs a native iOS app |

## The web app (`web/`)

One app for PC and Android. It's a plain web page (no build step) that can be
installed to the home screen / desktop.

Browsers only allow Bluetooth/serial access on `https://` pages or on
`localhost`, so:

- **On a PC right now:** `cd web && python -m http.server 8000`, then open
  http://localhost:8000 in Chrome or Edge.
- **On Android (or any PC):** open https://mrra54id.github.io/myndset/ in
  Chrome, then use "Add to Home screen" (or "Install app") to install it.
  Every push to `main` redeploys it through `.github/workflows/pages.yml`.

### Connecting

1. Switch the headset on (the LED blinks blue).
2. Pair it once in the device's Bluetooth settings (PIN, if asked: `0000`).
3. Open the app, tap **Connect headset**, and pick the MindWave in the list
   (on Windows it may appear as a COM port such as "Standard Serial over
   Bluetooth link").
4. Put it on: the forehead sensor on bare skin above the left eyebrow and the
   clip on the left earlobe. "Contact: Good" means data is valid; attention and
   meditation start updating after ~10 seconds of good contact.

**Demo mode** runs a simulated headset so you can try the app without one.
**Start recording / Stop and save** downloads two CSVs: one row per second
(signal, attention, meditation, blink, band powers) and the raw samples.

### Files
- `thinkgear.js` – ThinkGear packet parser plus the simulator
- `app.js` – connection, display, recording
- `thinkgear.test.mjs` – parser tests (`node thinkgear.test.mjs`)

## Python command-line version (`myndset/`)

A desktop-only alternative with a terminal display, a matplotlib graph and CSV
logging. `pip install -r requirements.txt`, then:

```
python -m myndset --list-ports
python -m myndset --port COM5 --csv session.csv --raw-csv raw.csv
python -m myndset --port /dev/tty.MindWaveMobile-SerialPo --plot   # macOS
python -m myndset --simulate
```

On Linux, bind the paired headset first: `sudo rfcomm bind 0 <headset MAC>`,
then use `--port /dev/rfcomm0`. Tests: `python -m pytest tests`.

## Protocol notes

Packets: `0xAA 0xAA LEN PAYLOAD CHECKSUM` at 57600 baud, checksum = inverted
low byte of the payload sum. Codes used: `0x02` poor signal (0 good, 200 no
contact), `0x04` attention, `0x05` meditation, `0x16` blink strength, `0x80`
raw wave (signed 16-bit), `0x83` band powers (8 × 3-byte unsigned). The
headset is send-only; it accepts no commands that matter.
