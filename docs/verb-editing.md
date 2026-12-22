# Structured verb editing

The Sindome, Sindome compatibility, ToastStunt LLM Lab and combined profiles expose `prepare_verb_edit` and `save_verb_edit`. Restart the MCP process after updating it. No graph, new MOO verbs or extra login are required. Use a trusted development account with source access. The responses include full source.

| Profile | Live reads | Write path |
| --- | --- | --- |
| Sindome and Sindome compatibility | `@verbs-json` and `@verb-data` | Sindome `@verb` and `@program` with the VMS note prompt |
| ToastStunt LLM Lab and combined | The attached v1 `@mcp` feature's `verbs-json` and local `verb-data` | Stock ToastCore `@verb` and `@program` |

Choose a Sindome profile for Sindome VMS. The combined profile expects stock editor prompts even when bug tools are installed. Custom editors and other prompt formats need their own integration.

## Edit an existing verb

1. Call `prepare_verb_edit` with `{"target":"#123:sample"}`. Use your own numbered object or a system reference such as `$thing`. Use a single unambiguous local name. Check the actual definer for inherited verbs. The tool rejects overloads. Keep the complete `before` snapshot for recovery. The original lines are `before.body` followed by `before.footer`.
2. Optionally call `prepare_verb_edit` again with the proposed complete body. Review the revision and diff. The diff describes one replacement range with a one-based `start_line`, `removed` and `added`. A preview performs live reads only. Compilation and write permissions are checked by the native commands during save.

```json
{"target":"#123:sample","body":["if (args)","  return args[1];","endif","return 0;"]}
```

3. Call `save_verb_edit` with the revision from the snapshot you used to write the body. Replace the example revision below with the full `before.revision`. A separate preview is optional.

```json
{
  "target": "#123:sample",
  "revision": "sha256:<64 hex digits>",
  "body": ["if (args)", "  return args[1];", "endif", "return 0;"],
  "note": "Return the first argument when provided"
}
```

Use one nonblank source line per string, with spaces for indentation. Omit input terminators, line numbers and generated annotations. The connector quotes editor escapes on upload. Use a plain single-line note without surrounding whitespace, double quotes or backslashes. Start it with a word.

## Create a verb

Pass `create_args` on **both** calls, using the same three argument specifications. For example, call `prepare_verb_edit` with the following input.

```json
{"target":"#123:sample","create_args":["this","none","this"]}
```

Use its revision with `save_verb_edit`.

```json
{
  "target": "#123:sample",
  "create_args": ["this","none","this"],
  "revision": "sha256:<64 hex digits>",
  "body": ["return 42;"],
  "note": "Create sample helper"
}
```

Direct and indirect object arguments accept `this`, `any` or `none`. Use `none`, `any` or a standard single-word preposition in the middle. Creation checks **local** absence, so review inherited behavior before adding an override. The MOO chooses ownership and permissions, applies quota checks and registers the verb as usual. The tool reads the new slot before programming it. Inspect `stub.metadata` and `after.metadata`. There is no implicit delete or migration.

## Review the result

- `ready` and `preview` are read-only. `unchanged` skips programming. `conflict` means the revision changed. Reconcile your changes with the current source.
- `saved` means immediate readback matched. Use `after.revision` for the next edit. Check the caller and behavior before a separate migration submission.
- `rejected` includes validation, permission or compiler failures. Check `error` and `diagnostics`. If the initial compile fails after creation, `created_stub` identifies the empty verb. Read it again **without** `create_args` and repair it as an edit.
- `saved_warning`, `saved_unverified` and `unknown` require inspection before doing anything else. The write may already have succeeded. Compiler formatting changes can cause a strict source mismatch. Check the actual body, metadata, annotations and any export warnings. Never replay a timed-out save automatically. To undo a verified change, prepare a fresh edit using the old body and a new explanatory note.

## What the MOO controls

The connector rereads source and metadata before saving and holds one command queue slot through readback. The revision covers the destination, login, resolved object, local metadata and complete source, or the intended new definition. Other connections can still change the MOO between the check and compilation. Coordinate concurrent work on the same verb. The revision check does not lock the verb on the server.

The tool waits for the target and editor prompt before sending source. Only Sindome receives a separate note, after its VMS prompt. The normal programming path handles player permissions, edit logging, compiler diagnostics, VMS, export and post-save actions according to the core's settings. The tool preserves the live footer and checks the prior notes, new note, version change, attribution, body and metadata. Missing or conflicting annotations on a programmed verb stop the edit. Empty stubs have no prior history. Stock ToastCore has no Sindome VMS. Its receipt includes the supplied note and `vms: false`. The note is never issued as a separate game command there.
