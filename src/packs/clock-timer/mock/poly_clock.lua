local M = {}
local base_ms = __poly_logic_now_ms()
function M.millis()
  return math.floor(__poly_logic_now_ms() - base_ms)
end
function M.reset()
  base_ms = __poly_logic_now_ms()
end
return M
