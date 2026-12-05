--!nonstrict
-- Error Log, poll/mutation telemetry strip, and connection probe card UI builders for panel.luau.
-- Uses standard Lua/Luau-compatible syntax for Noctalia's Luau VM and local Lua behavioral tests.

local ErrorLog = require("./error_log.luau")
local TimeUtil = require("./time_util.luau")

local M = {}

local function formatSeconds(ms)
	local sec = math.max(0, math.floor((tonumber(ms) or 0) / 1000))
	return tostring(sec) .. "s"
end

function M.isProbeRunning(diagnostics)
	return type(diagnostics) == "table"
		and type(diagnostics.probe) == "table"
		and diagnostics.probe.running == true
end

function M.buildTelemetryStrip(snapshot, colors)
	if type(snapshot) ~= "table" or type(snapshot.diagnostics) ~= "table" then
		return nil
	end
	local diag = snapshot.diagnostics
	local parts = {}

	if type(snapshot.polledAtMs) == "number" and snapshot.polledAtMs > 0 then
		local ageSec = math.max(0, math.floor((os.time() * 1000 - snapshot.polledAtMs) / 1000))
		local pollStr = "Last poll: " .. tostring(ageSec) .. "s ago"
		if type(diag.lastPollDurationMs) == "number" then
			pollStr = pollStr .. " (" .. tostring(math.max(0, math.floor(diag.lastPollDurationMs))) .. "ms)"
		end
		table.insert(parts, pollStr)
	elseif type(diag.lastPollDurationMs) == "number" then
		table.insert(parts, "Last poll: " .. tostring(math.max(0, math.floor(diag.lastPollDurationMs))) .. "ms")
	end

	table.insert(parts, "Interval: " .. formatSeconds(diag.pollIntervalMs))
	local backoffMs = tonumber(diag.rateLimitBackoffMs) or 0
	if backoffMs > 0 then
		table.insert(parts, "Backoff: " .. formatSeconds(backoffMs))
	end

	local tokenSrc = TimeUtil.sanitizeSingleLineText(diag.tokenSource, 16)
	if tokenSrc ~= "" then
		table.insert(parts, "Token: " .. tokenSrc)
	end

	local lastAction = TimeUtil.sanitizeSingleLineText(diag.lastMutationAction, 32)
	if lastAction ~= "" and type(diag.lastMutationDurationMs) == "number" then
		table.insert(
			parts,
			"Last action: " .. lastAction .. " (" .. tostring(math.max(0, math.floor(diag.lastMutationDurationMs))) .. "ms)"
		)
	end

	if #parts == 0 then
		return nil
	end

	return ui.row({
		key = "diagnostics-telemetry-strip",
		paddingH = 8,
		paddingV = 5,
		radius = 6,
		fill = colors.surfaceHigh,
	}, {
		ui.label({
			text = table.concat(parts, " · "),
			fontSize = 11,
			color = colors.onSurfaceMuted,
		}),
	})
end

