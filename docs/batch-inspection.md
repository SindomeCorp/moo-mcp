# Batch inspection

Use the ToastStunt LLM Lab or combined profile with the [portable feature](https://github.com/SindomeCorp/toaststunt-llm-lab/blob/main/moo/install.moo). Check that `hello.operations` includes both tools. Each call sends one `@mcp` command using the attached programmer's permissions. No game-specific helpers are required.

Both `config/sindome.tools.json` and `config/sindome-compat.tools.json` include native batch inspection. They use the bot commands `@verb-data-batch` and `@object-data-batch`. The connector supplies a unique request ID and reads the matching newline-terminated `MOO-BATCH ` JSON reply.

## verb_data_batch

```json
{"targets":["$string_utils:trim","#123:look"],"start_line":1,"end_line":10}
```

Pass 1–20 strings in `targets`. Use a number or system reference followed by a colon and one verb name. For a WAIF definition use two colons. The portable feature uses the same resolved lookup as `verb-data`. Use single-verb inspection by slot for ambiguous definitions.

- `include_source` and `include_metadata` default to true. Set either to false for smaller results. Each successful row includes `data.source.line_count`. Source is returned once in `data.source.code_lines`.
- `start_line` and `end_line` select an inclusive one-based range. An out-of-range start returns an empty list.
- Only the native profile supports `include_vms`. Its default is true. Setting it to false removes history before line selection. Portable responses preserve stored comments.
- For editing, fetch the complete current source and its annotations using the single-verb tool. Partial results are for inspection.

## object_data_batch

```json
{"objects":["$thing","#123"],"properties":["name","description"],"include_ancestors":true,"include_verbs":true}
```

Pass 1–20 references in `objects`. Omit `properties` for just object summaries. Select up to 64 names. Set `include_values` to false for metadata only. Optional `include_ancestors`, `include_verbs` and `include_contents` default to false. Verb inventories are local. Use the one-based `verb_start` and `contents_start` to advance by up to 100 entries using each object's `next_verb_start` or `next_contents_start`. Zero indicates completion.

Each entry under `data.props` identifies the definition and effective value source where readable. Check `error` and `value_error` before comparing. Opaque or unavailable values cannot establish equality. Collections marked `encoding: "embedded-types"` use ToastStunt's typed JSON representation, including object and error suffixes and escaped string suffixes. System references and instance IDs in native summaries are specific to that core.

## Pages and errors

Pass `max_bytes` from 1024 to 49152 for the page budget, including space reserved for framing. Send the same request with `offset` set to the zero-based `next_offset` while `truncated` is true. The final page has `next_offset` of -1. A request including transport fields must fit in 8192 ASCII characters. Each page is a live read.

`requested` counts all targets. `successful` and `failed` count this page. Ordered `results` preserve the original zero-based `index`, including duplicates. Each row has `data` or an `error`. An `item_too_large` row identifies its target by index. Narrow the selection or increase the budget. An invalid request returns an MCP error. A missing target does not discard other results.
