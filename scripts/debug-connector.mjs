#!/usr/bin/env node
/**
 * Read-only diagnostic CLI for checking the Super Productivity REST API connector
 * and the live Noctalia v5 plugin runtime (`superproductivity/widget`).
 *
 * Usage:
 *   node scripts/debug-connector.mjs [--url http://127.0.0.1:3876] [--json]
 *
 * Security:
 *   - Read-only (GET requests and local status checks only; never mutates tasks).
 *   - Never prints raw API tokens or Authorization headers.
 *   - Refuses to send Bearer tokens over non-loopback http:// URLs.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DEFAULT_URL = "http://127.0.0.1:3876";
const PLUGIN_ID = "superproductivity/widget";

function parseArgs(argv) {
  let apiUrl = process.env.SP_API_URL || DEFAULT_URL;
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      asJson = true;
    } else if (a === "--url" && argv[i + 1]) {
      apiUrl = argv[++i];
    } else if (a === "-h" || a === "--help") {
      console.log(
        "Usage: node scripts/debug-connector.mjs [--url http://127.0.0.1:3876] [--json]"
      );
      process.exit(0);
    }
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), asJson };
}

function isSafeForBearerToken(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

function sanitizeEndpoint(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "invalid";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "invalid";
  }
}

function readTokenFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const firstLine = raw.split(/\r?\n/)[0].trim().slice(0, 512);
    return firstLine || "";
  } catch {
    return "";
  }
}

function parseTomlStringValue(rawVal) {
  const val = rawVal.trim();
  if (!val) return "";
  if (val.startsWith('"')) {
    let out = "";
    for (let i = 1; i < val.length; i++) {
      const ch = val[i];
      if (ch === "\\" && i + 1 < val.length) {
        const next = val[++i];
        if (next === '"' || next === "\\") {
          out += next;
        } else if (next === "n") {
          out += "\n";
        } else if (next === "t") {
          out += "\t";
        } else {
          out += next;
        }
      } else if (ch === '"') {
        break;
      } else {
        out += ch;
      }
    }
    return out.trim().slice(0, 512);
  }
  if (val.startsWith("'")) {
    const end = val.indexOf("'", 1);
    const inner = end === -1 ? val.slice(1) : val.slice(1, end);
    return inner.trim().slice(0, 512);
  }
  const commentIdx = val.indexOf("#");
  const bare = commentIdx === -1 ? val : val.slice(0, commentIdx);
  return bare.trim().slice(0, 512);
}

function readNoctaliaSettingsToken(settingsPath) {
  let raw;
  try {
    raw = fs.readFileSync(settingsPath, "utf8");
  } catch {
    return "";
  }
  let inPluginSection = false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("[")) {
      const closeIdx = trimmed.indexOf("]");
      if (closeIdx > 1) {
        const header = trimmed.slice(1, closeIdx).trim().replace(/\s*\.\s*/g, ".");
        inPluginSection =
          header === 'plugin_settings."superproductivity/widget"' ||
          header === "plugin_settings.'superproductivity/widget'";
      } else {
        inPluginSection = false;
      }
      continue;
    }
    if (!inPluginSection) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === "api_token") {
      const tok = parseTomlStringValue(trimmed.slice(eqIdx + 1));
      if (tok) return tok;
    }
  }
  return "";
}

function resolveToken() {
  const envTok = (process.env.SP_API_TOKEN || "").trim().slice(0, 512);
  if (envTok) {
    return { token: envTok, source: "env", path: null };
  }

  const xdg = (process.env.XDG_CONFIG_HOME || "").trim();
  const configBase = xdg || path.join(os.homedir(), ".config");
  const xdgTokenPath = path.join(configBase, "superProductivity", "local-rest-api-token");
  const xdgTok = readTokenFile(xdgTokenPath);
  if (xdgTok) {
    return { token: xdgTok, source: "file", path: xdgTokenPath };
  }

  const flatpakTokenPath = path.join(
    os.homedir(),
    ".var",
    "app",
    "com.super_productivity.SuperProductivity",
    "config",
    "superProductivity",
    "local-rest-api-token"
  );
  const flatpakTok = readTokenFile(flatpakTokenPath);
  if (flatpakTok) {
    return { token: flatpakTok, source: "flatpak", path: flatpakTokenPath };
  }

  const stateHome = (process.env.XDG_STATE_HOME || "").trim() || path.join(os.homedir(), ".local", "state");
  const settingsPath = path.join(stateHome, "noctalia", "settings.toml");
  const noctaliaTok = readNoctaliaSettingsToken(settingsPath);
  if (noctaliaTok) {
    return { token: noctaliaTok, source: "noctalia_settings", path: settingsPath };
  }

  return { token: "", source: "missing", path: xdgTokenPath };
}