function M.buildProbeCard(probe, colors)
	if type(probe) ~= "table" then
		return nil
	end
	local statusText = "Failed"
	local statusColor = colors.error
	if probe.running == true then
		statusText = "Running…"
		statusColor = colors.primary
	elseif probe.ok == true then
		statusText = "All passed"
		statusColor = colors.primary
	end

	local headerMeta = "Connection Test · " .. statusText
	local ranAt = TimeUtil.sanitizeSingleLineText(probe.ranAt, 32)
	if ranAt ~= "" then
		headerMeta = headerMeta .. " · " .. ranAt
	end

	local cardChildren = {
		ui.label({
			text = headerMeta,
			fontSize = 11,
			fontWeight = "bold",
			color = statusColor,
		}),
	}

	if type(probe.steps) == "table" then
		local limit = math.min(#probe.steps, ErrorLog.MAX_PROBE_STEPS)
		for i = 1, limit do
			local step = probe.steps[i]
			if type(step) == "table" then
				local ok = (step.ok == true)
				local verdict = ok and "PASS" or "FAIL"
				local label = TimeUtil.sanitizeSingleLineText(step.label or step.id or "Step", 32)
				local ms = math.max(0, math.floor(tonumber(step.ms) or 0))
				local detail = ErrorLog.redactSecrets(step.detail, "", 140)
				local desc = label .. " (" .. tostring(ms) .. "ms)"
				if detail ~= "" then
					desc = desc .. " · " .. detail
				end
				table.insert(cardChildren, ui.row({
					key = "probe-step-" .. tostring(step.id or i),
					gap = 6,
					align = "center",
				}, {
					ui.label({
						text = verdict,
						fontSize = 11,
						fontWeight = "bold",
						color = ok and colors.primary or colors.error,
					}),
					ui.label({
						text = desc,
						fontSize = 11,
						color = ok and colors.onSurface or colors.error,
						flexGrow = 1,
					}),
				}))
			end
		end
	end

	return ui.column({
		key = "connection-probe-card",
		gap = 3,
		paddingH = 8,
		paddingV = 6,
		radius = 6,
		fill = colors.surfaceCard,
	}, cardChildren)
end

function M.buildErrorLogView(snapshot, errorLog, colors, copyBtnText)
	local diag = (type(snapshot) == "table" and type(snapshot.diagnostics) == "table") and snapshot.diagnostics or nil
	local probeRunning = M.isProbeRunning(diag)
	local toolbarButtons = {
		ui.button({
			key = "error-log-test",
			glyph = "plug",
			text = probeRunning and "Testing…" or "Test",
			controlSize = "sm",
			variant = "ghost",
			tooltip = "Test Super Productivity connection",
			onClick = "onTestConnectionClicked",
		}),
		ui.button({
			key = "error-log-copy",
			glyph = "copy",
			text = copyBtnText or "Copy",
			controlSize = "sm",
			variant = "primary",
			tooltip = "Copy diagnostics & error log",
			onClick = "onCopyErrorLogClicked",
		}),
	}
	if #errorLog > 0 then
		table.insert(toolbarButtons, ui.button({
			key = "error-log-clear",
			glyph = "trash",
			text = "Clear",
			controlSize = "sm",
			variant = "ghost",
			tooltip = "Clear error log",
			onClick = "onClearErrorLogClicked",
		}))
	end
	table.insert(toolbarButtons, ui.button({
		key = "error-log-close",
		text = "Close",
		controlSize = "sm",
		variant = "ghost",
		onClick = "onCloseErrorLog",
	}))

	local entryNodes = {}
	if #errorLog == 0 then
		table.insert(entryNodes, ui.label({
			key = "error-log-empty",
			text = "No errors recorded in this session.",
			color = colors.onSurfaceMuted,
		}))
	else
		local startIdx = math.max(1, #errorLog - ErrorLog.MAX_ENTRIES + 1)
		for i = #errorLog, startIdx, -1 do
			local entry = errorLog[i]
			if type(entry) == "table" then
				local metaParts = {}
				local ts = TimeUtil.sanitizeSingleLineText(entry.ts, 32)
				if ts ~= "" then
					table.insert(metaParts, ts)
				end
				local count = math.max(1, math.floor(tonumber(entry.count) or 1))
				if count > 1 then
					table.insert(metaParts, "(x" .. tostring(count) .. ")")
				end
				local source = TimeUtil.sanitizeSingleLineText(entry.source, 40)
				if source ~= "" then
					table.insert(metaParts, "[" .. source .. "]")
				end
				local method = TimeUtil.sanitizeSingleLineText(entry.method, 16)
				local endpoint = TimeUtil.sanitizeSingleLineText(entry.endpoint, 120)
				if method ~= "" and endpoint ~= "" then
					table.insert(metaParts, method .. " " .. endpoint)
				elseif endpoint ~= "" then
					table.insert(metaParts, endpoint)
				end
				local status = math.max(0, math.floor(tonumber(entry.status) or 0))
				table.insert(metaParts, "HTTP " .. tostring(status))

				local msg = ErrorLog.redactSecrets(entry.message, "", 300)
				table.insert(entryNodes, ui.column({
					key = "error-log-entry-" .. tostring(entry.id or i),
					gap = 2,
					paddingH = 8,
					paddingV = 6,
					radius = 6,
					fill = colors.surfaceCard,
				}, {
					ui.label({
						text = table.concat(metaParts, " · "),
						fontSize = 11,
						color = colors.onSurfaceMuted,
					}),
					ui.label({
						text = msg ~= "" and msg or "Unknown error",
						fontSize = 12,
						color = colors.error,
					}),
				}))
			end
		end
	end

	local viewChildren = {
		ui.row({ justify = "space_between", align = "center", gap = 6 }, {
			ui.label({
				text = "Error Log (" .. tostring(#errorLog) .. ")",
				fontWeight = "bold",
				fontSize = 13,
				color = colors.onSurface,
			}),
			ui.row({ gap = 4, align = "center" }, toolbarButtons),
		}),
	}

	local telemetryNode = M.buildTelemetryStrip(snapshot, colors)
	if telemetryNode ~= nil then
		table.insert(viewChildren, telemetryNode)
	end

	table.insert(viewChildren, ui.row({
		key = "diagnostics-testing-strip",
		gap = 6,
		paddingH = 8,
		paddingV = 5,
		radius = 6,
		align = "center",
		justify = "space_between",
		fill = colors.surfaceCard,
	}, {
		ui.label({
			text = "Testing",
			fontSize = 11,
			fontWeight = "bold",
			color = colors.onSurfaceMuted,
		}),
		ui.row({ gap = 4, align = "center" }, {
			ui.button({
				key = "diag-test-pill",
				glyph = "clock",
				text = "Test Pill",
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Preview Dynamic Island idle reminder pill",
				onClick = "onTestIdlePillClicked",
			}),
			ui.button({
				key = "diag-test-toast",
				glyph = "bell",
				text = "Test Toast",
				controlSize = "sm",
				variant = "ghost",
				tooltip = "Send a sample scheduled task reminder toast",
				onClick = "onTestDueToastClicked",
			}),
		}),
	}))

	if diag ~= nil and diag.probe ~= nil then
		local probeNode = M.buildProbeCard(diag.probe, colors)
		if probeNode ~= nil then
			table.insert(viewChildren, probeNode)
		end
	end

	table.insert(viewChildren, ui.separator({ thickness = 1, color = colors.outline }))
	table.insert(viewChildren, ui.scroll({ gap = 6, flexGrow = 1 }, entryNodes))

	return ui.column({ key = "error-log-view", gap = 8, flexGrow = 1 }, viewChildren)
end

return M
