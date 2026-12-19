export type InspectionTool = {
  name: string;
  label: string;
  available: boolean;
};

export type InspectionEvidenceItem = {
  label: string;
  value: string;
};

/**
 * Normalized inspection result. Mirrors the backend contract
 * (`status`, `title`, `response`, `tools_used`) and tolerates the optional
 * `analysis`, `evidence` and `findings` fields. Every collection is always an
 * array so the UI never dereferences `undefined`.
 */
export type InspectionResult = {
  status: string;
  title: string;
  response: string;
  tools_used: InspectionTool[];
  evidence: InspectionEvidenceItem[];
  findings: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function normalizeTools(value: unknown): InspectionTool[] {
  if (!Array.isArray(value)) return [];
  const tools: InspectionTool[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = text(item.name);
    if (!name) continue;
    tools.push({
      name,
      label: text(item.label) || name,
      available: item.available !== false,
    });
  }
  return tools;
}

function normalizeEvidence(value: unknown): InspectionEvidenceItem[] {
  const items: InspectionEvidenceItem[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isRecord(item)) continue;
      const label = text(item.label) || text(item.name);
      const itemValue = text(item.value);
      if (label && itemValue) items.push({ label, value: itemValue });
    }
  } else if (isRecord(value)) {
    for (const [label, itemValue] of Object.entries(value)) {
      const formatted = text(itemValue);
      if (formatted) items.push({ label, value: formatted });
    }
  }
  return items;
}

function normalizeFindings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(text).filter(Boolean);
}

/**
 * Validates and normalizes an inspection payload. Returns `null` when the
 * payload carries no usable analysis text.
 */
export function normalizeInspectionResult(
  payload: unknown,
): InspectionResult | null {
  if (!isRecord(payload)) return null;

  const response = text(payload.response) || text(payload.analysis);
  if (!response) return null;

  return {
    status: text(payload.status) || "complete",
    title: text(payload.title),
    response,
    tools_used: normalizeTools(payload.tools_used),
    evidence: normalizeEvidence(payload.evidence),
    findings: normalizeFindings(payload.findings),
  };
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "rule" };

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

const tableDivider = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Parses the Markdown subset VERA's analyses use into renderable blocks. */
export function parseMarkdown(
  source: string | null | undefined,
): MarkdownBlock[] {
  const lines = (source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];

  function flushParagraph() {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ") });
      paragraph = [];
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: "heading",
        level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4,
        text: heading[2],
      });
      continue;
    }

    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: "rule" });
      continue;
    }

    if (
      trimmed.includes("|") &&
      index + 1 < lines.length &&
      lines[index + 1].includes("-") &&
      tableDivider.test(lines[index + 1])
    ) {
      flushParagraph();
      const header = splitTableRow(trimmed);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().includes("|")) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "table", header, rows });
      continue;
    }

    const listItem = /^(?:([-*+])|(\d+)[.)])\s+(.+)$/.exec(trimmed);
    if (listItem) {
      flushParagraph();
      const ordered = Boolean(listItem[2]);
      const previous = blocks[blocks.length - 1];
      if (previous?.type === "list" && previous.ordered === ordered) {
        previous.items.push(listItem[3]);
      } else {
        blocks.push({ type: "list", ordered, items: [listItem[3]] });
      }
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  return blocks;
}

export type InlineSegment = {
  kind: "text" | "strong" | "em" | "code";
  text: string;
};

/** Splits inline Markdown (bold, italic, code) into typed segments. */
export function parseInline(source: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;

  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) {
      segments.push({ kind: "text", text: source.slice(last, start) });
    }
    const token = match[0];
    if (token.startsWith("**") || token.startsWith("__")) {
      segments.push({ kind: "strong", text: token.slice(2, -2) });
    } else if (token.startsWith("`")) {
      segments.push({ kind: "code", text: token.slice(1, -1) });
    } else {
      segments.push({ kind: "em", text: token.slice(1, -1) });
    }
    last = start + token.length;
  }

  if (last < source.length) {
    segments.push({ kind: "text", text: source.slice(last) });
  }
  return segments;
}
