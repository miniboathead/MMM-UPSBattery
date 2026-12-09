/* MMM-UPSBattery node helper.
 *
 * On-battery timer: the helper owns the moment the Pi went to battery so the "on battery for"
 * clock survives a browser reload (F5, kiosk crash reload) and a `pm2 restart MagicMirror`.
 * Stored as epoch ms in STATE_FILE (default: ~/.ups-on-battery-since in the home folder of the
 * user running MagicMirror; kept outside the module folder so module backups/updates skip it).
 *   - first reading with on_mains === false -> stamp "now" (if no valid stamp yet)
 *   - first reading with on_mains === true  -> clear the stamp
 *   - read/parse errors                     -> leave the stamp alone
 *   - stamp older than MAX_OUTAGE_MS        -> treat as stale, restart from now
 * The payload gains `on_battery_since` (epoch ms, or null).
 *
 * Widget-only test hook: if FAKE_FILE (default ~/.ups-fake.json) exists, its JSON is merged over
 * the real reading before anything else sees it (e.g. {"on_mains": false, "charging": false}).
 * Only this widget is fooled — anything else reading the HAT sees real values. Delete it after.
 *
 * Both paths can be overridden with the UPS_STATE_FILE / UPS_FAKE_FILE environment variables.
 */
const NodeHelper = require("node_helper")
const Log = require("logger")
const { exec } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const STATE_FILE = process.env.UPS_STATE_FILE || path.join(os.homedir(), ".ups-on-battery-since")
const FAKE_FILE = process.env.UPS_FAKE_FILE || path.join(os.homedir(), ".ups-fake.json")
const MAX_OUTAGE_MS = 24 * 60 * 60 * 1000 // the 4S pack lasts ~11-14 h; anything older is stale

module.exports = NodeHelper.create({
  requiresVersion: "2.1.0",

  start() {
    this.onBatterySince = this.loadSince()
    this.child = null
  },

  stop() {
    // Don't leave a reader process behind when MagicMirror shuts down.
    if (this.child) this.child.kill()
  },

  loadSince() {
    try {
      const v = parseInt(fs.readFileSync(STATE_FILE, "utf8").trim(), 10)
      return Number.isFinite(v) && v > 0 ? v : null
    } catch {
      return null
    }
  },

  saveSince(v) {
    try {
      if (v === null) fs.rmSync(STATE_FILE, { force: true })
      else fs.writeFileSync(STATE_FILE, `${v}\n`)
    } catch (e) {
      Log.error(`[MMM-UPSBattery] could not update ${STATE_FILE}: ${e.message}`)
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
    } catch {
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
    if (this.child) return // previous read still running (e.g. I2C bus busy); skip this tick
    this.child = exec(`python3 "${script}"`, { timeout: 8000 }, (err, stdout, stderr) => {
      this.child = null
      if (err) {
        this.sendSocketNotification("BATTERY_DATA", { error: stderr.trim() || err.message })
        return
      }
      let data
      try {
        data = JSON.parse(stdout.trim())
      } catch {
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
