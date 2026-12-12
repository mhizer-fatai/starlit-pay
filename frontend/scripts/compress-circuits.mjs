// Runs after `vite build`. Netlify sends the circuit files uncompressed
// (they are application/octet-stream), so a first private payment downloaded
// about 19 MB. This writes brotli copies to dist/zk/spp/dist/circuits-br/;
// public/_headers serves them with "Content-Encoding: br" and the browser
// unpacks them, so the bytes the app checks against circuits.lock.json are
// unchanged.

import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const DIST = fileURLToPath(new URL("../dist/zk/spp/dist/", import.meta.url));
const SOURCE = join(DIST, "circuits");
const TARGET = join(DIST, "circuits-br");

/** The only files the prover fetches from its circuits address. */
const CIRCUIT_FILE = /(\.r1cs|\.graph\.bin|_proving_key\.bin)$/;

function compress(bytes) {
  return brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });
}

const names = (await readdir(SOURCE)).filter((name) => CIRCUIT_FILE.test(name));
if (names.length === 0) throw new Error(`No circuit files found in ${SOURCE}`);

await mkdir(TARGET, { recursive: true });
let before = 0;
let after = 0;
for (const name of names) {
  const bytes = await readFile(join(SOURCE, name));
  const packed = compress(bytes);
  await writeFile(join(TARGET, name), packed);
  before += bytes.length;
  after += packed.length;
}
const mb = (n) => (n / 1e6).toFixed(1);
console.log(`Compressed ${names.length} circuit files: ${mb(before)} MB -> ${mb(after)} MB`);
