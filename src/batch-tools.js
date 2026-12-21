const flag = { type: "boolean" };
const start = { type: "integer", minimum: 1, maximum: 1000000 };
const names = (count, length) => ({
  type: "array", maxItems: count,
  items: { type: "string", minLength: 1, maxLength: length, pattern: "^[^\\x00-\\x1f\\x7f]+$" }
});
const targets = { ...names(20, 256), minItems: 1 };
const page = {
  offset: { type: "integer", minimum: 0, maximum: 19, description: "Zero-based next_offset from a previous page." },
  max_bytes: { type: "integer", minimum: 1024, maximum: 49152 }
};

export function batchDefinitions({ vms = false } = {}) {
  return [
    ["compare_objects", "Compare two objects or one object with its primary parent. Omit properties for all definitions. Unknown values stay visible. Resume with next_offset while truncated.", {
      objects: { type: "array", minItems: 1, maxItems: 2, items: {
        type: "string", maxLength: 256, pattern: "^(?:#[0-9]{1,10}|[$][A-Za-z_][A-Za-z_0-9]*)$"
      } },
      properties: { ...names(64, 128), minItems: 1 },
      differences_only: { ...flag, description: "Defaults to true. Set false to include matching properties." },
      ignore_same_value: { ...flag, description: "Hide equal-valued overrides and metadata-only changes. Requires differences_only=true (default)." },
      include_metadata: { ...flag, description: "Include owners and permissions and compare them unless ignoring equal values." },
      include_values: { ...flag, description: "Defaults to true. Set false to omit values from the response." },
      offset: { type: "integer", minimum: 0 }, max_bytes: page.max_bytes
    }, ["objects"]],
    ["verb_data_batch", "Read 1–20 object:verb or object::verb targets in order. Source ranges are one-based and inclusive. Partial results are for inspection only.", {
      targets, ...page, include_source: flag, include_metadata: flag,
      ...(vms ? { include_vms: flag } : {}), start_line: start, end_line: start
    }, ["targets"]],
    ["object_data_batch", "Inspect 1–20 numbered or $system objects and up to 64 named properties. Request optional local verb and contents pages.", {
      objects: targets, ...page, properties: names(64, 128), include_values: flag,
      include_ancestors: flag, include_verbs: flag, include_contents: flag,
      verb_start: start, contents_start: start
    }, ["objects"]]
  ];
}

export function checkBatchPage(page, args) {
  const targets = args.targets ?? args.objects;
  const rows = page?.results;
  const offset = args.offset ?? 0;
  const invalid = () => { throw new Error("Invalid batch inspection response."); };
  if (!Array.isArray(rows) || !rows.length || page.offset !== offset ||
      page.requested !== targets.length || offset + rows.length > targets.length) invalid();
  let failed = 0;
  for (const [i, row] of rows.entries()) {
    if (row?.index !== offset + i || (row.target !== targets[offset + i] &&
        !(row.error === "item_too_large" && row.target === undefined))) invalid();
    if (typeof row.error === "string") failed++;
    else if (!row.data || typeof row.data !== "object" || Array.isArray(row.data)) invalid();
  }
  const next = offset + rows.length;
  if (page.successful !== rows.length - failed || page.failed !== failed ||
      page.truncated !== (next < targets.length) ||
      page.next_offset !== (page.truncated ? next : -1)) invalid();
}

export function checkComparisonOptions(args) {
  if (args.ignore_same_value && args.differences_only === false) {
    throw new Error("Use differences_only=true with ignore_same_value.");
  }
}

const reference = value => typeof value === "string" && /^#[0-9]+$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function checkComparisonPage(page, args) {
  const invalid = () => { throw new Error("Invalid object comparison response."); };
  const offset = args.offset ?? 0;
  if (!reference(page?.first) || !reference(page.second) || page.offset !== offset ||
      !Array.isArray(page.results) || ![page.compared, page.different, page.unknown, page.total]
        .every(n => Number.isSafeInteger(n) && n >= 0)) invalid();
  const changed = page.different + page.unknown;
  const next = offset + page.results.length;
  if (changed > page.compared || page.total !== (args.differences_only === false ? page.compared : changed) ||
      next > page.total || (!page.results.length && page.total !== 0) ||
      page.truncated !== (next < page.total) || page.next_offset !== (page.truncated ? next : -1)) invalid();
  const seen = new Set();
  for (const [i, row] of page.results.entries()) {
    if (!Array.isArray(row?.changes) || row.changes.some(c => typeof c !== "string") ||
        (!row.changes.length && args.differences_only !== false)) invalid();
    if (row.error === "item_too_large" && row.name === undefined && row.index === offset + i) continue;
    if (typeof row.name !== "string" || !row.name || seen.has(row.name)) invalid();
    seen.add(row.name);
    if (row.error === "item_too_large") continue;
    if (row.error !== undefined || !object(row.first) || !object(row.second)) invalid();
  }
}
