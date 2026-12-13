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
import { fileURLToPath } from "node:url";

const DEFAULT_URL = "http://127.0.0.1:3876";
const PLUGIN_ID = "superproductivity/widget";
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const MAX_LOG_READ_BYTES = 256 * 1024;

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

export function validateApiUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s?#]/.test(trimmed)) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
  return trimmed.replace(/\/+$/, "");
}

function isSafeForBearerToken(rawUrl) {
  const clean = validateApiUrl(rawUrl);
  if (!clean) return false;
  const parsed = new URL(clean);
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

async function readBoundedResponseText(res, maxBytes) {
  const contentLength = Number(res.headers?.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, error: `HTTP response too large (> ${maxBytes} bytes)` };
  }
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, error: `HTTP response too large (> ${maxBytes} bytes)` };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const buf = Buffer.concat(chunks, total);
    return { ok: true, text: buf.toString("utf8"), bytes: total };
  }
  const text = await res.text();
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > maxBytes) {
    return { ok: false, error: `HTTP response too large (> ${maxBytes} bytes)` };
  }
  return { ok: true, text, bytes };
}

export async function probeEndpoint(baseUrl, token, endpoint, fetchImpl = fetch) {
  const started = Date.now();
  const cleanBase = validateApiUrl(baseUrl);
  if (!cleanBase) {
    return {
      endpoint,
      ok: false,
      status: 0,
      ms: 0,
      bytes: 0,
      error: "Invalid API URL (must be http:// or https:// without userinfo/query/fragment)",
    };
  }
  const headers = { Accept: "application/json" };
  if (token) {
    if (!isSafeForBearerToken(cleanBase)) {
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
    const res = await fetchImpl(`${cleanBase}${endpoint}`, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    const bodyResult = await readBoundedResponseText(res, MAX_RESPONSE_BYTES);
    const ms = Date.now() - started;
    if (!bodyResult.ok) {
      return {
        endpoint,
        ok: false,
        status: res.status,
        ms,
        bytes: 0,
        error: bodyResult.error,
      };
    }
    const text = bodyResult.text;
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
      bytes: bodyResult.bytes,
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

export function redactLogLine(line, activeToken = "") {
  let out = String(line ?? "");
  const tok = String(activeToken ?? "").trim();
  if (tok) {
    out = out.split(tok).join("[REDACTED]");
  }
  out = out.replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]");
  out = out.replace(/\bBasic\s+\S+/gi, "Basic [REDACTED]");
  out = out.replace(/\bX-API-Key\s*:\s*\S+/gi, "X-API-Key: [REDACTED]");
  out = out.replace(/\bSet-Cookie\s*:\s*[^\r\n|]+/gi, "Set-Cookie: [REDACTED]");
  out = out.replace(/\bCookie\s*:\s*[^\r\n|]+/gi, "Cookie: [REDACTED]");
  out = out.replace(/([?&](?:token|api_?key)=)[^&\s#]+/gi, "$1[REDACTED]");
  return out;
}

export function readRecentLogErrors(logPath, activeToken = "") {
  const recentErrors = [];
  let fd = null;
  try {
    fd = fs.openSync(logPath, "r");
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    if (size <= 0) return recentErrors;
    const readBytes = Math.min(size, MAX_LOG_READ_BYTES);
    const start = size - readBytes;
    const buf = Buffer.allocUnsafe(readBytes);
    const actual = fs.readSync(fd, buf, 0, readBytes, start);
    let rawLog = buf.subarray(0, actual).toString("utf8");
    if (start > 0) {
      const firstNl = rawLog.indexOf("\n");
      rawLog = firstNl === -1 ? "" : rawLog.slice(firstNl + 1);
    }
    const lines = rawLog.split(/\r?\n/).slice(-300);
    for (const line of lines) {
      if (line.includes("superproductivity") && /\[ERR\]|\[WRN\]|exceeded its CPU budget/i.test(line)) {
        recentErrors.push(redactLogLine(line, activeToken));
      }
    }
  } catch {
    // Log file unavailable
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
  return recentErrors.slice(-10);
}

function checkNoctaliaRuntime(activeToken = "") {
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
  const recentErrors = readRecentLogErrors(logPath, activeToken);

  return {
    installPath: linkPath,
    installTarget,
    lintOk: lint.ok,
    lintOutput: lint.stdout || lint.stderr,
    noctaliaRunning: msgStatus.ok,
    pluginStatus: pluginLine,
    activeLayers: layers,
    recentLogErrors: recentErrors,
  };
}

function toKb(bytes) {
  return Number(((bytes || 0) / 1024).toFixed(1));
}

async function main() {
  const { apiUrl: rawApiUrl, asJson } = parseArgs(process.argv.slice(2));
  const apiUrl = validateApiUrl(rawApiUrl);
  if (!apiUrl) {
    console.error("Invalid API URL: must be http:// or https:// without userinfo, query, fragment, or control characters");
    process.exit(1);
  }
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

  const noctalia = checkNoctaliaRuntime(tok.token);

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

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error("Connector debug failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
