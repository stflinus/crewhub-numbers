export interface HeaderRuleLine {
  detach: boolean;
  name: string;
  value: string;
}

export interface HeaderRule {
  pattern: string;
  lines: HeaderRuleLine[];
}

export interface PagesRoute {
  status: number;
  location: string | null;
}

/** Parses a Cloudflare Pages `_headers` file. Rules stay in file order. */
export function parseCloudflareHeaders(source: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) {
      if (!current) throw new Error('A header line appeared before its URL rule.');
      const detach = line.match(/^\s+!\s*([^:\s]+)\s*$/);
      if (detach) {
        current.lines.push({ detach: true, name: detach[1], value: '' });
        continue;
      }
      const set = line.match(/^\s+([^:]+):\s*(.*)$/);
      if (!set) throw new Error(`Unrecognized header line: ${line}`);
      current.lines.push({ detach: false, name: set[1].trim(), value: set[2] });
      continue;
    }
    current = { pattern: line.trim(), lines: [] };
    rules.push(current);
  }
  return rules;
}

function pathMatches(pattern: string, requestPath: string): boolean {
  const pieces = pattern.split('*');
  if (pieces.length > 2) throw new Error(`Cloudflare allows one splat: ${pattern}`);
  const part = (value: string) => value
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:[A-Za-z]\w*/g, '[^/]+');
  const source = pieces.length === 2 ? `${part(pieces[0])}.*${part(pieces[1])}` : part(pattern);
  return new RegExp(`^${source}$`).test(requestPath);
}

/**
 * Applies matching rules in file order. A repeated header is joined with a comma.
 * `! Name` removes that header from earlier rules before a later value is set.
 */
export function cloudflareResponseHeaders(source: string, requestPath: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const rule of parseCloudflareHeaders(source)) {
    if (!pathMatches(rule.pattern, requestPath)) continue;
    for (const line of rule.lines) {
      const key = line.name.toLowerCase();
      if (line.detach) {
        headers.delete(key);
        continue;
      }
      const previous = headers.get(key);
      headers.set(key, previous ? `${previous}, ${line.value}` : line.value);
    }
  }
  return headers;
}

/**
 * Pages serves `/page` from `/page.html` and redirects the `.html` URL to it.
 * `/about/index.html` redirects to `/about/`. A missing file falls through to the
 * app shell when the build has no top-level `404.html`.
 */
export function cloudflarePagesRoute(requestPath: string, assets: readonly string[]): PagesRoute {
  const path = requestPath.startsWith('/') ? requestPath : `/${requestPath}`;
  if (assets.includes(path)) {
    if (path.endsWith('/index.html')) {
      const directory = path.slice(0, -'index.html'.length);
      return { status: 308, location: directory === '' ? '/' : directory };
    }
    if (path.endsWith('.html')) return { status: 308, location: path.slice(0, -'.html'.length) };
    return { status: 200, location: null };
  }
  if (assets.includes(`${path}.html`) || (path.endsWith('/') && assets.includes(`${path}index.html`))) {
    return { status: 200, location: null };
  }
  if (!assets.includes('/404.html')) return { status: 200, location: null };
  return { status: 404, location: null };
}
