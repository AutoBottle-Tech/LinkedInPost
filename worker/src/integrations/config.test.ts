import { afterEach, describe, expect, it } from 'vitest';
import { configureIntegrationBases, integrationBase } from './config';

afterEach(() => configureIntegrationBases({}));

describe('integration base urls', () => {
  it('defaults to real hosts', () => {
    expect(integrationBase('INSTAGRAM_GRAPH_BASE')).toBe('https://graph.instagram.com');
    expect(integrationBase('GEMINI_BASE')).toBe('https://generativelanguage.googleapis.com');
  });
  it('overrides, trims slashes and resets on reconfigure', () => {
    configureIntegrationBases({ TELEGRAM_API_BASE: ' http://m/api.telegram.org// ' });
    expect(integrationBase('TELEGRAM_API_BASE')).toBe('http://m/api.telegram.org');
    configureIntegrationBases({});
    expect(integrationBase('TELEGRAM_API_BASE')).toBe('https://api.telegram.org');
  });
});
