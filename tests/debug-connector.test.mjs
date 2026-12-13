import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import * as DebugConnector from "../scripts/debug-connector.mjs";

test("NSP-01: validateApiUrl accepts clean http/https origins and rejects non-http, userinfo, query, fragment, and control chars", () => {
  assert.equal(typeof DebugConnector.validateApiUrl, "function");
  assert.equal(DebugConnector.validateApiUrl("http://127.0.0.1:3876/"), "http://127.0.0.1:3876");
  assert.equal(DebugConnector.validateApiUrl("https://sp.example.com/api/"), "https://sp.example.com/api");

  for (const bad of [
    "",
    "file:///etc/passwd",
    "ftp://127.0.0.1:3876",
    "http://user:pass@127.0.0.1:3876",
    "http://127.0.0.1:3876/?token=abc",
    "http://127.0.0.1:3876/#frag",
    "http://127.0.0.1:3876/\r\nX-Injected: 1",
    "not-a-url",
  ]) {
    assert.equal(DebugConnector.validateApiUrl(bad), "", `must reject ${JSON.stringify(bad)}`);
  }
});

test("NSP-01: probeEndpoint rejects invalid URLs, enforces redirect:'error', and caps response body at 4 MB", async () => {
  assert.equal(typeof DebugConnector.probeEndpoint, "function");
  assert.equal(DebugConnector.MAX_RESPONSE_BYTES, 4 * 1024 * 1024);

  let called = false;
  const badRes = await DebugConnector.probeEndpoint("file:///etc/passwd", "", "/health", async () => {
    called = true;
    throw new Error("should not be called");
  });
  assert.equal(badRes.ok, false);
  assert.equal(called, false, "invalid URL must fail closed before fetch");

  let capturedOpts = null;
  const okRes = await DebugConnector.probeEndpoint("http://127.0.0.1:3876", "", "/health", async (_url, opts) => {
    capturedOpts = opts;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  assert.equal(okRes.ok, true);
  assert.equal(capturedOpts?.redirect, "error", "fetch must enforce redirect: 'error'");

  const oversizedChunk = new Uint8Array(1024 * 1024);
  const oversizedStream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 5; i++) {
        controller.enqueue(oversizedChunk);
      }
      controller.close();
    },
  });
  const bigRes = await DebugConnector.probeEndpoint("http://127.0.0.1:3876", "", "/tasks", async () => {
    return new Response(oversizedStream, { status: 200 });
  });
  assert.equal(bigRes.ok, false);
  assert.match(bigRes.error || "", /too large/i);
});

test("NSP-02: readRecentLogErrors bounds log reads to tail and redacts secrets/tokens", () => {
  assert.equal(typeof DebugConnector.readRecentLogErrors, "function");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nsp-log-test-"));
  const logPath = path.join(tmpDir, "noctalia.log");
  try {
    const activeToken = "tok_live_secret_987654";
    const earlyLine = "[ERR] superproductivity early-line-before-tail\n";
    const padding = "x".repeat(300 * 1024) + "\n";
    const secretLine =
      `[ERR] superproductivity auth failed: ${activeToken} Bearer btok_123 Basic dXNlcjpwYXNz X-API-Key: k_999 | Cookie: sid=c_111; session=c_222 | https://host/api?token=qt_222&api_key=qk_333\n`;
    fs.writeFileSync(logPath, earlyLine + padding + secretLine, "utf8");

    const lines = DebugConnector.readRecentLogErrors(logPath, activeToken);
    assert.equal(lines.length, 1, "must read only bounded tail and skip early lines beyond tail cap");
    const out = lines[0];
    for (const leaked of [activeToken, "btok_123", "dXNlcjpwYXNz", "k_999", "c_111", "c_222", "qt_222", "qk_333"]) {
      assert.equal(out.includes(leaked), false, `log line must redact ${leaked}, got: ${out}`);
    }
    assert.ok(out.includes("[REDACTED]"), "expected [REDACTED] marker in log output");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("NSP-01: CLI exits non-zero on invalid --url scheme", () => {
  const scriptPath = path.resolve("scripts/debug-connector.mjs");
  const res = spawnSync(process.execPath, [scriptPath, "--url", "file:///etc/passwd", "--json"], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.notEqual(res.status, 0, "CLI must fail closed on non-http(s) --url");
});
