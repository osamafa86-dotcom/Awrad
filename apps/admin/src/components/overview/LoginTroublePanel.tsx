'use client';

import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

import { CredentialsDialog, type Credentials } from '@/components/students/CredentialsDialog';
import { ResetPasswordButton } from '@/components/students/ResetPasswordButton';
import { troubleReasons, type LoginTrouble } from '@/lib/loginTrouble';
import { useViewerTimeZone } from '@/lib/viewerTimeZone';
import { ar } from '@/messages/ar';

const t = ar.overview.loginTrouble;

export interface LoginTroublePanelProps {
  /** login_trouble() for the viewer and the group filter; null when it could not be read. */
  rows: LoginTrouble[] | null;
  /**
   * The student app's address, for the credentials message; read by the page only while someone is listed (null
   * otherwise), so an overview with nobody listed never needs it.
   */
  appUrl: string | null;
}

/** A reset's new password, with the address its message links (taken while the row was there). */
interface ShownCredentials {
  credentials: Credentials;
  appUrl: string;
}

/**
 * «طلاب لا يستطيعون الدخول» above the overview grid: open «نسيت كلمة المرور» requests and repeated wrong passwords,
 * each with «إعادة تعيين كلمة المرور». Shown only when someone is listed (or the read failed).
 *
 * The credentials dialog is held here, outside the rows, and stays mounted when nobody is left: the reset
 * revalidates the overview, so the row (and, with the last row, the list and the page's appUrl) goes as the new
 * password arrives. When the dialog closes, focus goes to the panel's heading, or to the page's h1 once the panel is
 * gone: never to <body>.
 */
export function LoginTroublePanel({ rows, appUrl }: LoginTroublePanelProps) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const timeZone = useViewerTimeZone();
  const [shown, setShown] = useState<ShownCredentials | null>(null);

  // A row is only drawn with an address (the page reads it while someone is listed).
  const onReset = (credentials: Credentials) => setShown({ credentials, appUrl: appUrl ?? '' });

  function focusAfterClose(event: Event) {
    const target = headingRef.current ?? document.querySelector<HTMLElement>('main h1');
    if (!target) return;
    event.preventDefault();
    target.focus();
  }

  let content = null;
  if (rows === null) {
    content = (
      <p role="alert" className="t-body-md text-status-notdone">
        {t.loadFailed}
      </p>
    );
  } else if (rows.length > 0) {
    content = (
      <section
        aria-labelledby={titleId}
        className="flex flex-col gap-16 rounded-2xl border-2 border-status-notdone bg-surface p-16 md:p-24"
      >
        <div className="flex flex-col gap-4">
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="flex items-start gap-8 t-title-lg text-fg-primary outline-none"
          >
            <TriangleAlert aria-hidden="true" className="mt-4 size-20 shrink-0 text-status-notdone" />
            {t.title(rows.length)}
          </h2>
          <p className="t-body-sm text-fg-secondary">{t.hint}</p>
        </div>
        <ul className="flex flex-col divide-y divide-line-subtle">
          {rows.map((row) => (
            <TroubleRow key={row.userId} row={row} timeZone={timeZone} onReset={onReset} />
          ))}
        </ul>
      </section>
    );
  }

  return (
    <>
      {content}
      <CredentialsDialog
        credentials={shown?.credentials ?? null}
        kind="reset"
        appUrl={shown?.appUrl ?? ''}
        onClose={() => setShown(null)}
        onCloseAutoFocus={focusAfterClose}
      />
    </>
  );
}

function TroubleRow({
  row,
  timeZone,
  onReset,
}: {
  row: LoginTrouble;
  timeZone: string;
  onReset: (credentials: Credentials) => void;
}) {
  const nameId = useId();
  return (
    <li className="flex flex-wrap items-center justify-between gap-12 py-12 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col gap-8">
        <span className="flex flex-wrap items-baseline gap-x-12 gap-y-4">
          <Link
            id={nameId}
            href={`/students/${row.userId}`}
            className="w-fit break-words t-title-md text-fg-primary hover:text-link hover:underline focus-visible:outline-2 focus-visible:outline-line-focus"
          >
            {row.fullName}
          </Link>
          <span dir="ltr" className="t-body-sm text-fg-secondary wrap-anywhere">
            {row.username}
          </span>
        </span>
        <ul aria-label={t.reasons} className="flex flex-wrap gap-8">
          {troubleReasons(row, timeZone).map((reason) => (
            <li
              key={reason}
              className="inline-flex items-center rounded-sm bg-status-notdone-tint px-8 py-2 t-label-sm text-fg-primary"
            >
              {reason}
            </li>
          ))}
        </ul>
      </div>
      <ResetPasswordButton
        userId={row.userId}
        fullName={row.fullName}
        role={row.role}
        onReset={onReset}
        describedBy={nameId}
      />
    </li>
  );
}
