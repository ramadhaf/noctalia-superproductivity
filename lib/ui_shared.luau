--!nonstrict
-- Shared UI helpers for Noctalia v5 UI entrypoints (panel, bar widget, desktop sticky note).
-- Provides bounded snapshot decoding, Material theme color resolution, and live elapsed-delta calculation.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.

local M = {}

local MAX_SNAPSHOT_BYTES = 524288 -- 512 KB safety cap on untrusted snapshot_json payloads

function M.isActiveRunning(snapshot)
	return type(snapshot) == "table"
		and snapshot.connected == true
		and type(snapshot.activeTask) == "table"
		and snapshot.activeTask.id ~= nil
end

function M.decodeSnapshot(raw)
	if type(raw) ~= "string" or raw == "" or #raw > MAX_SNAPSHOT_BYTES then
		return nil
	end
	local ok, decoded = pcall(noctalia.json.decode, raw)
	if ok and type(decoded) == "table" then
		return decoded
	end
	return nil
end

function M.themeColors()
	local primary = noctalia.getColor("primary")
	local surface = noctalia.getColor("surface")
	local onSurface = noctalia.getColor("on_surface")
	local errorCol = noctalia.getColor("error")
	return {
		primary = primary,
		primaryContainer = noctalia.getColor("primary_container") or surface,
		onPrimaryContainer = noctalia.getColor("on_primary_container") or onSurface,
		surface = surface,
		surfaceCard = noctalia.getColor("surface_container") or surface,
		surfaceHigh = noctalia.getColor("surface_container_high") or surface,
		outline = noctalia.getColor("outline_variant") or onSurface,
		onSurface = onSurface,
		onSurfaceMuted = noctalia.getColor("on_surface_variant") or onSurface,
		error = errorCol,
		errorContainer = noctalia.getColor("error_container") or surface,
	}
end

function M.computeLiveDeltaMs(snapshot)
	if not M.isActiveRunning(snapshot) then
		return 0
	end
	local nowMs = os.time() * 1000
	local polledAt = tonumber(snapshot.polledAtMs) or nowMs
	return math.max(0, nowMs - polledAt)
end

return M
