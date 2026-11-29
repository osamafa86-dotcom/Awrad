import { DayStateCell } from '@/components/DayStateCell';
import { cn } from '@/lib/utils';
import { ar } from '@/messages/ar';

const LEGEND = ['achieved', 'failed', 'neutral', 'missing'] as const;

/**
 * «■ مُنجَز ▦ غير مُنجَز □ بلا تكليف · غير مسجَّل» (spec §11.1) in the cells' own shapes: under the overview grid and
 * the student calendar (QA-11). Hidden from screen readers, since every cell already says its state. Two columns on
 * a phone, one row from `sm` up (QA-44: «غير مسجَّل» was left alone on a line at 390).
 */
export function DayStateLegend({ className }: { className?: string }) {
  return (
    <ul
      data-testid="day-state-legend"
      aria-hidden="true"
      className={cn('grid grid-cols-2 gap-x-12 gap-y-4 sm:flex sm:flex-wrap sm:items-center sm:gap-16', className)}
    >
      {LEGEND.map((state) => (
        <li key={state} className="flex items-center gap-4 t-caption text-fg-secondary">
          <DayStateCell size="sm" state={state} label={ar.dayState[state]} />
          {ar.dayState[state]}
        </li>
      ))}
    </ul>
  );
}
