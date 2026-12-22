import fs from "node:fs";
import path from "node:path";

/**
 * pact-js merges new interactions into an existing pact file, so a renamed interaction or state would leave
 * its old twin behind. Every run starts from an empty pacts/ directory and writes the whole contract afresh.
 */
export default function setup(): void {
  const dir = path.resolve(process.cwd(), "pacts");
  fs.mkdirSync(dir, { recursive: true });
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith(".json")) fs.rmSync(path.join(dir, file));
  }
}