async function probeEndpoint(baseUrl, token, endpoint) {
  const started = Date.now();
  const headers = { Accept: "application/json" };
  if (token) {
    if (!isSafeForBearerToken(baseUrl)) {
      return {
        endpoint,
        ok: false,
        status: 0,
        ms: 0,
        bytes: 0,
        error: "Refused to send Bearer token over non-loopback HTTP",
      };
    }
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(5000),
    });
    const text = await res.text();
    const ms = Date.now() - started;
    let json = null;
    try {
      json = text.trim() ? JSON.parse(text) : null;
    } catch {
      // Non-JSON body
    }
    return {
      endpoint,
      ok: res.ok,
      status: res.status,
      ms,
      bytes: Buffer.byteLength(text, "utf8"),
      data: json,
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      endpoint,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      bytes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function unwrapArray(payload, key) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    if (Array.isArray(payload.data)) return payload.data;
    if (key && Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function unwrapObject(payload) {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (payload.data && typeof payload.data === "object") return payload.data;
    return payload;
  }
  return null;
}

function runCmd(bin, args) {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout: 5000 });
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: (res.stdout || "").trim(),
    stderr: (res.stderr || "").trim(),
  };
}

function checkNoctaliaRuntime() {
  const dataHome = (process.env.XDG_DATA_HOME || "").trim() || path.join(os.homedir(), ".local", "share");
  const linkPath = path.join(dataHome, "noctalia", "plugins", "superproductivity");
  let installTarget = null;
  try {
    installTarget = fs.realpathSync(linkPath);
  } catch {
    installTarget = null;
  }

  const lint = runCmd("noctalia", ["plugins", "lint", "."]);
  const msgStatus = runCmd("noctalia", ["msg", "status"]);
  const pluginsList = runCmd("noctalia", ["msg", "plugins", "list"]);
  const pluginLine = pluginsList.ok
    ? pluginsList.stdout
        .split(/\r?\n/)
        .find((l) => l.includes(PLUGIN_ID)) || null
    : null;

  const hyprLayers = runCmd("hyprctl", ["layers"]);
  const layers = [];
  if (hyprLayers.ok) {
    for (const line of hyprLayers.stdout.split(/\r?\n/)) {
      if (line.includes("superproductivity")) {
        layers.push(line.trim());
      }
    }
  }

  const cacheHome = (process.env.XDG_CACHE_HOME || "").trim() || path.join(os.homedir(), ".cache");
  const logPath = path.join(cacheHome, "noctalia", "noctalia.log");
  const recentErrors = [];
  try {
    const rawLog = fs.readFileSync(logPath, "utf8");
    const lines = rawLog.split(/\r?\n/).slice(-300);
    for (const line of lines) {
      if (line.includes("superproductivity") && /\[ERR\]|\[WRN\]|exceeded its CPU budget/i.test(line)) {
        recentErrors.push(line);
      }
    }
  } catch {
    // Log file unavailable
  }

  return {
    installPath: linkPath,
    installTarget,
    lintOk: lint.ok,
    lintOutput: lint.stdout || lint.stderr,
    noctaliaRunning: msgStatus.ok,
    pluginStatus: pluginLine,
    activeLayers: layers,
    recentLogErrors: recentErrors.slice(-10),
  };
}

function toKb(bytes) {
  return Number(((bytes || 0) / 1024).toFixed(1));
}

