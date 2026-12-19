import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeInspectionResult,
  parseInline,
  parseMarkdown,
} from "./inspection-response.ts";

const backendPayload = {
  status: "complete",
  title: "Ridge review",
  response: "## Summary\n\nNDVI **declined** slightly.",
  tools_used: [
    { name: "get_vegetation_2024", label: "2024 vegetation", available: true },
    { name: "get_landcover", label: "Land cover", available: false },
  ],
};

test("normalizes the actual backend response shape", () => {
  const result = normalizeInspectionResult(backendPayload);
  assert.ok(result);
  assert.equal(result.title, "Ridge review");
  assert.equal(result.response, backendPayload.response);
  assert.equal(result.tools_used.length, 2);
  assert.equal(result.tools_used[1].available, false);
  assert.deepEqual(result.evidence, []);
  assert.deepEqual(result.findings, []);
});

test("missing optional fields become safe empty arrays", () => {
  const result = normalizeInspectionResult({ response: "Only text." });
  assert.ok(result);
  assert.equal(result.tools_used.length, 0);
  assert.equal(result.evidence.length, 0);
  assert.equal(result.findings.length, 0);
  assert.equal(result.status, "complete");
});

test("accepts `analysis` as an alias and tolerates null collections", () => {
  const result = normalizeInspectionResult({
    analysis: "Analysis text",
    tools_used: null,
    evidence: null,
    findings: null,
  });
  assert.ok(result);
  assert.equal(result.response, "Analysis text");
  assert.equal(result.tools_used.length, 0);
});

test("normalizes optional evidence and findings", () => {
  const result = normalizeInspectionResult({
    ...backendPayload,
    evidence: { "Mean NDVI": 0.41, empty: null },
    findings: ["Decline in north", "", 7],
  });
  assert.ok(result);
  assert.deepEqual(result.evidence, [{ label: "Mean NDVI", value: "0.41" }]);
  assert.deepEqual(result.findings, ["Decline in north", "7"]);
});

test("rejects payloads without analysis text", () => {
  assert.equal(normalizeInspectionResult(null), null);
  assert.equal(normalizeInspectionResult([]), null);
  assert.equal(normalizeInspectionResult({ tools_used: [] }), null);
  assert.equal(normalizeInspectionResult({ response: "   " }), null);
});

test("drops malformed tool entries instead of throwing", () => {
  const result = normalizeInspectionResult({
    response: "x",
    tools_used: [null, 3, { label: "no name" }, { name: "get_landcover" }],
  });
  assert.ok(result);
  assert.deepEqual(result.tools_used, [
    { name: "get_landcover", label: "get_landcover", available: true },
  ]);
});

test("parses headings, lists, tables and paragraphs", () => {
  const blocks = parseMarkdown(
    "# Title\r\n\r\nLine one\nline two\n\n- a\n- b\n\n1. x\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n",
  );
  assert.deepEqual(blocks, [
    { type: "heading", level: 1, text: "Title" },
    { type: "paragraph", text: "Line one line two" },
    { type: "list", ordered: false, items: ["a", "b"] },
    { type: "list", ordered: true, items: ["x"] },
    { type: "table", header: ["A", "B"], rows: [["1", "2"]] },
  ]);
});

test("markdown parsing handles undefined and empty input", () => {
  assert.deepEqual(parseMarkdown(undefined), []);
  assert.deepEqual(parseMarkdown(""), []);
});

test("parses inline emphasis", () => {
  assert.deepEqual(parseInline("a **b** `c` d"), [
    { kind: "text", text: "a " },
    { kind: "strong", text: "b" },
    { kind: "text", text: " " },
    { kind: "code", text: "c" },
    { kind: "text", text: " d" },
  ]);
});
