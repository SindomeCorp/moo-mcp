import { randomUUID } from "node:crypto";

// Consume only a complete line for this request, leaving later frames in the queue.
export async function taggedCommand(exchange, timeout, command, prefix, args) {
  const id = randomUUID();
  const payload = JSON.stringify({ ...args, id }).replace(/[\u007f-\uffff]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (payload.length > 8192) throw new RangeError("Request exceeds 8192 characters.");
  let packet;
  await exchange(command + " " + payload, buffer => {
    let consumedChars = 0;
    for (const line of buffer.split("\n").slice(0, -1)) {
      consumedChars += line.length + 1;
      if (!line.startsWith(prefix)) continue;
      let candidate;
      try { candidate = JSON.parse(line.slice(prefix.length)); } catch { continue; }
      if (candidate?.id !== id) continue;
      packet = candidate;
      return { done: true, consumedChars };
    }
    return { done: false };
  }, timeout);
  if (!packet) throw new Error("Missing response from " + command + ".");
  delete packet.id;
  return packet;
}
