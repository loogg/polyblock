local M = {}
function M.set_angle(ch, deg)
  local cid = math.floor(tonumber(ch) or 0)
  local d = math.max(0, math.min(180, math.floor(tonumber(deg) or 90)))
  if cid == 1 then
    __poly_sim_set("tilt_deg", d)
  else
    __poly_sim_set("pan_deg", d)
  end
end
function M.center_all()
  __poly_sim_set("pan_deg", 90)
  __poly_sim_set("tilt_deg", 90)
end
return M
