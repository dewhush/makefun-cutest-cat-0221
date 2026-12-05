import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const outputDir: string = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const source: string = new URL("./entry.png", import.meta.url).pathname;

await mkdir(outputDir, { recursive: true });
await copyFile(source, join(outputDir, "entry.png"));
console.log(`copied entry.png -> ${join(outputDir, "entry.png")}`);
