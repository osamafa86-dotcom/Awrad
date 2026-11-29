'use client';

import { useEffect, useRef } from 'react';

/**
 * QA-22: on a phone the overview grid scrolls sideways and opened at its RTL start, the oldest day, with today,
 * «السلسلة» and «الإنجاز» off-screen and no hint that it scrolls. On mount this brings the last column (and the days
 * before it) into view inside the scroller only — never the page — on whichever side the direction puts it.
 */
export function ScrollToLatest() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>('[data-overview-scroll]');
    const last = scroller?.querySelector<HTMLElement>('thead th:last-child');
    if (!scroller || !last) return;
    const box = scroller.getBoundingClientRect();
    const cell = last.getBoundingClientRect();
    // Physical edges on purpose: scrollLeft is physical too (negative towards the end in RTL).
    if (cell.x < box.x) scroller.scrollLeft -= box.x - cell.x;
    else if (cell.x + cell.width > box.x + box.width) scroller.scrollLeft += cell.x + cell.width - (box.x + box.width);
  }, []);
  return <span ref={ref} hidden />;
}
