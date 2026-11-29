import _poly
def set_wheels(l, r):
    if _poly.sim_get("estop") is True:
        _poly.sim_set("moving", False)
        _poly.sim_set("left_speed", 0)
        _poly.sim_set("right_speed", 0)
        _poly.sim_set("drive_log:append", "[ESTOP] 急停锁定中，拒绝动力输出")
        return
    lv = max(0, min(100, int(float(l))))
    rv = max(0, min(100, int(float(r))))
    _poly.sim_set("left_speed", lv)
    _poly.sim_set("right_speed", rv)
    _poly.sim_set("moving", lv > 0 or rv > 0)
    _poly.sim_set("drive_log:append", f"wheels(L={lv}%, R={rv}%)")
def stop():
    _poly.sim_set("left_speed", 0)
    _poly.sim_set("right_speed", 0)
    _poly.sim_set("moving", False)
    _poly.sim_set("drive_log:append", "[STOP] 双轮动力已归零")
def battery():
    v = _poly.sim_get("battery")
    return int(v) if v is not None else 86
def is_estop():
    return _poly.sim_get("estop") is True
