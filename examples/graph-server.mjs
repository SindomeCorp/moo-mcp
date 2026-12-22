// Run from the moo-mcp checkout with Node 22+ and the two graph settings.
// The example uses only the graph client. It never opens a MOO connection.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { graphConfig, graphTools } from "../src/code-graph.js";

const config = await graphConfig(process.env);
if (!config) throw new Error("Set MOO_CODE_GRAPH_URL and a graph key source.");

const graph = graphTools(config);
const validator = new AjvJsonSchemaValidator();
const schemas = new Map(graph.tools.map(tool => [tool.name, validator.getValidator(tool.inputSchema)]));
const server = new Server({ name: "moo-graph-example", version: "1.0.0" }, { capabilities: { tools: {} } });

function failure(text) {
  return { isError: true, content: [{ type: "text", text }] };
}

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: graph.tools }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const validate = schemas.get(request.params.name);
  if (!validate) return failure("Unknown graph tool.");
  if (!validate(request.params.arguments ?? {}).valid) return failure("Invalid graph tool arguments.");
  try {
    return await graph.callTool(request, extra);
  } catch (error) {
    return failure(error.message);
  }
});

await server.connect(new StdioServerTransport());
