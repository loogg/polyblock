import _poly
def move(dir_name, speed):
    if _poly.sim_get("estop") is True:
        _poly.sim_set("moving", False)
        _poly.sim_set("speed", 0)
        _poly.sim_set("log:append", "[ESTOP] 急停已触发，忽略移动指令")
        _poly.log("warn", "[Mock Robot] E-Stop active, move ignored")
        return
    spd = float(speed)
    _poly.sim_set("moving", spd > 0)
    _poly.sim_set("speed", spd)
    _poly.sim_set("log:append", f"move({dir_name}, {int(spd)}%)")
    _poly.log("info", "[Mock Robot] move(" + str(dir_name) + ", speed=" + str(speed) + ")")
def battery():
    v = _poly.sim_get("battery")
    return int(v) if v is not None else 88
