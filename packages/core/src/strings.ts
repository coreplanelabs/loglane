/** Cuts every `char` off the end of a string. A regex such as /\/+$/ takes quadratic time on a long run that isn't at the end. */
export function trimTrailing(s: string, char: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === char) end--;
  return s.slice(0, end);
}
