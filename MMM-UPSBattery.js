/* MMM-UPSBattery — MagicMirror² widget for the Waveshare UPS HAT (E).
 *
 * Data comes from battery_reader.py (via node_helper.js) as JSON:
 *   percent, voltage (pack V), current (|mA|), power (W), charging, on_mains,
 *   minutes_to_full, minutes_to_empty, cells_mv[4], state, vbus_v, vbus_a, vbus_w
 *
 * Layout (top -> bottom, right-aligned; optional fixed positioning: examples/custom.css):
 *   1. status pill (CHARGING / ON MAINS / ON BATTERY warning) + time to full / left
 *   1b. on battery only: "on battery for H:MM:SS", ticking every second. The start
 *       time (on_battery_since) is kept by node_helper.js so reloads/restarts don't reset it;
 *       the 1 s tick rewrites only that text, so the card's CSS animations aren't restarted.
 *   2. metrics: pack V · signed A · W   |   IN <mains V · W>
 *   3. four cell chips (mini level bar + volts) + spread (Δ mV)
 *   4. battery bar + percent
 */
Module.register("MMM-UPSBattery", {
  requiresVersion: "2.1.0",

  defaults: {
    updateInterval: 10000,
    // Fallback only (the UPS HAT (E) reports its own times). Its 4x 21700 5000 mAh cells are in SERIES
    // (4S, ~14.4 V nominal): pack capacity is 5000 mAh, and current is measured at pack voltage.
    batteryCapacityMah: 5000,
    cellEmptyMv: 3000,      // cell bar scale
    cellFullMv: 4200,
    cellWarnMv: 3350,       // amber below this
    cellCritMv: 3150,       // red below this (a sensible low-battery shutdown point)
    spreadWarnMv: 150,      // amber when cells drift this far apart
    spreadCritMv: 250,      // red
  },

  getStyles() {
    return ["upsbattery.css"]
  },

  start() {
    this.data_payload = null
    this.loaded = false
    this.sendSocketNotification("GET_BATTERY_DATA")
    setInterval(() => this.sendSocketNotification("GET_BATTERY_DATA"), this.config.updateInterval)
    setInterval(() => this.tickElapsed(), 1000)
  },

  // Elapsed time as H:MM:SS (M:SS under an hour).
  formatElapsed(ms) {
    const t = Math.max(0, Math.floor(ms / 1000))
    const h = Math.floor(t / 3600)
    const m = Math.floor((t % 3600) / 60)
    const sec = String(t % 60).padStart(2, "0")
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`
  },

  // Re-find the element each tick: updateDom() rebuilds the card every updateInterval.
  tickElapsed() {
    const wrap = document.getElementById(this.identifier)
    const el = wrap && wrap.querySelector(".ups-elapsed-val")
    if (el) el.textContent = this.formatElapsed(Date.now() - Number(el.dataset.since))
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "BATTERY_DATA") {
      this.data_payload = payload
      this.loaded = true
      this.updateDom()
    }
  },

  formatDuration(totalMins) {
    const mins = Math.max(0, Math.round(totalMins))
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  },

  el(tag, cls, html) {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (html !== undefined) e.innerHTML = html
    return e
  },

  getDom() {
    const c = this.config
    const card = this.el("div", "ups-card")

    if (!this.loaded) {
      card.appendChild(this.el("span", "ups-muted", "UPS: loading…"))
      return card
    }
    const d = this.data_payload
    if (d.error) {
      card.classList.add("ups-is-error")
      card.appendChild(this.el("span", "ups-error", `&#9888; UPS: ${d.error}`))
      return card
    }

    const pct = Math.max(0, Math.min(100, Math.round(d.percent)))
    // on_mains comes from the HAT's VBUS flag; fall back to the current direction for older readers.
    const onBattery = (typeof d.on_mains === "boolean") ? !d.on_mains : (!d.charging && d.current >= 50)
    const charging = !onBattery && d.charging
    const level = pct <= 20 ? "low" : pct <= 50 ? "mid" : "ok"
    card.classList.add(onBattery ? "ups-on-battery" : "ups-on-mains")
    if (onBattery && pct <= 20) card.classList.add("ups-critical")

    // ---- 1. status pill + time -------------------------------------------------------------
    const top = this.el("div", "ups-row ups-top")
    let pill, timeText = ""
    if (onBattery) {
      pill = this.el("span", "ups-pill ups-pill-battery", "&#9888; ON BATTERY")
      const mins = (typeof d.minutes_to_empty === "number")
        ? d.minutes_to_empty
        : (d.current >= 50 ? (c.batteryCapacityMah * (pct / 100) / d.current) * 60 : null)
      if (mins !== null) timeText = `${this.formatDuration(mins)} left`
    } else if (charging) {
      const topping = d.state === "constant-voltage" || pct >= 99
      pill = this.el("span", "ups-pill ups-pill-charging", topping ? "&#9889; TOPPING OFF" : "&#9889; CHARGING")
      const mins = (typeof d.minutes_to_full === "number")
        ? d.minutes_to_full
        : (d.current >= 20 ? (c.batteryCapacityMah * ((100 - pct) / 100) / d.current) * 60 : null)
      if (mins !== null && mins > 0) timeText = `${this.formatDuration(mins)} to full`
    } else {
      pill = this.el("span", "ups-pill ups-pill-mains", d.state === "full" || pct >= 99 ? "&#10003; ON MAINS · FULL" : "&#10003; ON MAINS")
    }
    if (timeText) top.appendChild(this.el("span", "ups-time", timeText))
    top.appendChild(pill)
    card.appendChild(top)

    // ---- 1b. how long we've been on battery ---------------------------------------------------
    if (onBattery) {
      // node_helper owns the start time; fall back to first-seen-here for an older helper.
      if (typeof d.on_battery_since === "number") this.fallbackSince = null
      else if (!this.fallbackSince) this.fallbackSince = Date.now()
      const since = (typeof d.on_battery_since === "number") ? d.on_battery_since : this.fallbackSince
      const row = this.el("div", "ups-row ups-elapsed")
      row.appendChild(this.el("i", "", "&#9201; ON BATTERY FOR"))
      const val = this.el("b", "ups-elapsed-val", this.formatElapsed(Date.now() - since))
      val.dataset.since = String(since)
      row.appendChild(val)
      card.appendChild(row)
    } else {
      this.fallbackSince = null
    }

    // ---- 2. metrics ---------------------------------------------------------------------------
    const amps = (d.current / 1000) * (onBattery ? -1 : (charging ? 1 : 0))
    const ampsStr = (amps > 0 ? "+" : amps < 0 ? "&minus;" : "") + Math.abs(amps).toFixed(2)
    const metrics = this.el("div", "ups-row ups-metrics")
    metrics.appendChild(this.el("span", "ups-metric", `<b>${d.voltage.toFixed(2)}</b><i>V</i>`))
    metrics.appendChild(this.el("span", "ups-metric", `<b>${ampsStr}</b><i>A</i>`))
    metrics.appendChild(this.el("span", "ups-metric", `<b>${d.power.toFixed(1)}</b><i>W</i>`))
    if (!onBattery && typeof d.vbus_v === "number" && d.vbus_v > 1) {
      metrics.appendChild(this.el("span", "ups-sep", ""))
      metrics.appendChild(this.el("span", "ups-metric ups-in", `<i>IN</i><b>${d.vbus_v.toFixed(1)}</b><i>V</i><b>${d.vbus_w.toFixed(0)}</b><i>W</i>`))
    }
    card.appendChild(metrics)

    // ---- 3. cells ------------------------------------------------------------------------------
    if (Array.isArray(d.cells_mv) && d.cells_mv.length) {
      const cells = this.el("div", "ups-row ups-cells")
      const valid = d.cells_mv.filter((mv) => mv > 0)
      const spread = valid.length ? Math.max(...valid) - Math.min(...valid) : 0
      d.cells_mv.forEach((mv, i) => {
        const frac = Math.max(0, Math.min(1, (mv - c.cellEmptyMv) / (c.cellFullMv - c.cellEmptyMv)))
        const state = mv < c.cellCritMv ? "crit" : mv < c.cellWarnMv ? "warn" : "ok"
        const chip = this.el("span", `ups-cell ups-cell-${state}`)
        chip.innerHTML = `<span class="ups-cell-bar"><span style="height:${(frac * 100).toFixed(0)}%"></span></span>`
          + `<span class="ups-cell-txt"><i>C${i + 1}</i><b>${(mv / 1000).toFixed(2)}</b></span>`
        cells.appendChild(chip)
      })
      const sState = spread >= c.spreadCritMv ? "crit" : spread >= c.spreadWarnMv ? "warn" : "ok"
      cells.appendChild(this.el("span", `ups-spread ups-spread-${sState}`, `<i>&Delta;</i><b>${spread}</b><i>mV</i>`))
      card.appendChild(cells)
    }

    // ---- 4. battery bar + percent -------------------------------------------------------------
    const bottom = this.el("div", "ups-row ups-bottom")
    bottom.innerHTML = `
      <div class="ups-batt ups-batt-${level}${charging ? " ups-batt-is-charging" : ""}">
        <div class="ups-batt-body"><div class="ups-batt-fill${charging ? " ups-batt-charging" : ""}" style="width:${pct}%"></div></div>
        <div class="ups-batt-tip"></div>
      </div>
      <span class="ups-pct">${pct}<small>%</small></span>`
    card.appendChild(bottom)

    return card
  },
})
