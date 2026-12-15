import { describe, expect, it } from 'vitest';
import {
  decodeTopicRoutePayload,
  encodeTopicIdForPath,
  encodeTopicRouteId,
  findRowByTopicRouteId,
  getVariantSlotContent,
  normalizeTopicRouteParam,
  topicRowElementId,
} from './topicRoute';
import type { SheetRow } from '../../../services/sheets';

function row(over: Partial<SheetRow> = {}): SheetRow {
  return {
    rowIndex: 2,
    sourceSheet: 'Draft',
    topicId: '11111111-2222-3333-4444-555555555555',
    topic: 'T',
    date: '2026-06-15',
    status: 'Draft',
    variant1: 'v1',
    variant2: 'v2',
    variant3: '',
    variant4: 'v4',
    imageLink1: 'i1',
    imageLink2: '',
    imageLink3: '',
    imageLink4: 'i4',
    selectedText: '',
    selectedImageId: '',
    postTime: '',
    ...over,
  } as SheetRow;
}

describe('topic route ids', () => {
  it('round-trips topicId through the url-safe encoding', () => {
    const r = row();
    const id = encodeTopicRouteId(r);
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeTopicRoutePayload(id)).toEqual({ id: r.topicId });
    expect(topicRowElementId(r)).toBe(id);
  });

  it('round-trips unicode ids', () => {
    const r = row({ topicId: 'tópic-日本語' });
    expect(decodeTopicRoutePayload(encodeTopicRouteId(r))).toEqual({ id: 'tópic-日本語' });
  });

  it('returns null for garbage', () => {
    expect(decodeTopicRoutePayload('!!!')).toBeNull();
    expect(decodeTopicRoutePayload('')).toBeNull();
    expect(decodeTopicRoutePayload(btoa('"str"'))).toBeNull();
    expect(decodeTopicRoutePayload(btoa('{"id":"  "}'))).toBeNull();
    expect(decodeTopicRoutePayload(btoa('{"id":5}'))).toBeNull();
  });

  it('finds rows by (possibly percent-encoded) route id', () => {
    const rows = [row(), row({ topicId: 'other' })];
    const id = encodeTopicRouteId(rows[1]!);
    expect(findRowByTopicRouteId(rows, id)?.topicId).toBe('other');
    expect(findRowByTopicRouteId(rows, encodeURIComponent(id))?.topicId).toBe('other');
    expect(findRowByTopicRouteId(rows, 'bogus')).toBeUndefined();
    expect(findRowByTopicRouteId(rows, encodeTopicRouteId(row({ topicId: 'missing' })))).toBeUndefined();
  });

  it('normalizes route params', () => {
    expect(normalizeTopicRouteParam(' abc%2Fdef ')).toBe('abc/def');
    expect(normalizeTopicRouteParam('   ')).toBe('   ');
    expect(normalizeTopicRouteParam('%E0%A4%A')).toBe('%E0%A4%A');
    expect(encodeTopicIdForPath('a b/c')).toBe('a%20b%2Fc');
  });
});

describe('getVariantSlotContent', () => {
  it('returns text + image for slots 0-3', () => {
    const r = row();
    expect(getVariantSlotContent(r, 0)).toEqual({ text: 'v1', imageUrl: 'i1' });
    expect(getVariantSlotContent(r, 2)).toEqual({ text: '', imageUrl: '' });
    expect(getVariantSlotContent(r, 3)).toEqual({ text: 'v4', imageUrl: 'i4' });
  });

  it('rejects out-of-range slots', () => {
    expect(getVariantSlotContent(row(), -1)).toBeNull();
    expect(getVariantSlotContent(row(), 4)).toBeNull();
  });
});
