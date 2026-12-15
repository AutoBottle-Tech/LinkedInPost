import { Suspense } from 'react';
import { lazyWithReload } from '@/lib/lazyWithReload';
import { PageLoading } from '@/components/PageLoading';
import type { ContentScheduleCalendarProps } from './ContentScheduleCalendar';

// schedule-x (+ drag and drop + theme CSS) is heavy: only fetch it when a calendar is actually shown.
const Calendar = lazyWithReload(() => import('./ContentScheduleCalendar').then((m) => ({ default: m.ContentScheduleCalendar })));

export function ContentScheduleCalendar(props: ContentScheduleCalendarProps) {
  return (
    <Suspense fallback={<PageLoading label="Loading calendar…" className="p-10" />}>
      <Calendar {...props} />
    </Suspense>
  );
}
