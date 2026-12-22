import { createVerbEditor } from "../src/verb-edit.js";
import { randomUUID } from "node:crypto";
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

  const editor = createVerbEditor({ config, mooSession });
  tools.push(...editor.tools);

  async function callTool({ params: { name, arguments: args } }) {
    if (editor.handles(name)) return editor.call(name, args);
    if (name === "compare_objects") checkComparisonOptions(args);
    const id = randomUUID();
    const command = commands[name];
    const payload = JSON.stringify({ ...args, id }).replace(/[\u007f-\uffff]/g,
      char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
    if (payload.length > 8192) throw new Error("Batch request exceeds 8192 characters.");
    await mooSession.ensureConnectedAndLoggedIn();
    let page;
    await mooSession.runCommandUntil(command + " " + payload, buffer => {
      let consumedChars = 0;
      for (const line of buffer.split("\n").slice(0, -1)) {
        consumedChars += line.length + 1;
        if (!line.startsWith(prefix)) continue;
        let packet;
        try { packet = JSON.parse(line.slice(prefix.length)); } catch { continue; }
        if (packet?.id !== id) continue;
        page = packet;
        return { done: true, consumedChars };
      }
      return { done: false };
    }, config.searchTimeoutMs);
    if (page?.id !== id) throw new Error("Missing batch inspection response.");
    if (!page.error) {
      if (name === "compare_objects") checkComparisonPage(page, args);
      else checkBatchPage(page, args);
    }
    delete page.id;
    return { isError: Boolean(page.error), content: [{ type: "text", text: JSON.stringify(page) }] };
  }

  return { tools, callTool };
}
