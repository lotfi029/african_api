import { describe, expect, it } from 'vitest';
import { MarkdownService } from '../common/markdown/markdown.service.js';
import { substituteMarkdown } from './render-template.js';

const md = new MarkdownService();
const html = (template: string, vars: Record<string, string>) => md.render(substituteMarkdown(template, vars));

describe('mail variables never become links (Nov 2026 review)', () => {
  it('does not autolink a URL typed into a name', () => {
    const out = html('مرحبًا {{name}}،', { name: 'https://evil.example/login' });
    expect(out).not.toContain('<a');
    expect(out).toContain('https://evil.example/login');
  });

  it('does not autolink www. or email-shaped values', () => {
    const out = html('Hi {{name}}', { name: 'www.evil.com a@b.co' });
    expect(out).not.toContain('<a');
  });

  it('still renders an intended [link](link) to the exact URL', () => {
    const link = 'https://africadawah.org/admin/reset/abc_DEF-123?x=1';
    const out = html('[{{link}}]({{link}})', { link });
    expect(out).toContain(`href="${link}"`);
    expect(out).toContain(`>${link}</a>`);
  });
});
