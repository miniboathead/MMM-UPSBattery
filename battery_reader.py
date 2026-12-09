#!/usr/bin/env python3
"""Battery reader for the Waveshare UPS HAT (E), used by MMM-UPSBattery.

Talks to the HAT's MCU at I2C 0x2D (bus 1). Register map: https://www.waveshare.com/wiki/UPS_HAT_(E)_Register
16-bit values are little-endian (low byte at the lower address). Battery current at 0x22 is signed:
POSITIVE = charging, NEGATIVE = discharging (opposite of the old UPS HAT (D)'s INA219 reader).

Needs I2C enabled and python3-smbus (or the pip/apt package smbus2).

Output (consumed by node_helper.js / MMM-UPSBattery.js):
  percent, voltage (pack V), current (|mA|), power (W), charging (bool),
  on_mains (bool), minutes_to_full, minutes_to_empty (int or null), cells_mv (list), state (str),
  vbus_v, vbus_a, vbus_w (USB-C input side)
"""
import json
import sys

try:
    from smbus import SMBus
except ImportError:  # smbus2 is a drop-in alternative
    from smbus2 import SMBus

ADDR = 0x2D
STATES = {0: "standby", 1: "trickle", 2: "constant-current", 3: "constant-voltage",
          4: "pending", 5: "full", 6: "timeout"}


def u16(d, i):
    return d[i] | (d[i + 1] << 8)


def s16(v):
    return v - 0x10000 if v > 0x7FFF else v


try:
    bus = SMBus(1)
    status = bus.read_i2c_block_data(ADDR, 0x02, 1)[0]
    b = bus.read_i2c_block_data(ADDR, 0x20, 12)
    c = bus.read_i2c_block_data(ADDR, 0x30, 8)
    v = bus.read_i2c_block_data(ADDR, 0x10, 6)

    pack_mv = u16(b, 0)
    current = s16(u16(b, 2))          # + charging, - discharging
    percent = u16(b, 4)
    t_empty = u16(b, 8)
    t_full = u16(b, 10)

    on_mains = bool(status & 0x20)     # VBUS powered (verified live: 0xE2 while on a PD charger)
    charging = bool(status & 0x80) or current > 50

    print(json.dumps({
        "percent": max(0, min(100, percent)),
        "voltage": round(pack_mv / 1000.0, 3),
        "current": abs(current),
        "power": round(pack_mv / 1000.0 * abs(current) / 1000.0, 3),
        "charging": charging,
        "on_mains": on_mains,
        "minutes_to_full": t_full if (charging and t_full != 0xFFFF) else None,
        "minutes_to_empty": t_empty if (current < 0 and t_empty != 0xFFFF) else None,
        "cells_mv": [u16(c, i) for i in (0, 2, 4, 6)],
        "state": STATES.get(status & 0x07, "unknown"),
        "vbus_v": round(u16(v, 0) / 1000.0, 2),
        "vbus_a": round(s16(u16(v, 2)) / 1000.0, 2),
        "vbus_w": round(u16(v, 4) / 1000.0, 1),
    }))
except Exception as e:
    print(json.dumps({"error": str(e)}), file=sys.stderr)
    sys.exit(1)
