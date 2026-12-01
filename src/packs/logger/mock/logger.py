import _poly

_LEVELS = {
    "dbg": 10,
    "debug": 10,
    "info": 20,
    "warn": 30,
    "error": 40,
    "off": 100,
}

_min_level = _LEVELS["dbg"]


def _emit(level, msg, mod_tag=None):
    key = str(level or "info").lower()
    rank = _LEVELS.get(key, _LEVELS["info"])
    if rank < _min_level:
        return
    text = str(msg)
    if mod_tag is not None and str(mod_tag) != "":
        text = "[" + str(mod_tag) + "] " + text
    _poly.log(key, text)


def set_level(level):
    global _min_level
    key = str(level or "dbg").lower()
    if key in _LEVELS:
        _min_level = _LEVELS[key]


def dbg(msg):
    _emit("dbg", msg)


def info(msg):
    _emit("info", msg)


def warn(msg):
    _emit("warn", msg)


def error(msg):
    _emit("error", msg)


def tag(level, mod_tag, msg):
    _emit(level, msg, mod_tag)
