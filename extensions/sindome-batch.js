import { createFixtureTools } from "../src/fixture-tools.js";
import { createVerbEditor } from "../src/verb-edit.js";
import { taggedCommand } from "../src/tagged-command.js";
import { batchDefinitions, checkBatchPage, checkComparisonOptions, checkComparisonPage } from "../src/batch-tools.js";

const prefix = "MOO-BATCH ";
const commands = {
  verb_data_batch: "@verb-data-batch",
  object_data_batch: "@object-data-batch",
  compare_objects: "@prop-diff-json"
};

export function createTools({ config, mooSession }) {
  const tools = batchDefinitions({ vms: true }).map(([name, description, properties, required]) => ({
    name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }
  }));

  const fixtures = createFixtureTools({ config, mooSession });
  const editor = createVerbEditor({ config, mooSession });
  tools.push(...editor.tools, ...fixtures.tools);

  async function callTool({ params: { name, arguments: args } }) {
    if (fixtures.handles(name)) return fixtures.call(name, args);
    if (editor.handles(name)) return editor.call(name, args);
    if (name === "compare_objects") checkComparisonOptions(args);
    await mooSession.ensureConnectedAndLoggedIn();
    const page = await taggedCommand(mooSession.runCommandUntil.bind(mooSession), config.searchTimeoutMs,
      commands[name], prefix, args);
    if (!page.error) {
      if (name === "compare_objects") checkComparisonPage(page, args);
      else checkBatchPage(page, args);
    }
    return { isError: Boolean(page.error), content: [{ type: "text", text: JSON.stringify(page) }] };
  }

  return { tools, callTool };
}
