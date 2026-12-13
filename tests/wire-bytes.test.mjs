import test from "node:test";
import assert from "node:assert/strict";
import { runWireBenchmark } from "../scripts/bench-wire-bytes.mjs";

test("Wire-Byte Benchmark: produces deterministic HTTP/1.1 sent/received byte totals across all scenarios", () => {
  const report = runWireBenchmark();
  assert.ok(Array.isArray(report.scenarios) && report.scenarios.length === 4, "expected 4 benchmark scenarios");

  const names = report.scenarios.map((s) => s.name);
  assert.deepEqual(names, ["active_5min", "idle_5min", "mutation_burst", "compact_workspace"]);

  for (const s of report.scenarios) {
    assert.ok(s.requests > 0, `${s.name}: expected >0 requests`);
    assert.ok(s.sentBytes > 0, `${s.name}: expected >0 sentBytes`);
    assert.ok(s.receivedBytes > 0, `${s.name}: expected >0 receivedBytes`);
    assert.equal(s.totalBytes, s.sentBytes + s.receivedBytes, `${s.name}: totalBytes must equal sent + received`);
  }

  assert.equal(
    report.totals.totalBytes,
    report.scenarios.reduce((acc, s) => acc + s.totalBytes, 0),
    "grand totalBytes must equal sum of scenario totals"
  );
});
