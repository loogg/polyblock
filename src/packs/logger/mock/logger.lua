local M = {}

local LEVELS = {
  dbg = 10,
  debug = 10,
  info = 20,
  warn = 30,
  error = 40,
  off = 100,
}

local min_level = LEVELS.dbg

local function emit(level, msg, tag)
  local key = string.lower(tostring(level or "info"))
  local rank = LEVELS[key] or LEVELS.info
  if rank < min_level then
    return
  end
  local text = tostring(msg)
  if tag ~= nil and tostring(tag) ~= "" then
    text = "[" .. tostring(tag) .. "] " .. text
  end
  __poly_log(key, text)
end

function M.set_level(level)
  local key = string.lower(tostring(level or "dbg"))
  if LEVELS[key] ~= nil then
    min_level = LEVELS[key]
  end
end

function M.dbg(msg)
  emit("dbg", msg)
end

function M.info(msg)
  emit("info", msg)
end

function M.warn(msg)
  emit("warn", msg)
end

function M.error(msg)
  emit("error", msg)
end

function M.tag(level, tag, msg)
  emit(level, msg, tag)
end

return M
