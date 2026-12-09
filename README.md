# MMM-UPSBattery

A [MagicMirror²](https://magicmirror.builders/) module that shows the state of a
**Waveshare UPS HAT (E)** on a Raspberry Pi: mains vs. battery, pack voltage/current/power,
all four cells, and charge level. When the Pi drops to battery it shows a live
**"ON BATTERY FOR H:MM:SS"** timer.

| On battery | On mains |
|---|---|
| ![on battery](examples/on-battery.png) | ![on mains](examples/on-mains.png) |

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

## Hardware

- Raspberry Pi (built on a Pi 5) with a **Waveshare UPS HAT (E)**: 4× 21700 in series,
  5 V / 6 A out, USB-C PD in.
- The HAT's MCU sits at **I²C address 0x2D on bus 1**. See the
  [register map](https://www.waveshare.com/wiki/UPS_HAT_(E)_Register).
  16-bit values are little-endian, and battery current (0x22) is signed: **+ = charging**.

## Install

```bash
# I2C + Python SMBus
sudo raspi-config nonint do_i2c 0          # or dtparam=i2c_arm=on in config.txt
sudo apt-get install -y python3-smbus i2c-tools
sudo usermod -aG i2c "$USER"               # the MagicMirror user must be able to open /dev/i2c-1
i2cdetect -y 1                             # expect 2d

cd ~/MagicMirror/modules
git clone https://github.com/miniboathead/mmm-upsbattery.git MMM-UPSBattery
python3 MMM-UPSBattery/battery_reader.py   # should print one JSON line
```

There are no npm dependencies.

### config.js

```js
{
  module: "MMM-UPSBattery",
  position: "bottom_bar",
  config: {
    updateInterval: 10000,
  }
},
```

| Option | Default | Meaning |
|---|---|---|
| `updateInterval` | `10000` | ms between HAT reads |
| `batteryCapacityMah` | `5000` | fallback for the time estimates. The HAT (E) reports its own times, and those are used first |
| `cellEmptyMv` / `cellFullMv` | `3000` / `4200` | scale of the cell level bars |
| `cellWarnMv` / `cellCritMv` | `3350` / `3150` | amber / red cell thresholds |
| `spreadWarnMv` / `spreadCritMv` | `150` / `250` | amber / red cell-spread thresholds |

### Positioning

The card's own stylesheet (`upsbattery.css`) only styles the card. Where it sits on screen
comes from your `config/custom.css`. [`examples/custom.css`](examples/custom.css) pins it to
the bottom-right. It also lifts a neighbouring module out of the way only while the card is in
battery mode, using `body:has(.MMM-UPSBattery .ups-on-battery)`.

## On-battery timer

`node_helper.js` keeps track of when the outage started, so the clock survives a browser
reload (F5, kiosk crash-reload) and a `pm2 restart`:

- On the first reading with `on_mains: false`, it writes the time (epoch ms) to
  `/home/dietpi/.ups-on-battery-since`.
- On the first reading with `on_mains: true`, it deletes that file.
- A failed reading leaves the file alone.
- A start time older than 24 h is treated as stale, and the timer restarts from now.

The front end ticks once a second by rewriting only the timer text. It doesn't call
`updateDom`, so the card's pulse and charge animations don't restart.

> The state-file path is hard-coded for a DietPi `dietpi` user. Change `STATE_FILE` /
> `FAKE_FILE` at the top of `node_helper.js` for another setup.

## Testing without pulling the plug

If `/home/dietpi/.ups-fake.json` exists, its JSON is merged over each real reading before
the widget sees it:

```bash
echo '{"on_mains": false, "charging": false, "current": 1050, "minutes_to_empty": 640}' \
  > /home/dietpi/.ups-fake.json
# ...watch the card go red and the timer count...
rm /home/dietpi/.ups-fake.json        # mains "returns", timer clears
```

The fake only affects this widget. Anything else that reads the HAT directly, such as a
low-battery shutdown service, still sees the real values. Remember to delete the file.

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

## License

MIT
