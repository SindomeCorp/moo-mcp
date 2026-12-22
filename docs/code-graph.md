# Connect an MCP server to the MOO code graph

The graph is an optional read-only view of a completed MOO checkpoint. It helps find callers, inherited definitions and property changes before inspecting live code. Run the [graph host setup](https://github.com/SindomeCorp/moo-code-graph/blob/main/docs/graph-api.md) first. It includes systemd units, private key provisioning, an SSH tunnel and an nginx HTTPS example.

## Configure moo-mcp

Start with a working [moo-mcp configuration](../README.md#quick-start). The normal server logs in to the MOO even when the graph is enabled. Use [the standalone example](#use-another-mcp-server) to serve just the six snapshot tools without MOO credentials.

1. Install a private copy of the graph key readable by the **MCP process user**. Use a private directory with mode `0700` and key file with mode `0600`. Do not generate a second key on the client.
2. Add the two lines below to the existing `.env` in the MCP checkout, or supply them through the process manager. Use an absolute path. Replace the URL using the table below.
3. Restart the process. For stdio, restart the client that launches it. For shared HTTP, restart the daemon once, for example `sudo supervisorctl restart moo-mcp` for the [Supervisor setup](supervisor.md). Reconnect clients so they discover the new tools.

```ini
MOO_CODE_GRAPH_URL=http://127.0.0.1:18788
MOO_CODE_GRAPH_API_KEY_FILE=/home/mcp/.config/moo-graph/graph.key
```

| Connection from the MCP process | Base URL |
| --- | --- |
| Same machine and network namespace as graph API | `http://127.0.0.1:8788` |
| Local end of the example SSH forward | `http://127.0.0.1:18788` |
| Remote server with trusted TLS certificate | `https://graph.example.org` |

Omit `/v1` and `/mcp` from the base URL. A reverse proxy can mount the API below a path prefix. HTTP is accepted only on loopback. Credentials in URLs, query strings, fragments and redirects are rejected. The optional alternative `MOO_CODE_GRAPH_API_KEY` takes the 43-character key directly. Configure exactly one key source. Unset all three variables to disable graph access.

The same tools appear in every profile without any in-game commands or profile edits. Everyone connected to a shared MCP server can query the configured snapshot, including verb source lines. Restrict access accordingly. A graph request has a 15-second timeout. The client reads settings and the key at startup, then checks availability when you make a request. An unreachable graph can therefore appear in the tool list.

## Verify the connection

List tools from your MCP client, call `code_graph_status` with `{}` and check `snapshot.checkpoint_mtime`, `snapshot.parse_errors` and `counts.verbs`. Then test a known verb, property and object from your MOO. These examples assume a core symbol named `$service`.

| MCP tool | HTTP route | Example arguments |
| --- | --- | --- |
| `code_graph_status` | `GET /v1/status` | `{}` |
| `find_verb_callers` | `POST /v1/callers` | `{"target":"$service:ping","include_unresolved":true}` |
| `find_verb_dependencies` | `POST /v1/dependencies` | `{"target":"$service:run","include_source":true}` |
| `find_property_usage` | `POST /v1/property-usage` | `{"target":"$service.label","access":"read"}` |
| `find_verb_overrides` | `POST /v1/overrides` | `{"target":"$service:ping"}` |
| `find_object_references` | `POST /v1/refs` | `{"target":"$service","limit":5}` |

For a direct check outside MCP, set the URL and key path in the shell. This test keeps the key out of command arguments.

```bash
export MOO_CODE_GRAPH_URL=http://127.0.0.1:18788
export MOO_CODE_GRAPH_API_KEY_FILE="$HOME/.config/moo-graph/graph.key"
sed 's/^/Authorization: Bearer /' "$MOO_CODE_GRAPH_API_KEY_FILE" |
  curl -fsS -H @- "$MOO_CODE_GRAPH_URL/v1/status"
sed 's/^/Authorization: Bearer /' "$MOO_CODE_GRAPH_API_KEY_FILE" |
  curl -fsS -H @- -H 'Content-Type: application/json' \
    --data '{"target":"$service:ping","limit":5}' "$MOO_CODE_GRAPH_URL/v1/callers"
```

If curl works but the tools are missing, check the daemon's working directory, environment, service account and MCP client cache. For 401 check key copies and restart after rotation. For 404 check the API version, URL prefix and target spelling. A connection refusal points to the listener or SSH tunnel. The [operator guide](https://github.com/SindomeCorp/moo-code-graph/blob/main/docs/graph-api.md#monitor-the-services) covers logs, freshness and recovery.

## Use another MCP server

The [working JavaScript example](../examples/graph-server.mjs) registers all six tools using the MCP SDK, validates arguments and forwards cancellation to the HTTP client. Run the following in a fresh moo-mcp checkout with the two exported settings above. The example reads the process environment. It does not load a local `.env` automatically.

```bash
npm ci
node examples/graph-server.mjs
```

This is a stdio server. It waits for an MCP client on standard input. To use it from a client, configure that client to launch it. Adjust all paths for the account running the client.

```json
{
  "mcpServers": {
    "moo-graph": {
      "command": "/usr/bin/node",
      "args": ["/home/mcp/moo-mcp/examples/graph-server.mjs"],
      "env": {
        "MOO_CODE_GRAPH_URL": "http://127.0.0.1:18788",
        "MOO_CODE_GRAPH_API_KEY_FILE": "/home/mcp/.config/moo-graph/graph.key"
      }
    }
  }
}
```

To integrate with an existing Node server using SDK 1.x, reuse [the graph client](../src/code-graph.js) and the registration logic in the example. The client uses Node built-ins and fetch. Merge `graph.tools` into the existing list handler, route only names in `schemas` to the graph handler, and keep the server's existing transport. Preserve schema validation and error handling. The example's two handlers own the entire tool list when used alone.

### Implement the HTTP adapter in another language

Send `Authorization: Bearer <key>` on every request. Status uses GET with no body. Send the other tools' arguments as JSON with `Content-Type: application/json` and a maximum body of 4 KiB. Keep routes fixed and the endpoint and credential in server configuration. Reject redirects and never log the key.

- All POST requests require `target`. Accept a single string up to 256 characters without whitespace. All accept `include_source`, `limit` (1–100, default 25), `offset` (0–10,000,000) and `exported_at` (up to 64 characters).
- Callers and property usage also accept `include_unresolved`. These name-only leads have unknown receivers. Only property usage accepts `access` with `read`, `write` or `clear`. Omit the filter to receive all three.
- Every success includes `snapshot`. Query pages include `results`, `offset` and `next_offset`. Preserve the first `snapshot.exported_at` as `exported_at` on later requests. Stop when `next_offset` is null. On a snapshot conflict restart at offset zero.
- Error responses from the API contain an `error` message. Handle 400 for invalid arguments, 401 for credentials, 404 for an unknown route or target, 409 for ambiguity or a changed snapshot, 413 for oversized requests, 415 for unsupported content types and 503 for an unavailable snapshot. A proxy can return a different response format.
- Graph verb indexes are zero-based. Returned slots and source positions are one-based. Search results are static candidates. Confirm receiver identity, dynamic dispatch, property values and current code against the MOO before editing.

See the [graph API reference](https://github.com/SindomeCorp/moo-code-graph/blob/main/README.md#http-contract) for target syntax and coverage limits.
