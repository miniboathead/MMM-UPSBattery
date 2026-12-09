/* MMM-UPSBattery node helper.
 *
 * 2026-12-09: on-battery timer. The helper owns the moment the Pi went to battery so the
 * "on battery for" clock survives a browser reload (F5, kiosk crash reload) and a
 * `pm2 restart MagicMirror`. Stored as epoch ms in STATE_FILE, which lives outside the module
 * dir so it never ends up in the rebuild kit's custom-modules.tgz.
 *   - first reading with on_mains === false -> stamp "now" (if no valid stamp yet)
 *   - first reading with on_mains === true  -> clear the stamp
 *   - read/parse errors                     -> leave the stamp alone
 *   - stamp older than MAX_OUTAGE_MS        -> treat as stale, restart from now
 * The payload gains `on_battery_since` (epoch ms, or null).
 *
 * Widget-only test hook: if FAKE_FILE exists, its JSON is merged over the real reading before
 * anything else sees it (e.g. {"on_mains": false, "charging": false}). Only this widget is
 * fooled — ups-lowbatt-shutdown and ups-hat-e-remote read the HAT themselves. Delete it after.
 */
const NodeHelper = require("node_helper")
const { exec } = require("child_process")
const fs = require("fs")
const path = require("path")

const STATE_FILE = "/home/dietpi/.ups-on-battery-since"
const FAKE_FILE = "/home/dietpi/.ups-fake.json"
const MAX_OUTAGE_MS = 24 * 60 * 60 * 1000 // the 4S pack lasts ~11-14 h; anything older is stale

module.exports = NodeHelper.create({
  start() {
    this.onBatterySince = this.loadSince()
  },

  loadSince() {
    try {
      const v = parseInt(fs.readFileSync(STATE_FILE, "utf8").trim(), 10)
      return Number.isFinite(v) && v > 0 ? v : null
    } catch (e) {
      return null
    }
  },

  saveSince(v) {
    try {
      if (v === null) fs.rmSync(STATE_FILE, { force: true })
      else fs.writeFileSync(STATE_FILE, `${v}\n`)
    } catch (e) {
      console.error(`[MMM-UPSBattery] could not update ${STATE_FILE}: ${e.message}`)
    }
  },

  trackOutage(data) {
    if (typeof data.on_mains !== "boolean") return
    const now = Date.now()
    if (data.on_mains) {
      if (this.onBatterySince !== null) {
        this.onBatterySince = null
        this.saveSince(null)
      }
    } else {
      const s = this.onBatterySince
      if (s === null || s > now || now - s > MAX_OUTAGE_MS) {
        this.onBatterySince = now
        this.saveSince(now)
      }
    }
  },

  applyFake(data) {
    try {
      return Object.assign(data, JSON.parse(fs.readFileSync(FAKE_FILE, "utf8")))
    } catch (e) {
      return data // no fake file (normal) or unreadable
    }
  },

  socketNotificationReceived(notification) {
    if (notification === "GET_BATTERY_DATA") {
      this.readBattery()
    }
  },

  readBattery() {
    const script = path.join(__dirname, "battery_reader.py")
    exec(`python3 "${script}"`, (err, stdout, stderr) => {
      if (err) {
        this.sendSocketNotification("BATTERY_DATA", { error: stderr.trim() || err.message })
        return
      }
      let data
      try {
        data = JSON.parse(stdout.trim())
      } catch (e) {
        this.sendSocketNotification("BATTERY_DATA", { error: `Parse error: ${stdout.trim()}` })
        return
      }
      if (!data.error) {
        this.applyFake(data)
        this.trackOutage(data)
      }
      data.on_battery_since = this.onBatterySince
      this.sendSocketNotification("BATTERY_DATA", data)
    })
  },
})
