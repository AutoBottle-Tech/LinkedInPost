import { describe, expect, it } from 'vitest';
import { applyStarterTemplate, STARTER_TEMPLATES } from './formatTemplates';

describe('applyStarterTemplate', () => {
  it('replaces an empty draft and points at the first placeholder', () => {
    const r = applyStarterTemplate('   ', 'poll');
    expect(r.appended).toBe(false);
    expect(r.text.startsWith('[Question')).toBe(true);
    expect(r.text.slice(r.firstPlaceholder!.start, r.firstPlaceholder!.end)).toMatch(/^\[Question/);
  });

  it('appends below existing text without losing it', () => {
    const r = applyStarterTemplate('My draft\n\n', 'thread');
    expect(r.appended).toBe(true);
    expect(r.text.startsWith('My draft\n\n[Hook')).toBe(true);
    expect(r.text.slice(r.firstPlaceholder!.start, r.firstPlaceholder!.end)).toMatch(/^\[Hook/);
  });

  it('every template has a hook placeholder and fits every channel limit', () => {
    for (const t of STARTER_TEMPLATES) {
      expect(t.body).toMatch(/\[Hook|\[Question/);
      expect(t.body.length).toBeLessThan(500);
    }
  });
});
