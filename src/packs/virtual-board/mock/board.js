const _poly = require("_poly");
module.exports = {
  led(on) {
    _poly.sim_set("led", Boolean(on));
  },
  rgb(color) {
    const c = String(color || "").toLowerCase();
    if (c === "red" || c === "#ef4444" || c === "#ff0000") {
      _poly.sim_set("rgb", "#ef4444");
    } else if (c === "green" || c === "#10b981" || c === "#00ff00") {
      _poly.sim_set("rgb", "#10b981");
    } else if (c === "blue" || c === "#3b82f6" || c === "#0000ff") {
      _poly.sim_set("rgb", "#3b82f6");
    } else {
      _poly.sim_set("rgb", "#1e293b");
    }
  },
  oled_show(text) {
    _poly.sim_set("oled:append", String(text));
  },
  oled_clear() {
    _poly.sim_set("oled:clear", true);
  },
  read_temp() {
    const v = Number(_poly.sim_get("temp"));
    return Number.isFinite(v) ? v : 28;
  },
  is_pressed(btn) {
    const key = String(btn) === "B" ? "btnB" : "btnA";
    return Boolean(_poly.sim_get(key));
  },
};
