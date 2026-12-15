export type StarterTemplateId = 'story' | 'poll' | 'thread';

export interface StarterTemplate {
  id: StarterTemplateId;
  label: string;
  /** Short explanation shown as the chip tooltip. */
  hint: string;
  /** Hook line plus structure; [square brackets] are placeholders to overwrite. */
  body: string;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'story',
    label: 'Story-style',
    hint: 'Hook, what happened, the lesson, a question.',
    body: [
      '[Hook: one surprising sentence that makes people stop scrolling]',
      '',
      'Here is what happened:',
      '[The situation in one or two lines]',
      '[The turning point]',
      '',
      'What I learned:',
      '[The lesson, in plain words]',
      '',
      '[Closing question that invites a reply]',
    ].join('\n'),
  },
  {
    id: 'poll',
    label: 'Poll-style text',
    hint: 'A question with lettered options for replies or comments.',
    body: [
      '[Question your audience has a strong opinion on]',
      '',
      'A) [Option one]',
      'B) [Option two]',
      'C) [Option three]',
      '',
      'Reply with a letter. I will share the results and my own pick on [day].',
    ].join('\n'),
  },
  {
    id: 'thread',
    label: 'Thread-style',
    hint: 'Numbered points that read as a short thread.',
    body: [
      '[Hook: a bold claim or a number] (thread)',
      '',
      '1/ [First point]',
      '',
      '2/ [Second point]',
      '',
      '3/ [Third point]',
      '',
      '[Wrap-up and one clear next step]',
    ].join('\n'),
  },
];

export function getStarterTemplate(id: StarterTemplateId): StarterTemplate {
  return STARTER_TEMPLATES.find((t) => t.id === id) ?? STARTER_TEMPLATES[0]!;
}

export interface TemplateInsertion {
  text: string;
  /** Range of the first [placeholder] in the new text (to select it), or null. */
  firstPlaceholder: { start: number; end: number } | null;
  /** True when the template was added below an existing draft instead of replacing an empty one. */
  appended: boolean;
}

/** Inserts a template: replaces an empty draft, otherwise appends below the existing text (never destroys work). */
export function applyStarterTemplate(current: string, id: StarterTemplateId): TemplateInsertion {
  const template = getStarterTemplate(id).body;
  const existing = current.trimEnd();
  const appended = existing.length > 0;
  const prefix = appended ? `${existing}\n\n` : '';
  const text = prefix + template;
  const match = /\[[^\]\n]+\]/.exec(template);
  const firstPlaceholder = match ? { start: prefix.length + match.index, end: prefix.length + match.index + match[0].length } : null;
  return { text, firstPlaceholder, appended };
}
