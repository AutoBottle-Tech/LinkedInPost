import type { ResearchArticle } from '../types';
import { fetchTextWithRetry, MAX_RSS_BYTES } from '../http';

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '\u2026', ndash: '\u2013', mdash: '\u2014',
  rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return m;
      return String.fromCodePoint(cp);
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

function firstTagContent(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  if (!m) return '';
  const raw = m[1];
  const hadCdata = /<!\[CDATA\[/i.test(raw);
  let text = stripCdata(raw);
  // Entity-encoded markup (&lt;p&gt;) is common in descriptions: decode first, then strip tags.
  if (!hadCdata) text = decodeEntities(text);
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  return text.replace(/\s+/g, ' ').trim();
}

function atomLink(block: string): string {
  const links = [...block.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  let fallback = '';
  for (const tag of links) {
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1]?.trim();
    if (!href) continue;
    const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!rel || rel === 'alternate') return decodeEntities(href);
    if (!fallback && rel !== 'self' && rel !== 'enclosure') fallback = decodeEntities(href);
  }
  return fallback;
}

function isAtom(xml: string): boolean {
  const head = xml.slice(0, 4000);
  return /<feed\b[^>]*xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2005\/Atom["']/i.test(head) || (/<feed\b/i.test(head) && !/<rss\b/i.test(head) && /<entry\b/i.test(xml));
}

function parseRss2Items(xml: string, defaultSource: string): ResearchArticle[] {
  const out: ResearchArticle[] = [];
  const channelTitle = firstTagContent(xml.split(/<item\b/i)[0] || xml, 'title') || defaultSource;
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const title = firstTagContent(block, 'title');
    let url = firstTagContent(block, 'link');
    if (!url) {
      const guid = firstTagContent(block, 'guid');
      if (/^https?:\/\//i.test(guid)) url = guid;
    }
    if (!title || !url) continue;
    const pub = firstTagContent(block, 'pubDate') || firstTagContent(block, 'dc:date');
    let publishedAt = pub;
    const parsed = Date.parse(pub);
    if (!Number.isNaN(parsed)) {
      publishedAt = new Date(parsed).toISOString();
    } else {
      publishedAt = new Date().toISOString();
    }
    const snippet = firstTagContent(block, 'description') || firstTagContent(block, 'summary');
    out.push({
      title,
      url,
      source: channelTitle,
      publishedAt,
      snippet,
      provider: 'rss',
    });
  }
  return out;
}

function parseAtomEntries(xml: string, defaultSource: string): ResearchArticle[] {
  const out: ResearchArticle[] = [];
  const feedTitle = firstTagContent(xml.split(/<entry\b/i)[0] || xml, 'title') || defaultSource;
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(xml)) !== null) {
    const block = m[1];
    const title = firstTagContent(block, 'title');
    const url = atomLink(block) || firstTagContent(block, 'id');
    if (!title || !url) continue;
    const pub = firstTagContent(block, 'published') || firstTagContent(block, 'updated');
    let publishedAt = pub;
    const parsed = Date.parse(pub);
    if (!Number.isNaN(parsed)) {
      publishedAt = new Date(parsed).toISOString();
    } else {
      publishedAt = new Date().toISOString();
    }
    const snippet = firstTagContent(block, 'summary') || firstTagContent(block, 'content');
    out.push({
      title,
      url,
      source: feedTitle,
      publishedAt,
      snippet,
      provider: 'rss',
    });
  }
  return out;
}

export async function fetchRssFeed(feedUrl: string, label: string): Promise<ResearchArticle[]> {
  const xml = await fetchTextWithRetry(feedUrl, {
    label: 'RSS',
    errorStyle: 'http',
    headers: { 'User-Agent': 'LinkedInPostBot/1.0 (researcher)' },
    timeoutMs: 12000,
    maxBytes: MAX_RSS_BYTES,
  });
  if (isAtom(xml)) {
    return parseAtomEntries(xml, label);
  }
  return parseRss2Items(xml, label);
}
