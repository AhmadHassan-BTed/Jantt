/** Trim pasted whitespace and remove trailing slashes in a single backward pass. */
export function trimEndpoint(value: string): string {
  const url = value.trim();
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}
