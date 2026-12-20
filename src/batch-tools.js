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
