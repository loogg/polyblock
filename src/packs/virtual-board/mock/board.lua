local M = {}
function M.led(on)
  __poly_sim_set("led", on and true or false)
end
function M.rgb(color)
  local c = string.lower(tostring(color or ""))
  if c == "red" or c == "#ef4444" or c == "#ff0000" then
    __poly_sim_set("rgb", "#ef4444")
  elseif c == "green" or c == "#10b981" or c == "#00ff00" then
    __poly_sim_set("rgb", "#10b981")
  elseif c == "blue" or c == "#3b82f6" or c == "#0000ff" then
    __poly_sim_set("rgb", "#3b82f6")
  else
    __poly_sim_set("rgb", "#1e293b")
  end
end
function M.oled_show(text)
  __poly_sim_set("oled:append", tostring(text))
end
function M.oled_clear()
  __poly_sim_set("oled:clear", true)
end
function M.read_temp()
  local v = tonumber(__poly_sim_get("temp"))
  return v or 28
end
function M.is_pressed(btn)
  local key = (tostring(btn) == "B") and "btnB" or "btnA"
  return __poly_sim_get(key) == true
end
return M
