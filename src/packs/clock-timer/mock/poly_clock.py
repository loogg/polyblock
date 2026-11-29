import _poly
_base_ms = _poly.logic_now_ms()
def millis():
    return int(_poly.logic_now_ms() - _base_ms)
def reset():
    global _base_ms
    _base_ms = _poly.logic_now_ms()
