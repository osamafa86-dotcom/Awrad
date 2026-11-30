'use client';

import { useEffect, useRef } from 'react';

/** Moves the scroller's content so that `cell` lies within [left, right] (physical px); scrollLeft is physical too. */
function bringInto(scroller: HTMLElement, cell: DOMRect, left: number, right: number): void {
  if (cell.x < left) scroller.scrollLeft -= left - cell.x;
  else if (cell.x + cell.width > right) scroller.scrollLeft += cell.x + cell.width - right;
}

/**
 * QA-22: on a phone the overview grid scrolls sideways and opened at its RTL start, the oldest day, with today,
 * «السلسلة» and «الإنجاز» off-screen and no hint that it scrolls. On mount this brings the last column (and the days
 * before it) into view inside the scroller only — never the page — on whichever side the direction puts it.
 *
 * Then today: on a 390 px phone the sticky name column takes 192 of the scroller's 356 px, and with «الإنجاز» at the
 * end edge today's column sat under the names (CI, 2026-11-30). Today is the point of the grid, so it is shifted out
 * beside the names; «الإنجاز» may then show in part, which also says the grid scrolls on. Only x positions and
 * scrollLeft are used, so it works the same when the KPI cards push the rows below the fold.
 */
export function ScrollToLatest() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>('[data-overview-scroll]');
    const head = scroller?.querySelector<HTMLElement>('thead tr');
    const last = head?.lastElementChild;
    if (!scroller || !head || !last) return;
    const box = scroller.getBoundingClientRect();
    bringInto(scroller, last.getBoundingClientRect(), box.x, box.x + box.width);

    const names = head.firstElementChild?.getBoundingClientRect();
    const today = head.querySelector<HTMLElement>('th[data-today]');
    if (!names || names.width === 0 || !today) return;
    // The part of the scroller the sticky names leave free: they sit on the start side (right in RTL).
    const namesOnRight = names.x + names.width / 2 > box.x + box.width / 2;
    const left = namesOnRight ? box.x : names.x + names.width;
    const right = namesOnRight ? names.x : box.x + box.width;
    const cell = today.getBoundingClientRect();
    if (cell.width > right - left) return;
    bringInto(scroller, cell, left, right);
  }, []);
  return <span ref={ref} hidden />;
}
