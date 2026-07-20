import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("live clients mount the application root exactly once", async () => {
  for (const filename of ["admin.ts", "team.ts"]) {
    const source = await readFile(path.join(process.cwd(), "src", "client", filename), "utf8");
    const rootReplacements = source.match(/app\.innerHTML\s*=/g) ?? [];
    assert.equal(rootReplacements.length, 1, `${filename} must not replace the application root during polling`);
    assert.match(source, /function patch\(/);
    assert.match(source,/new EventSource\(/,`${filename} must receive live state through server-sent events`);
    assert.match(source, /setInterval\(/);
  }
});
