const assert = require("node:assert/strict");
const test = require("node:test");

const {
  ACTIVE_STATUSES,
  buildRemoteProgram,
  evaluatePayload,
  parseRemotePayload,
  quotePosix,
} = require("./anw-release-job-gate.cjs");

function payload(counts = {}) {
  return {
    ok: true,
    active: Object.fromEntries(
      Object.keys(ACTIVE_STATUSES).map((key) => [key, { count: counts[key] || 0, rows: [] }])
    ),
  };
}

test("passes only when every active-work group is empty", () => {
  assert.deepEqual(evaluatePayload(payload()), {
    clear: true,
    activeTotal: 0,
    counts: { aiJobs: 0, predefinedBulkRuns: 0, plotLabActions: 0 },
    reason: "no_active_work",
  });
});

test("blocks on each supported active-work group", () => {
  for (const key of Object.keys(ACTIVE_STATUSES)) {
    const result = evaluatePayload(payload({ [key]: 1 }));
    assert.equal(result.clear, false);
    assert.equal(result.activeTotal, 1);
    assert.equal(result.reason, "active_work_present");
  }
});

test("fails closed on malformed or failed payloads", () => {
  assert.equal(evaluatePayload(null).clear, false);
  assert.equal(evaluatePayload({ ok: false }).clear, false);
  assert.equal(evaluatePayload({ ok: true, active: {} }).clear, false);
});

test("parses the last JSON line after an SSH banner", () => {
  assert.deepEqual(parseRemotePayload(`banner\n${JSON.stringify(payload())}\n`), payload());
});

test("quotes remote paths and rejects newlines", () => {
  assert.equal(quotePosix("/tmp/writer's db"), "'/tmp/writer'\"'\"'s db'");
  assert.throws(() => quotePosix("/tmp/a\nb"), /newlines/);
});

test("remote program enforces readonly query mode and all gate statuses", () => {
  const program = buildRemoteProgram();
  assert.match(program, /readonly: true/);
  assert.match(program, /query_only = ON/);
  for (const statuses of Object.values(ACTIVE_STATUSES)) {
    for (const status of statuses) assert.match(program, new RegExp(`['\"]${status}['\"]`));
  }
});
