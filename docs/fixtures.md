# Disposable test fixtures

Use these tools on a development MOO to manage a named group of objects across requests. The MOO owns the registry and expiration tasks. Closing a client leaves the fixture available to the same MOO account. Shared MCP clients use the same account, so select your own run by its returned ID.

## Choose the backend

| Profile | Required server support |
| --- | --- |
| Sindome, Sindome compatibility | DEV programmer bot with `@fixture-json` enabled. The MOO enforces access and environment checks. |
| ToastStunt LLM Lab, combined | Updated [Lab feature](https://github.com/SindomeCorp/toaststunt-llm-lab#disposable-fixtures). Call `hello` and check for `create_fixture` in `operations`. Feature eval can remain disabled. |

Restart the MCP process and reconnect the client after updating. The basic profile stays unchanged. No graph connection or extra MCP setting is needed. Start with `list_fixtures` and `{}`. If unavailable or denied, verify the development connection, server installation and programmer permissions before writing.

## Example session

Call `create_fixture` with the following JSON in a stock Lab. Use a room generic that accepts the item on your server. A fixture name must be unique among active groups.

```json
{
  "name": "inventory-check",
  "ttl_minutes": 30,
  "objects": [
    {"id":"room","parent":"$room"},
    {"id":"item","parent":"$thing","name":"sample","aliases":["sample"],"location":"room"}
  ]
}
```

Use the returned `fixture_id` in the remaining calls. Replace `fixture-7` below. An empty initial fixture is also valid. When members are created, `objects` maps local IDs to numbered MOO references.

| Tool | Example arguments | Effect |
| --- | --- | --- |
| `add_fixture_objects` | `{"fixture_id":"fixture-7","objects":[{"id":"second","parent":"$thing","location":"room"}]}` | Allocate and initialize new members. |
| `inspect_fixture` | `{"fixture_id":"fixture-7","include_properties":["name","aliases"]}` | Check live identity, location, contents, property values and cleanup eligibility. |
| `extend_fixture` | `{"fixture_id":"fixture-7","ttl_minutes":15}` | Add time, up to 24 hours from now. |
| `cleanup_fixture` | `{"fixture_id":"fixture-7","preview":true}` | Project outcomes without recycling members. |
| `cleanup_fixture` | `{"fixture_id":"fixture-7","preview":false}` | Recheck and recycle eligible members, contained items first. Omitting `preview` also performs cleanup. |
| `list_fixtures` | `{"history":true}` | Check that the ID is gone and see recent completion reports. |

**Registration authorizes recycling**, including on expiry. Only use `register_fixture_objects` with a verified disposable instance owned by this programmer, for example `{"fixture_id":"fixture-7","objects":[{"id":"extra","object":"#123"}]}`. Replace the example reference. `untrack_fixture_object` with `{"fixture_id":"fixture-7","member":"extra"}` leaves the object in place and makes you responsible for it.

## Inputs and recovery

- Names and member IDs start with a letter, followed by letters, digits, underscores or hyphens. Maximum lengths are 48 and 40. Names like `fixture-7` are reserved. Creation accepts a description up to 240 characters. The default lifetime is 60 minutes. Use 1–1440 minutes per request.
- Each new member needs `id` and `parent`. Optional `location` identifies another member, including a later allocation in this request. A parent can be a system reference or an object number. Parent permissions, initialization callbacks and ordinary quotas apply.
- Use `properties` to set existing writable properties of new members. Use `{"ref":"room"}` to reference another member or `{"object":"$thing"}` for an external reference. These single-key maps are reserved inside property values. Strings remain strings. Avoid nulls, control characters and values nested beyond 12 levels. Server identity, permissions and accounting fields are reserved.
- Allow up to 50 members and 10 active groups per owner, subject to server limits. Requests, including the envelope, must fit 8,192 characters after escaping. Inspect up to 12 properties at a time. Verify per-member status, property errors and any embedded type markers.
- On a failed addition check `rollback` and remaining members. After an uncertain write, list and inspect before retrying. A request ID correlates the reply and does not deduplicate writes. Cleanup can succeed partially. Check `blocked`, `remaining` and the per-member `results`. Resolve unrelated contents, changed identities and other blockers before retrying. Avoid force-recycling by number. Verify external callback effects separately.
- The native transport uses `@fixture-json` and a correlated `MOO-FIXTURE` response. Portable calls use the MCP tool name as the `@mcp` operation. Both use the existing serialized session, timeout and logging policy. No tool runs arbitrary test commands.
