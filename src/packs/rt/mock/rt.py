import _poly

def set_run_period(ms):
    return _poly.rt_set_run_period(ms)

def start_run():
    return _poly.rt_start_run()

def stop_run():
    return _poly.rt_stop_run()

def start_timer(tid, period_ms, repeat=0):
    return _poly.rt_start_timer(tid, period_ms, repeat)

def stop_timer(tid):
    return _poly.rt_stop_timer(tid)

def get_timer_value(tid):
    return _poly.rt_get_timer_value(tid)

def is_timer_running(tid):
    return _poly.rt_is_timer_running(tid)

def tick():
    return _poly.rt_tick()

def ms_to_tick(ms):
    return _poly.rt_ms_to_tick(ms)

def is_expired(start_tick, timeout_ticks):
    return _poly.rt_is_expired(start_tick, timeout_ticks)
