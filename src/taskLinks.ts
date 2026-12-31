export interface FileLink {
  name: string;
  target: string;
}

export interface TaskLink extends FileLink {
  kind: "file" | "web";
}

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function fileUriPath(url: URL) {
  const path = decode(url.pathname);
  return url.host ? `//${url.host}${path}` : path.replace(/^\/([a-z]:\/)/i, "$1");
}

function fileName(path: string) {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

export function fileLinkKey(target: string) {
  if (/^file:\/\//i.test(target)) {
    try { target = fileUriPath(new URL(target)); } catch { return target; }
  }
  if (/^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(target)) {
    return target.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "").replace(/\\/g, "/").toLowerCase();
  }
  return target;
}

function parseLink(target: string): TaskLink | null {
  if (/[\u0000-\u001f\u007f]/.test(target)) return null;
  if (/^(?:file:\/\/|content:\/\/|https?:\/\/|www\.)/i.test(target)) {
    try {
      const url = new URL(/^www\./i.test(target) ? `https://${target}` : target);
      if (url.protocol === "file:" || url.protocol === "content:") {
        const path = url.protocol === "file:" ? fileUriPath(url) : decode(url.pathname);
        return { kind: "file", name: fileName(path), target: url.href };
      }
      if (url.hostname) return { kind: "web", name: url.host + (url.pathname === "/" ? "" : decode(url.pathname)), target: url.href };
    } catch { return null; }
  }
  if (/^(?:[a-z]:[\\/]|\\\\[^\\/]|\/[^/])/i.test(target)) {
    return { kind: "file", name: fileName(target), target };
  }
  return null;
}

function trimUrl(token: string) {
  token = token.replace(/[.,;!?，。；！？]+$/, "");
  // Keep balanced closing delimiters inside the URL itself (e.g. Wikipedia titles).
  for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
    let unmatched = token.split(close).length - token.split(open).length;
    while (unmatched > 0 && token.endsWith(close)) {
      token = token.slice(0, -1);
      unmatched -= 1;
    }
  }
  return token;
}

export function noteLinks(notes: string) {
  return notes.split(/\r?\n/).flatMap((line) => {
    const found: { index: number; link: TaskLink }[] = [];
    const add = (index: number, target: string) => {
      const link = parseLink(target);
      if (link) found.push({ index, link });
      return link !== null;
    };

    // Mask recognized spans so paths inside file URLs or quoted links are not read twice.
    const remaining = line
      .replace(/"[^"\r\n]+"|“[^”\r\n]+”|`[^`\r\n]+`|<[^<>\r\n]+>|「[^」\r\n]+」/g, (token, index: number) =>
        add(index, token.slice(1, -1).trim()) ? " ".repeat(token.length) : token)
      .replace(/(?<![a-z0-9_@.\/\\])(?:https?:\/\/|file:\/\/|content:\/\/|www\.)[^\s<>"`“”「」【】、，。；！？]+/gi, (token, index: number) =>
        add(index, trimUrl(token)) ? " ".repeat(token.length) : token);

    const starts = [...remaining.matchAll(/(^|[\s([（【=:：,;、，。；！？])(?:[a-z]:[\\/]|\\\\(?=[^\\/\s])|\/(?=[^/\s]))/gi)];
    for (const [offset, start] of starts.entries()) {
      const index = start.index + start[1].length;
      const text = remaining.slice(index, starts[offset + 1]?.index)
        .split(/["<>`“”「」【】,;，。；！？、]/, 1)[0].trimEnd();
      // A file extension delimits an unquoted path even when its name has spaces.
      const extension = /\.[\p{L}\p{N}_-]{1,20}(?=$|[\s)\]}]|[.!?](?=$|\s))/u.exec(text);
      const target = extension ? text.slice(0, extension.index + extension[0].length) : text.split(/\s/)[0];
      add(index, target);
    }
    return found.sort((a, b) => a.index - b.index).map(({ link }) => link);
  });
}

export function uniqueFiles(files: FileLink[]) {
  const seen = new Set<string>();
  return files.filter(({ target }) => {
    const key = fileLinkKey(target);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function taskLinkKey(link: TaskLink) {
  return link.kind === "file" ? `file:${fileLinkKey(link.target)}` : `web:${link.target}`;
}

export function taskLinks(notes: string, files: FileLink[]) {
  const links = new Map<string, TaskLink>();
  for (const link of [...files.map((file): TaskLink => ({ ...file, kind: "file" })), ...noteLinks(notes)]) {
    const key = taskLinkKey(link);
    if (!links.has(key)) links.set(key, link);
  }
  return [...links.values()];
}
