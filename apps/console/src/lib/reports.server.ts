import { notFound, redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { type DailyReport } from './daily-report';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';

/** `GET /v1/restaurants/{rid}/reports/daily` for one business day (P5-T05.b, ADR-074). */
export async function loadDailyReport(rid: string, date: string): Promise<DailyReport> {
  const { data, response } = await (
    await serverApiClient()
  ).GET('/v1/restaurants/{rid}/reports/daily', { params: { path: { rid }, query: { date } } });
  if (data) return data;
  if (response.status === 404) notFound();
  if (response.status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET /v1/restaurants/{rid}/reports/daily answered ${String(response.status)}`);
}
