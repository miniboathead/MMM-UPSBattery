# MMM-UPSBattery

A [MagicMirror²](https://magicmirror.builders/) module that shows a **Waveshare UPS HAT (E)**'s
mains/battery state, pack and cell voltages, and charge level. While the Pi is on battery it also
shows a live **"ON BATTERY FOR H:MM:SS"** timer.

| On battery | On mains |
|---|---|
| ![MMM-UPSBattery on battery](examples/screenshot-on-battery.png) | ![MMM-UPSBattery on mains](examples/screenshot-on-mains.png) |

**Status:** maintained, in daily use on a Raspberry Pi 5 running MagicMirror² 2.36.
**External APIs:** none. Everything is read locally from the HAT over I²C. No keys, no internet.

## What it shows

The card has four rows, right-aligned:

1. **Status pill.** It reads `ON MAINS`, `CHARGING` / `TOPPING OFF`, or a pulsing red
   `ON BATTERY`, next to the HAT's own estimate of time to full or time left.
   - **1b. On-battery timer** (battery only): `⏱ ON BATTERY FOR 12:34`, ticking every
     second.
2. **Metrics.** Pack V · signed A (+ charging, − discharging) · W, plus `IN` USB-C
   volts/watts while on mains.
3. **Cells.** Four cell chips, each with a mini level bar and voltage, plus the
   max−min spread (Δ mV). The chips turn amber or red as cells get low or drift apart.
4. **Battery bar and percent.** While charging, the bar shows a sweep animation.

On battery the whole card turns red. At ≤ 20 % it gets a stronger red tint.

## Requirements

- A Raspberry Pi with a **Waveshare UPS HAT (E)**: 4× 21700 cells in series, 5 V / 6 A out,
  USB-C PD in. Its MCU answers at **I²C address 0x2D on bus 1**. See the
  [UPS HAT (E) wiki](https://www.waveshare.com/wiki/UPS_HAT_(E)) and its
  [register map](https://www.waveshare.com/wiki/UPS_HAT_(E)_Register).
- I²C enabled, and Python 3 with `smbus` (`python3-smbus`) or `smbus2`.
- The user that runs MagicMirror² must be allowed to open `/dev/i2c-1` (the `i2c` group).
- No npm packages are needed.

## Install

**1. Turn on I²C and give MagicMirror²'s user access** (once per Pi):

```bash
sudo raspi-config nonint do_i2c 0
sudo apt-get install -y python3-smbus i2c-tools
sudo usermod -aG i2c "$USER"     # log out and back in (or reboot) for this to apply
i2cdetect -y 1                   # the table should show 2d
```

**2. Add the module to `~/MagicMirror/modules/`.** The folder **must be named
`MMM-UPSBattery`**, or MagicMirror² won't load it. Pick one:

- **Drag and drop:** download **`MMM-UPSBattery.zip`** from the
  [latest release](https://github.com/miniboathead/MMM-UPSBattery/releases/latest) and unzip it into
  `~/MagicMirror/modules/`. It already contains a correctly named `MMM-UPSBattery/` folder.
  (GitHub's green **Code → Download ZIP** and the release's "Source code" zips unpack as
  `MMM-UPSBattery-main` / `MMM-UPSBattery-x.y.z`. If you use one of those, rename the folder to
  `MMM-UPSBattery`.)
- **git:**

  ```bash
  cd ~/MagicMirror/modules
  git clone https://github.com/miniboathead/MMM-UPSBattery.git
  ```

**3. Check that the reader works** (it should print one line of JSON):

```bash
python3 ~/MagicMirror/modules/MMM-UPSBattery/battery_reader.py
```

**4. Add it to `config/config.js`** (see [Configuration](#configuration)) and restart MagicMirror².

## Update

```bash
cd ~/MagicMirror/modules/MMM-UPSBattery
git pull
```

If you installed from the release zip, delete the `MMM-UPSBattery` folder and unzip the newer
release in its place. Restart MagicMirror² after updating, because `node_helper.js` is only loaded
at startup.

## Configuration

Minimal entry in `config/config.js`:

```js
{
  module: "MMM-UPSBattery",
  position: "bottom_right",
},
```

All options:

```js
{
  module: "MMM-UPSBattery",
  position: "bottom_right",
  config: {
    updateInterval: 10000,      // ms between HAT reads
    batteryCapacityMah: 5000,   // fallback only, for time estimates (the HAT reports its own)
    cellEmptyMv: 3000,          // cell level-bar scale
    cellFullMv: 4200,
    cellWarnMv: 3350,           // cell turns amber below this
    cellCritMv: 3150,           // cell turns red below this
    spreadWarnMv: 150,          // cell spread turns amber at this
    spreadCritMv: 250,          // cell spread turns red at this
  },
},
```

| Option | Default | Meaning |
|---|---|---|
| `updateInterval` | `10000` | ms between HAT reads |
| `batteryCapacityMah` | `5000` | fallback for the time estimates. The HAT (E) reports its own times, and those are used first |
| `cellEmptyMv` / `cellFullMv` | `3000` / `4200` | scale of the cell level bars |
| `cellWarnMv` / `cellCritMv` | `3350` / `3150` | amber / red cell thresholds |
| `spreadWarnMv` / `spreadCritMv` | `150` / `250` | amber / red cell-spread thresholds |

### Optional: pin it to a screen corner

Any normal position works out of the box. To float the card in the bottom-right corner
regardless of other modules, add the rules in [`examples/custom.css`](examples/custom.css) to your
`config/custom.css`. That file also shows how to nudge a neighbouring module out of the way only
while the card is in battery mode, using `body:has(.MMM-UPSBattery .ups-on-battery)`.

## On-battery timer

`node_helper.js` keeps track of when the outage started, so the clock survives a browser
reload (F5, kiosk crash-reload) and a MagicMirror² restart:

- On the first reading with `on_mains: false`, it writes the time (epoch ms) to
  `~/.ups-on-battery-since`.
- On the first reading with `on_mains: true`, it deletes that file.
- A failed reading leaves the file alone.
- A start time older than 24 h is treated as stale, and the timer restarts from now.

`~` is the home folder of the user running MagicMirror², kept outside the module folder so updates
don't touch it. Override the path with the `UPS_STATE_FILE` environment variable.

The front end ticks once a second by rewriting only the timer text. It doesn't call
`updateDom`, so the card's pulse and charge animations don't restart.

## Testing without pulling the plug

If `~/.ups-fake.json` exists (override with `UPS_FAKE_FILE`), its JSON is merged over each real
reading before the widget sees it:

```bash
echo '{"on_mains": false, "charging": false, "current": 1050, "minutes_to_empty": 640}' \
  > ~/.ups-fake.json
# ...watch the card go red and the timer count...
rm ~/.ups-fake.json        # mains "returns", timer clears
```

Only this widget is fooled. Anything else that reads the HAT directly (a low-battery shutdown
script, for example) still sees the real values. Remember to delete the file.

## Data format

`battery_reader.py` prints one JSON object per run:

```json
{"percent": 99, "voltage": 16.658, "current": 395, "power": 6.58, "charging": true,
 "on_mains": true, "minutes_to_full": 17, "minutes_to_empty": null,
 "cells_mv": [4129, 4203, 4126, 4200], "state": "constant-voltage",
 "vbus_v": 20.21, "vbus_a": 0.58, "vbus_w": 11.7}
```

`node_helper.js` adds `on_battery_since` (epoch ms or `null`). On a read error the script
prints `{"error": "..."}` to stderr and exits 1, and the card shows the error.

## Troubleshooting

- **Card says `UPS: … Permission denied` / `No such file or directory: '/dev/i2c-1'`.** I²C is
  off, or MagicMirror²'s user isn't in the `i2c` group. Redo Install step 1, then reboot.
- **`ModuleNotFoundError: No module named 'smbus'`.** Run `sudo apt-get install python3-smbus`
  (or `python3-smbus2`).
- **The module doesn't appear at all.** Check that the folder is named exactly `MMM-UPSBattery`.

## License

MIT, see [LICENSE](LICENSE).
