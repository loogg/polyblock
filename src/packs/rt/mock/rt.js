const _poly = require("_poly");
module.exports = {
  set_run_period: (ms) => _poly.rt_set_run_period(ms),
  start_run: () => _poly.rt_start_run(),
  stop_run: () => _poly.rt_stop_run(),
  start_timer: (tid, periodMs, repeat = 0) => _poly.rt_start_timer(tid, periodMs, repeat),
  stop_timer: (tid) => _poly.rt_stop_timer(tid),
  get_timer_value: (tid) => _poly.rt_get_timer_value(tid),
  is_timer_running: (tid) => _poly.rt_is_timer_running(tid),
  tick: () => _poly.rt_tick(),
  ms_to_tick: (ms) => _poly.rt_ms_to_tick(ms),
  is_expired: (startTick, timeoutTicks) => _poly.rt_is_expired(startTick, timeoutTicks),
};
