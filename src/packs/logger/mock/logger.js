const _poly = require("_poly");

const LEVELS = {
  dbg: 10,
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  off: 100,
};

let minLevel = LEVELS.dbg;

function emit(level, msg, modTag) {
  const key = String(level ?? "info").toLowerCase();
  const rank = Object.prototype.hasOwnProperty.call(LEVELS, key)
    ? LEVELS[key]
    : LEVELS.info;
  if (rank < minLevel) return;
  const text =
    modTag !== undefined && modTag !== null && String(modTag) !== ""
      ? `[${String(modTag)}] ${String(msg)}`
      : String(msg);
  _poly.log(key, text);
}

module.exports = {
  set_level(level) {
    const key = String(level ?? "dbg").toLowerCase();
    if (Object.prototype.hasOwnProperty.call(LEVELS, key)) {
      minLevel = LEVELS[key];
    }
  },
  dbg(msg) {
    emit("dbg", msg);
  },
  info(msg) {
    emit("info", msg);
  },
  warn(msg) {
    emit("warn", msg);
  },
  error(msg) {
    emit("error", msg);
  },
  tag(level, modTag, msg) {
    emit(level, msg, modTag);
  },
};
