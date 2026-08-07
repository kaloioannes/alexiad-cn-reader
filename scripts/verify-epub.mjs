import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const expected = "A37C45DEEB85076EF4EE2BD6A86F71F09C4C14A63B06050135C1CCA164F0DCE9";
const file = new URL("../public/book/alexiad.epub", import.meta.url);
const data = await readFile(file);
const actual = createHash("sha256").update(data).digest("hex").toUpperCase();

if (actual !== expected) {
  console.error(`EPUB integrity check failed.\nExpected: ${expected}\nActual:   ${actual}`);
  process.exit(1);
}

console.log(`EPUB integrity verified: ${actual} (${data.byteLength.toLocaleString("en-US")} bytes)`);
