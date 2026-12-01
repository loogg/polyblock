local M = {}
function M.move(dir, speed)
  if __poly_sim_get("estop") == true then
    __poly_sim_set("moving", false)
    __poly_sim_set("speed", 0)
    __poly_sim_set("log:append", "[ESTOP] 急停已触发，忽略移动指令")
    __poly_log("warn", "[Mock Robot] E-Stop active, move ignored")
    return
  end
  local spd = tonumber(speed) or 0
  __poly_sim_set("moving", spd > 0)
  __poly_sim_set("speed", spd)
  __poly_sim_set("log:append", "move(" .. tostring(dir) .. ", " .. tostring(spd) .. "%)")
  __poly_log("info", "[Mock Robot] move(" .. tostring(dir) .. ", speed=" .. tostring(spd) .. ")")
end
function M.battery()
  local v = tonumber(__poly_sim_get("battery"))
  return v or 88
end
return M
