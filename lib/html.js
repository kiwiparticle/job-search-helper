// The one place HTML entities are decoded. No node: imports.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…' };
// fromCodePoint throws past the last code point, so a bad reference stays as written.
const codePoint = (n, raw) => (n <= 0x10FFFF ? String.fromCodePoint(n) : raw);

export const decode = (t) => String(t ?? '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#'
    ? codePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)), m) : ENTITIES[e.toLowerCase()] ?? m);

// A feed or listing field: CDATA unwrapped, decoded, one line.
export const unescape = (t) => decode(String(t ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/\s+/g, ' ').trim();
