local M = {}
function M.set_wheels(l, r)
  if __poly_sim_get("estop") == true then
    __poly_sim_set("moving", false)
    __poly_sim_set("left_speed", 0)
    __poly_sim_set("right_speed", 0)
    __poly_sim_set("drive_log:append", "[ESTOP] 急停锁定中，拒绝动力输出")
    return
  end
  local lv = math.max(0, math.min(100, math.floor(tonumber(l) or 0)))
  local rv = math.max(0, math.min(100, math.floor(tonumber(r) or 0)))
  __poly_sim_set("left_speed", lv)
  __poly_sim_set("right_speed", rv)
  __poly_sim_set("moving", (lv > 0 or rv > 0))
  __poly_sim_set("drive_log:append", "wheels(L=" .. tostring(lv) .. "%, R=" .. tostring(rv) .. "%)")
end
function M.stop()
  __poly_sim_set("left_speed", 0)
  __poly_sim_set("right_speed", 0)
  __poly_sim_set("moving", false)
  __poly_sim_set("drive_log:append", "[STOP] 双轮动力已归零")
end
function M.battery()
  local v = tonumber(__poly_sim_get("battery"))
  return v or 86
end
function M.is_estop()
  return __poly_sim_get("estop") == true
end
return M