async function main() {
  const { apiUrl, asJson } = parseArgs(process.argv.slice(2));
  const endpoint = sanitizeEndpoint(apiUrl);
  const tok = resolveToken();

  const health = await probeEndpoint(apiUrl, "", "/health");
  const current = health.ok
    ? await probeEndpoint(apiUrl, tok.token, "/task-control/current")
    : { endpoint: "/task-control/current", ok: false, skipped: true, error: "Skipped (health failed)" };
  const tasksOpen = health.ok
    ? await probeEndpoint(apiUrl, tok.token, "/tasks")
    : { endpoint: "/tasks", ok: false, skipped: true, error: "Skipped (health failed)" };
  const tasksAll = health.ok
    ? await probeEndpoint(apiUrl, tok.token, "/tasks?includeDone=true")
    : { endpoint: "/tasks?includeDone=true", ok: false, skipped: true, error: "Skipped (health failed)" };
  const tags = health.ok
    ? await probeEndpoint(apiUrl, tok.token, "/tags")
    : { endpoint: "/tags", ok: false, skipped: true, error: "Skipped (health failed)" };

  const openTaskArr = tasksOpen.ok ? unwrapArray(tasksOpen.data, "tasks") : [];
  const allTaskArr = tasksAll.ok ? unwrapArray(tasksAll.data, "tasks") : [];
  const doneCount = allTaskArr.filter((t) => t && t.isDone === true).length;
  const scheduledCount = allTaskArr.filter((t) => t && !t.isDone && Number(t.dueWithTime) > 0).length;
  const tagArr = tags.ok ? unwrapArray(tags.data, "tags") : [];
  const activeObj = current.ok ? unwrapObject(current.data) : null;

  const noctalia = checkNoctaliaRuntime();

  const report = {
    timestamp: new Date().toISOString(),
    api: {
      endpoint,
      bearerSafe: isSafeForBearerToken(apiUrl),
      tokenSource: tok.source,
      tokenPresent: tok.token.length > 0,
      health: { ok: health.ok, status: health.status, ms: health.ms, error: health.error },
      current: {
        ok: current.ok,
        status: current.status || 0,
        ms: current.ms || 0,
        activeTaskId: activeObj && activeObj.id ? String(activeObj.id) : null,
        activeTaskTitle: activeObj && activeObj.title ? String(activeObj.title).slice(0, 60) : null,
        error: current.error || null,
      },
      tasksOpen: {
        ok: tasksOpen.ok,
        status: tasksOpen.status || 0,
        ms: tasksOpen.ms || 0,
        bytes: tasksOpen.bytes || 0,
        kb: toKb(tasksOpen.bytes),
        count: openTaskArr.length,
        error: tasksOpen.error || null,
      },
      tasks: {
        ok: tasksAll.ok,
        status: tasksAll.status || 0,
        ms: tasksAll.ms || 0,
        bytes: tasksAll.bytes || 0,
        kb: toKb(tasksAll.bytes),
        total: allTaskArr.length,
        open: allTaskArr.length - doneCount,
        done: doneCount,
        scheduledWithTime: scheduledCount,
        error: tasksAll.error || null,
      },
      tags: {
        ok: tags.ok,
        status: tags.status || 0,
        ms: tags.ms || 0,
        count: tagArr.length,
        error: tags.error || null,
      },
    },
    noctalia,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const badge = (ok) => (ok ? "PASS" : "FAIL");
  console.log("=== Super Productivity REST API Connector ===");
  console.log(`Endpoint:   ${report.api.endpoint} (bearerSafe=${report.api.bearerSafe})`);
  console.log(`Token:      ${report.api.tokenSource} (present=${report.api.tokenPresent})`);
  console.log(`[${badge(health.ok)}] GET /health                 status=${health.status} (${health.ms}ms)${health.error ? " — " + health.error : ""}`);
  console.log(`[${badge(current.ok)}] GET /task-control/current   status=${report.api.current.status} (${report.api.current.ms}ms) active=${report.api.current.activeTaskId || "none"}${report.api.current.error ? " — " + report.api.current.error : ""}`);
  console.log(
    `[${badge(tasksOpen.ok)}] GET /tasks                  status=${report.api.tasksOpen.status} (${report.api.tasksOpen.ms}ms, ${report.api.tasksOpen.kb.toFixed(1)} KB) count=${report.api.tasksOpen.count}${report.api.tasksOpen.error ? " — " + report.api.tasksOpen.error : ""}`
  );
  console.log(
    `[${badge(tasksAll.ok)}] GET /tasks?includeDone=true status=${report.api.tasks.status} (${report.api.tasks.ms}ms, ${report.api.tasks.kb.toFixed(1)} KB) total=${report.api.tasks.total} open=${report.api.tasks.open} done=${report.api.tasks.done} scheduled=${report.api.tasks.scheduledWithTime}${report.api.tasks.error ? " — " + report.api.tasks.error : ""}`
  );
  console.log(
    `      /tasks payload compare   open=${report.api.tasksOpen.kb.toFixed(1)} KB (${report.api.tasksOpen.count} tasks) vs includeDone=${report.api.tasks.kb.toFixed(1)} KB (${report.api.tasks.total} tasks)`
  );
  console.log(`[${badge(tags.ok)}] GET /tags                   status=${report.api.tags.status} (${report.api.tags.ms}ms) count=${report.api.tags.count}${report.api.tags.error ? " — " + report.api.tags.error : ""}`);

  console.log("\n=== Noctalia Plugin Runtime ===");
  console.log(`[${badge(noctalia.lintOk)}] noctalia plugins lint .     ${noctalia.lintOutput}`);
  console.log(`[${badge(Boolean(noctalia.installTarget))}] Plugin symlink              ${noctalia.installTarget || "missing"}`);
  console.log(`[${badge(noctalia.noctaliaRunning)}] Noctalia IPC                ${noctalia.pluginStatus || (noctalia.noctaliaRunning ? "plugin not listed" : "not running")}`);
  console.log(`Active layers (${noctalia.activeLayers.length}):`);
  for (const l of noctalia.activeLayers) {
    console.log(`  - ${l}`);
  }
  console.log(`Recent log errors (${noctalia.recentLogErrors.length}):`);
  for (const e of noctalia.recentLogErrors) {
    console.log(`  ! ${e}`);
  }
}

main().catch((err) => {
  console.error("Connector debug failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
