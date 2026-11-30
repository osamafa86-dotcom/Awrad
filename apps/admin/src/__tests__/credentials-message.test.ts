import { describe, expect, it } from 'vitest';

import { credentialsMessage } from '@/lib/credentialsMessage';

const urls = { appUrl: 'https://app.awrad.example', dashboardUrl: 'https://awrad.example' };

describe('credentialsMessage — the WhatsApp-ready text (spec §7.2)', () => {
  it('gives a student the student app link, their username and password, word for word', () => {
    expect(credentialsMessage({ role: 'student', username: 'anas.t', password: 'rk47-mz29', ...urls })).toBe(
      [
        'السلام عليكم ورحمة الله،',
        'حسابك في «أوراد» جاهز:',
        'الرابط: https://app.awrad.example',
        'اسم المستخدم: anas.t',
        'كلمة المرور: rk47-mz29',
        'احفظها، ويمكنك تغييرها من الإعدادات.',
      ].join('\n'),
    );
  });

  it('gives a supervisor or an admin the dashboard link instead', () => {
    const expected = (username: string, password: string) =>
      [
        'السلام عليكم ورحمة الله،',
        'حسابك في «أوراد» جاهز:',
        'الرابط: https://awrad.example',
        `اسم المستخدم: ${username}`,
        `كلمة المرور: ${password}`,
        'احفظها، ويمكنك تغييرها من الإعدادات.',
      ].join('\n');
    expect(credentialsMessage({ role: 'supervisor', username: 'sup.one', password: 'rk47-mz29-qe83', ...urls })).toBe(
      expected('sup.one', 'rk47-mz29-qe83'),
    );
    expect(credentialsMessage({ role: 'admin', username: 'sheikh', password: 'ab23-cd45-ef67', ...urls })).toBe(
      expected('sheikh', 'ab23-cd45-ef67'),
    );
  });
});
