/** Random characters of an alphabet of up to 256, each equally likely. */
export function randomChars(alphabet: string, length: number): string {
  // Bytes past the last whole multiple of the alphabet would favour its first characters, so they are drawn again.
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length - out.length))) {
      if (byte < limit) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}
