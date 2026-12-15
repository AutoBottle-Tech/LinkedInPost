import { describe, expect, it } from 'vitest';
import {
  markdownToTelegramHtml,
  markdownToWhatsApp,
  tokenizeTelegram,
  tokenizeWhatsApp,
} from './messagingFormat';

describe('messagingFormat', () => {
  it('matches worker markdownToTelegramHtml', () => {
    expect(markdownToTelegramHtml('a **b** <c> & d')).toBe('a <b>b</b> &lt;c&gt; &amp; d');
    expect(markdownToTelegramHtml('** x **')).toBe('<b> x </b>');
  });

  it('matches worker markdownToWhatsApp', () => {
    expect(markdownToWhatsApp('**hi** there')).toBe('*hi* there');
    expect(markdownToWhatsApp('plain')).toBe('plain');
  });

  it('tokenizes telegram bold and links', () => {
    expect(tokenizeTelegram('go **now** https://x.io/a.')).toEqual([
      { kind: 'text', text: 'go ' },
      { kind: 'bold', text: 'now' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'https://x.io/a' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('does not render single-asterisk or underscore in telegram', () => {
    expect(tokenizeTelegram('*a* _b_')).toEqual([{ kind: 'text', text: '*a* _b_' }]);
  });

  it('tokenizes whatsapp bold, italic, strike, mono', () => {
    const t = tokenizeWhatsApp('**bold** _it_ ~gone~ ```code```');
    expect(t.filter((x) => x.kind !== 'text')).toEqual([
      { kind: 'bold', text: 'bold' },
      { kind: 'italic', text: 'it' },
      { kind: 'strike', text: 'gone' },
      { kind: 'mono', text: 'code' },
    ]);
  });

  it('ignores snake_case and spaced markers in whatsapp', () => {
    expect(tokenizeWhatsApp('my_var_name and * x *')).toEqual([{ kind: 'text', text: 'my_var_name and * x *' }]);
  });
});
