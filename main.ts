import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES: number = 1048576;
const MAX_DIMENSION: number = 1024;
const PNG_SIGNATURE: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type Size = { width: number; height: number };
type Dimensions = Size & { format: "png" | "jpeg" };

function pngSize(buf: Buffer): Size {
  if (buf.length < 24) throw new Error("invalid PNG: file is too short to contain an IHDR chunk");
  if (buf.readUInt32BE(8) !== 13 || buf.toString("ascii", 12, 16) !== "IHDR")
    throw new Error("invalid PNG: missing IHDR chunk");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegSize(buf: Buffer): Size {
  let pos = 2;
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) throw new Error(`invalid JPEG: expected a marker at byte ${pos}`);
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (pos + 2 > buf.length) throw new Error("invalid JPEG: truncated segment");
    const length = buf.readUInt16BE(pos);
    if (length < 2) throw new Error("invalid JPEG: segment length is less than 2");
    if (pos + length > buf.length) throw new Error("invalid JPEG: truncated segment");
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 7) throw new Error("invalid JPEG: truncated SOF segment");
      return { height: buf.readUInt16BE(pos + 3), width: buf.readUInt16BE(pos + 5) };
    }
    pos += length;
  }
  throw new Error("invalid JPEG: no SOF0/SOF2 frame header found");
}

function assertPngComplete(buf: Buffer): void {
  let pos = 8;
  let lastType = "";
  while (pos < buf.length) {
    if (pos + 8 > buf.length) throw new Error(`invalid PNG: truncated chunk header at byte ${pos}`);
    const length = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const end = pos + 12 + length;
    if (end > buf.length) throw new Error(`invalid PNG: ${type} chunk at byte ${pos} is truncated`);
    pos = end;
    lastType = type;
    if (type === "IEND") break;
  }
  if (lastType !== "IEND") throw new Error("invalid PNG: missing IEND chunk at end of file");
  if (pos !== buf.length) throw new Error("invalid PNG: trailing bytes after IEND chunk");
}

function assertJpegComplete(buf: Buffer): void {
  if (buf.length < 2 || buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9)
    throw new Error("invalid JPEG: missing EOI marker (FF D9) at end of file");
}

function readDimensions(buf: Buffer): Dimensions {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return { ...pngSize(buf), format: "png" };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return { ...jpegSize(buf), format: "jpeg" };
  throw new Error("unsupported image format: expected a PNG or JPEG file");
}

const source: string = fileURLToPath(new URL("./entry.png", import.meta.url));
const outputDir: string = process.env.MAKEFUN_OUTPUT_DIR || "/output";

try {
  const destination: string = resolve(join(outputDir, "entry.png"));
  if (destination === source) throw new Error("output path resolves to the source file; refusing to overwrite entry.png");

  let bytes: Buffer;
  try {
    bytes = await readFile(source);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : undefined;
    throw new Error(code === "ENOENT" ? `source file not found: ${source}` : `cannot read source file ${source}: ${message}`);
  }

  if (bytes.length === 0) throw new Error(`source file is empty: ${source}`);
  if (bytes.length > MAX_BYTES) throw new Error(`source file is ${bytes.length} bytes, exceeding the ${MAX_BYTES}-byte limit`);

  const { width, height, format } = readDimensions(bytes);
  if (width <= 0 || height <= 0) throw new Error(`invalid dimensions ${width}x${height}: width and height must be greater than zero`);
  if (width > MAX_DIMENSION || height > MAX_DIMENSION)
    throw new Error(`image is ${width}x${height}, exceeding the ${MAX_DIMENSION}x${MAX_DIMENSION} limit`);
  if (format === "png") assertPngComplete(bytes);
  else assertJpegComplete(bytes);

  await mkdir(outputDir, { recursive: true });
  await writeFile(destination, bytes);
  console.log(`copied entry.png (${bytes.length} bytes, ${width}x${height}) to ${destination}`);
} catch (err) {
  console.error(`error: ${(err as Error).message}`);
  process.exitCode = 1;
}
