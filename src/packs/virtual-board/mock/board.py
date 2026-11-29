import _poly
def led(on):
    _poly.sim_set("led", bool(on))
def rgb(color):
    c = str(color or "").lower()
    if c in ("red", "#ef4444", "#ff0000"):
        _poly.sim_set("rgb", "#ef4444")
    elif c in ("green", "#10b981", "#00ff00"):
        _poly.sim_set("rgb", "#10b981")
    elif c in ("blue", "#3b82f6", "#0000ff"):
        _poly.sim_set("rgb", "#3b82f6")
    else:
        _poly.sim_set("rgb", "#1e293b")
def oled_show(text):
    _poly.sim_set("oled:append", str(text))
def oled_clear():
    _poly.sim_set("oled:clear", True)
def read_temp():
    v = _poly.sim_get("temp")
    return float(v) if v is not None else 28.0
def is_pressed(btn):
    key = "btnB" if str(btn) == "B" else "btnA"
    return bool(_poly.sim_get(key))
