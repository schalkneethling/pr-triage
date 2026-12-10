/**
 * Minimal glob matcher for repository paths.
 * Supports `**` (any number of path segments), `*` (anything but `/`), and
 * literal text. A pattern ending in `/` matches everything below that folder.
 */
export function globToRegExp(pattern: string): RegExp {
  const normalised = pattern.endsWith("/") ? `${pattern}**` : pattern;
  let source = "";
  for (let i = 0; i < normalised.length; i++) {
    const char = normalised[i]!;
    if (char === "*") {
      if (normalised[i + 1] === "*") {
        const followedBySlash = normalised[i + 2] === "/";
        source += followedBySlash ? "(?:.*/)?" : ".*";
        i += followedBySlash ? 2 : 1;
      } else {
        source += "[^/]*";
      }
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

export function matchesAny(path: string, patterns: readonly string[]): string[] {
  return patterns.filter((pattern) => globToRegExp(pattern).test(path));
}
