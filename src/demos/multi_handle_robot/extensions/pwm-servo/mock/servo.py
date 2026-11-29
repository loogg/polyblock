import _poly
def set_angle(ch, deg):
    cid = int(float(ch))
    d = max(0, min(180, int(float(deg))))
    if cid == 1:
        _poly.sim_set("tilt_deg", d)
    else:
        _poly.sim_set("pan_deg", d)
def center_all():
    _poly.sim_set("pan_deg", 90)
    _poly.sim_set("tilt_deg", 90)
