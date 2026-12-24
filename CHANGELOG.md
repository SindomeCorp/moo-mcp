# Changelog

## Unreleased

### Added

- `object-history-json` reads paged object lifecycle events through the existing Sindome extension. It requires the native bot command.

- Eight [fixture tools](docs/fixtures.md) manage creation, inspection, registration, extensions and cleanup on the native DEV bot and the portable Lab feature. Inspection, batch and fixture requests share a correlated response reader.

- Added [structured verb editing](docs/verb-editing.md) to the Sindome, compatibility, Lab and combined profiles. `prepare_verb_edit` reads a live revision and optionally previews a diff. `save_verb_edit` checks for changes, supports creation through `@verb`, drives native `@program` and verifies readback. The session holds the queue throughout the dialog and retires interrupted connections without replaying writes.

- Added `find_impact` for verbs and properties and `find_verb_path` for candidate call chains. All searches accept optional `context_lines`. Use `code_graph_status` to check version, freshness and `pass()` coverage. Earlier graph servers keep their original tools and report an upgrade hint for unsupported requests.

- Added [graph deployment and client examples](docs/code-graph.md), including a runnable JavaScript MCP server for all eight graph queries without a MOO login.
- Added `find_property_usage` and `find_verb_overrides` to every graph-enabled profile. Update the graph API first. Both use the existing SQLite snapshot and connection settings.
- Optional [remote SQLite graph queries](README.md#optional-remote-code-graph) for status, callers, dependencies and object references. Configure an endpoint and graph API key with any profile.
- `compare_objects` compares a pair of objects or one object with its primary parent. It reports inherited overrides, missing properties and unknown values. You can filter equal values, include permissions and owners, or omit values.
- `verb_data_batch` and `object_data_batch` inspect up to 20 targets per request. Select source ranges, property names or local inventories, then follow page offsets for larger results. A failed target leaves the other results available.
- All three tools ship in the existing Sindome, Sindome compatibility, ToastStunt LLM Lab and combined profiles. See [inspection arguments and examples](docs/batch-inspection.md).

### Fixed

- Keep warnings received before the VMS note prompt. Check trailing wildcard aliases before creating or selecting a verb.
- Treat conflicting cleanup results, blocker lists or remaining counts as uncertain outcomes.

- The Sindome compatibility profile accepts both current and legacy `cored_json` replies, including searches with no results.
- The [Supervisor guide](docs/supervisor.md) explains how to keep machine-specific paths in a separate configuration. Git ignores `moo-mcp.local.conf`.

### Upgrade

Restart the MCP process after updating. The native Sindome profiles require the corresponding bot commands. The lab and combined profiles require an updated [portable MOO feature](https://github.com/SindomeCorp/toaststunt-llm-lab#upgrade-an-existing-feature). Use `hello` to check its installed operations.

## [1.0.0](https://github.com/SindomeCorp/moo-mcp/tree/v1.0.0) — 2026-12-19

- Released the MCP server under the MIT license with stdio and shared loopback HTTP support.
- Included the basic command and eval tools, composable profiles, the Sindome compatibility profile and wildcard searches for Sindome definitions.
