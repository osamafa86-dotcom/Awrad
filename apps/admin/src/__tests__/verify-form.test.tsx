import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/actions/auth', () => ({ verifyCode: vi.fn(), resendCode: vi.fn() }));

import { VerifyForm } from '@/components/VerifyForm';
import { ar } from '@/messages/ar';

// QA-37: «12ab» was accepted and sent, burning one of the few attempts on a code that could not be right.
describe('VerifyForm — the code field', () => {
  it('keeps digits only (Arabic-Indic ones as ASCII), at most six, and declares the 6-digit pattern', async () => {
    render(<VerifyForm email="sup@example.org" next={null} />);
    const field = screen.getByLabelText(ar.auth.otpLabel);
    await userEvent.type(field, '12ab');
    expect(field).toHaveValue('12');
    await userEvent.type(field, '٣٤5 6');
    expect(field).toHaveValue('123456');
    expect(field).toHaveAttribute('pattern', '[0-9]{6}');
  });
});
