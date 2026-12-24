// Renders icon.svg into the icons that phones, search engines and logo directories use, for the site and the docs.
// Run `bun run icons` after changing it.
import sharp from "sharp";

const svg = await Bun.file(new URL("icon.svg", import.meta.url)).bytes();
const png = (size: number) => sharp(svg, { density: 300 }).resize(size).flatten({ background: "#0e0e12" }).png({ compressionLevel: 9 }).toBuffer();
const write = async (path: string, bytes: Uint8Array) => Bun.write(new URL(path, import.meta.url), bytes);

/** An .ico holding one PNG: a 6-byte header, one 16-byte entry, then the image. */
const ico = (image: Buffer, size: number) => {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); // an icon
  head.writeUInt16LE(1, 4); // one image
  head.writeUInt8(size, 6);
  head.writeUInt8(size, 7);
  head.writeUInt16LE(1, 10); // colour planes
  head.writeUInt16LE(32, 12); // bits per pixel
  head.writeUInt32LE(image.length, 14);
  head.writeUInt32LE(head.length, 18);
  return Buffer.concat([head, image]);
};

const touch = await png(180);
await write("../public/apple-touch-icon.png", touch);
await write("../../docs/public/apple-touch-icon.png", touch);
await write("../public/icon-192.png", await png(192));
await write("../public/icon-512.png", await png(512));
await write("../public/favicon.ico", ico(await png(32), 32));
