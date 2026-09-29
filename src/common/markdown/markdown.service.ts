import { Injectable } from '@nestjs/common';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

// One DOMPurify instance, bound to a headless window — server-side sanitising
// needs a DOM implementation since there is no browser `window` in Node.
const jsdomWindow = new JSDOM('').window;
const purifier = DOMPurify(jsdomWindow as unknown as Window & typeof globalThis);

// Allow-list (decision D-08): headings h2–h4, bold, italic, lists,
// blockquote, links, code. Everything else — including any raw HTML the
// author embedded in the Markdown — is stripped.
const ALLOWED_TAGS = [
  'h2', 'h3', 'h4',
  'strong', 'b', 'em', 'i',
  'ul', 'ol', 'li',
  'blockquote',
  'a',
  'code', 'pre',
  'p', 'br',
];
const ALLOWED_ATTR = ['href'];

purifier.addHook('afterSanitizeAttributes', (node) => {
  // Every surviving link carries rel="noopener noreferrer" (D-08),
  // regardless of what the author wrote or omitted.
  if (node.tagName === 'A') {
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/**
 * Long-form fields hold Markdown, never HTML (12-database.md §1). Rendered
 * and sanitised on read — the client never renders raw HTML from the
 * database, and raw HTML embedded in the Markdown source is stripped here,
 * not merely passed through unrendered.
 */
@Injectable()
export class MarkdownService {
  render(markdown: string | null | undefined): string {
    if (!markdown) return '';
    const rawHtml = marked.parse(markdown, { async: false, gfm: true }) as string;
    return purifier.sanitize(rawHtml, { ALLOWED_TAGS, ALLOWED_ATTR });
  }

  /**
   * Plain text for a card excerpt: Markdown → HTML → every tag dropped, text
   * kept, cut at a word boundary near `max` characters with an ellipsis.
   * Reads `textContent` off a sanitised fragment rather than taking the
   * sanitiser's string output, because the string form keeps entities — an
   * `&` in the body would come back as `&amp;` and be shown literally.
   */
  toPlainText(markdown: string | null | undefined, max: number): string {
    if (!markdown) return '';
    const html = (marked.parse(markdown, { async: false, gfm: true }) as string).replace(
      /<\/(?:p|li|h[1-6]|blockquote|pre|div|tr)>|<br\s*\/?>/gi,
      ' ',
    );
    const fragment = purifier.sanitize(html, { ALLOWED_TAGS: [], ALLOWED_ATTR: [], RETURN_DOM_FRAGMENT: true });
    const text = (fragment.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
  }
}
