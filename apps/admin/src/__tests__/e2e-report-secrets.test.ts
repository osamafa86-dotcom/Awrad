// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// Global Constraints: no readable password in test snapshots. The e2e shows generated passwords in the credentials
// dialog, and its HTML report is a public artifact: nothing may record the page on its own, and the specs' own
// screenshots and assertions must not carry one.
describe('the admin e2e report keeps generated passwords out', () => {
  it('records no trace, screenshot or video by itself, and no page snapshot for a failure', async () => {
    delete process.env.PLAYWRIGHT_NO_COPY_PROMPT;
    const { default: config } = await import('../../playwright.config');
    expect(config.use).toMatchObject({ trace: 'off', screenshot: 'off', video: 'off' });
    expect(process.env.PLAYWRIGHT_NO_COPY_PROMPT).toBe('1');
    for (const project of config.projects ?? []) {
      expect(project.use?.trace ?? 'off').toBe('off');
      expect(project.use?.screenshot ?? 'off').toBe('off');
      expect(project.use?.video ?? 'off').toBe('off');
    }
  });

  it('students.spec masks the password in its screenshots and never hands one to expect()', () => {
    const spec = readFileSync(new URL('../../e2e/students.spec.ts', import.meta.url), 'utf8');
    expect(spec).toContain("mask: [page.getByTestId('credentials-password')]");
    expect(spec).not.toMatch(/expect\(\s*(await\s+)?(password|copied|message|shownPassword\()/);
    expect(spec).not.toMatch(/expect\(dialog\)\.toContainText/);
  });
});
