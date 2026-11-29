const _poly = require("_poly");
let baseMs = _poly.logic_now_ms();
module.exports = {
  millis() {
    return Math.floor(_poly.logic_now_ms() - baseMs);
  },
  reset() {
    baseMs = _poly.logic_now_ms();
  },
};
