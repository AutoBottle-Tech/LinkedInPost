import { describe, expect, it } from 'vitest';
import { POST_LOGIN_REDIRECT_KEY, shouldCapturePathForPostLogin } from './postLoginRedirect';

describe('shouldCapturePathForPostLogin', () => {
  it('does not capture public pages', () => {
    for (const p of ['/', '/terms', '/privacy-policy', '/unknown']) {
      expect(shouldCapturePathForPostLogin(p)).toBe(false);
    }
  });

  it('captures workspace routes', () => {
    for (const p of ['/topics', '/topics/abc/edit', '/settings', '/rules', '/campaign']) {
      expect(shouldCapturePathForPostLogin(p)).toBe(true);
    }
  });

  it('exposes a stable storage key', () => {
    expect(POST_LOGIN_REDIRECT_KEY).toBe('channelbot_post_login_path');
  });
});
