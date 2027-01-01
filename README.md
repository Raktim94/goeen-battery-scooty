# Scooter BMS Monitor

A read-only Bluetooth dashboard for electric-scooter battery management systems (BMS). It shows only what your battery actually reports, keeps history on your device, works offline, and sends nothing to any server.

- **Mac / any Chrome or Edge:** a local web app you start from Terminal (no Docker).
- **Android:** the same app as a Play Store bundle (`.aab`), with native Bluetooth.

> **Status:** The interface, demo mode, discovery tools and a JBD/Xiaoxiang protocol adapter are built and unit-tested against fixtures. **Nothing has been tested against a real scooter yet.** The JBD adapter is labelled *unverified*; your Goeen battery may use a different protocol.

## Your scooter (Goeen)

The scooter advertises as `Goeen-BLE_xxxxxx`. A read-only probe found (details in `docs/GOEEN-DISCOVERY.md`):

- Vendor services `fff0` (`fff1` notify, `fff2` write) and `ae00` (`ae01` write, `ae02` notify); it is **not** the open JBD protocol.
- It sends **no data by itself** and drops the connection a few seconds after connecting unless it gets a valid request.
- No public protocol documentation was found.

So **live values from the scooter cannot be shown yet**. The app does not guess commands. To get it decoded, capture the official Goeen app's Bluetooth traffic on your own Android phone (steps in `docs/GOEEN-DISCOVERY.md`) and share the log; a read-only adapter can then be written and tested.

## See it live now (Mac helper)

`scooter-bms` also starts a small read-only Bluetooth helper on this Mac. In the app open **Connect → Mac helper → Scan nearby**, pick the Goeen device, then **Watch live**. It shows the real link (status, how often the module hangs up, what it says about itself, every byte it sends). It works even when Chrome says Bluetooth is disabled. Its only write is two fixed read requests of the open JBD protocol (allowlisted by exact bytes; everything else is refused), and it only answers pages from `localhost`.

## Mac: install and run

Needs Node.js 24+ and Google Chrome or Microsoft Edge (Safari has no Web Bluetooth).

```bash
cd ~/code/scooter-bms
bash scripts/install-mac.sh     # installs, builds, adds the `scooter-bms` command
scooter-bms                     # starts http://localhost:4173 and opens Chrome
```

Or without the installer: `npm install && npm start`.

It listens on `127.0.0.1` only. `localhost` counts as a secure page, which Web Bluetooth requires. After the first load the page also works offline (service worker).

## Connecting

1. Switch the scooter on, Bluetooth on, stand within a few metres.
2. **Close the scooter's own app** (many batteries accept one connection at a time). Don't pair it in macOS settings first.
3. **Connect → Choose device…** (Mac) or **Scan nearby** (Android) → select → **Inspect services** → **Try reading data** with the adapter that fits.
4. Allow Bluetooth for Chrome if macOS asks (System Settings → Privacy & Security → Bluetooth). On Android allow **Nearby devices**. The app never asks for location.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Safari and Firefox cannot talk to Bluetooth" | Open `http://localhost:4173` in Chrome or Edge. |
| "Web Bluetooth API globally disabled" | Chrome setting or policy. Open `chrome://settings/content/bluetoothDevices`, pick **Sites can ask to connect to Bluetooth devices**, reload. If greyed out, check `chrome://policy` for `DefaultWebBluetoothGuardSetting`. Microsoft Edge (`edge://settings/content/bluetoothDevices`) is an alternative. |
| Device missing from Chrome's list | Close the scooter's app, toggle scooter power, make sure macOS isn't holding the connection (disconnect it in Bluetooth settings). |
| Connected but "no readings yet" | The battery uses a different protocol. Download the diagnostic report. |
| "does not offer the service the adapter expects" | Same: wrong adapter. |
| Chrome lists no services | Web Bluetooth can only read services it knows about. Use the Android app for a full listing. |
| Link quality "Weak" | Move closer; check the bad-frame count on the Battery screen. |

## Android bundle for Google Play

```bash
bash scripts/build-aab.sh       # -> release/scooter-bms-monitor.aab
```

Needs JDK 21 (`brew install openjdk@21`) and the Android SDK. The script creates an upload key at `~/.scooter-bms-upload.jks` (password in `~/.scooter-bms-keystore-pass`). **Back both up**: Play needs the same key for every update. Keep them out of git (already ignored).

Before submitting: Play Console needs a privacy policy URL (text is in `PRIVACY.md`, host it on a page), the Data safety form (no data collected or shared), content rating, screenshots and a short description. Test the bundle on a real phone first (install the APK from `bundletool` or Android Studio).

## Architecture

```
src/domain      value model: every reading has value, provenance (bms/derived/estimated), timestamp
src/protocol    adapters (jbd.ts) + registry; decoders are pure and tested
src/transport   Web Bluetooth and Capacitor BLE behind one interface
src/session     connect, poll (read requests only), reconnect with backoff, link quality
src/storage     IndexedDB history, retention, CSV
src/diagnostics masked report builder
src/demo        simulator (demo mode only, never stored)
src/ui          dashboard, connect, history, settings
```

Add a protocol by writing an adapter in `src/protocol/` and registering it. It stays `unverified` until decoded on real hardware.

## Safety

Monitoring only: the only bytes ever written are an adapter's fixed read requests (tests assert the JBD adapter sends read frames only). No settings, calibration, protection limits or MOSFET control, and no attempt to bypass authentication. Informational; it does not replace the scooter maker's safety guidance.

## Tests

`npm test` covers protocol decoding, partial/invalid frames, checksum errors, noise, derived values, CSV and report masking.
