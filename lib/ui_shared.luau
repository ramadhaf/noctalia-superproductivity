--!nonstrict
-- Shared UI helpers for Noctalia v5 UI entrypoints (panel, bar widget, desktop sticky note, idle pill).
-- Provides bounded snapshot decoding, live semantic Noctalia color roles, and live elapsed-delta calculation.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.
-- Sources:
--   https://docs.noctalia.dev/development/plugins/declarative-ui (semantic color role names)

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

-- Returns semantic Noctalia v5 lowercase snake_case color role names (requires plugin_api >= 43).
-- Passing role names directly to declarative ui.* props (fill, border, color, track) allows
-- Noctalia's declarative UI engine to resolve active theme colors and live-update retained trees
-- automatically whenever the user switches color schemes, dark/light mode, or wallpaper palettes.
function M.themeColors()
	return {
		primary = "primary",
		onPrimary = "on_primary",
		primaryContainer = "primary_container",
		onPrimaryContainer = "on_primary_container",
		surface = "surface",
		surfaceCard = "surface_container",
		surfaceHigh = "surface_container_high",
		outline = "outline_variant",
		onSurface = "on_surface",
		onSurfaceMuted = "on_surface_variant",
		error = "error",
		errorContainer = "error_container",
		onErrorContainer = "on_error_container",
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
