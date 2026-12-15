import { describe, expect, it } from 'vitest';
import { PipelineStore } from './pipeline';
import { sheetRowToPipelineColumns } from './mappers';
import type { SheetRow } from '../../generation/types';

const row: SheetRow = {
  rowIndex: 0, sourceSheet: 'Draft', topicId: 't1', topic: 'T', date: '2026-12-15', status: 'Drafted',
  variant1: 'a', variant2: '', variant3: '', variant4: '',
  imageLink1: '', imageLink2: '', imageLink3: '', imageLink4: '',
  selectedText: '', selectedImageId: '', selectedImageUrlsJson: '',
  postTime: '', emailTo: '', emailCc: '', emailBcc: '', emailSubject: '',
  topicGenerationRules: '', generationTemplateId: '',
} as SheetRow;

describe('carousel plans persistence', () => {
  it('maps carouselPlansJson to its D1 column and binds it as ?36', async () => {
    let sql = '';
    let bound: unknown[] = [];
    const db = {
      prepare(s: string) {
        sql = s;
        return { bind(...a: unknown[]) { bound = a; return { run: async () => ({}) }; } };
      },
    } as never;
    const store = new PipelineStore(db, 'u1');
    const json = '[{"variantIndex":0}]';
    const next = await store.saveCarouselPlans('', row, json);
    expect(next.carouselPlansJson).toBe(json);
    expect(sql).toContain('carousel_plans_json');
    expect(bound).toHaveLength(39);
    expect(bound[35]).toBe(json);
    expect(sheetRowToPipelineColumns('', next).carousel_plans_json).toBe(json);
  });
});

describe('addTopicToD1 bindings', () => {
  it('binds exactly as many params as the INSERT placeholders (39)', async () => {
    let bound: unknown[] = [];
    let sql = '';
    const db = {
      prepare(q: string) {
        sql = q;
        return { bind(...a: unknown[]) { bound = a; return { run: async () => ({}) }; } };
      },
    } as never;
    await new PipelineStore(db, 'u1').addTopicToD1('t', '2026-01-01', 'id1');
    const max = Math.max(...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    expect(bound).toHaveLength(max);
  });
});
