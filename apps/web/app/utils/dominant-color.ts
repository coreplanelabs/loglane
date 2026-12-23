const HUE_BUCKETS = 24;
// Below this difference between channels a pixel is a grey: a white glyph, a black outline, a soft shadow.
const MIN_CHROMA = 40;

// The main colour of an image from its RGBA pixels: the average of the hue that covers most of it. Null for an image
// in greys only.
export function dominantColor(pixels: ArrayLike<number>): string | null {
  const buckets = Array.from({ length: HUE_BUCKETS }, () => ({ count: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0, pixels[i + 3] ?? 0];
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (a < 128 || chroma < MIN_CHROMA) continue;
    const sector = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const bucket = buckets[Math.floor((sector / 6) * HUE_BUCKETS) % HUE_BUCKETS];
    if (!bucket) continue;
    bucket.count++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
  }
  const top = buckets.reduce((best, bucket) => (bucket.count > best.count ? bucket : best));
  if (top.count === 0) return null;
  const hex = (sum: number) =>
    Math.round(sum / top.count)
      .toString(16)
      .padStart(2, "0");
  return `#${hex(top.r)}${hex(top.g)}${hex(top.b)}`;
}
