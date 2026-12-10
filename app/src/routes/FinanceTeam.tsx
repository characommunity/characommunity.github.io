import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { queueSummary, type QueueSummary } from '../lib/admin.ts';
import { useAuth } from '../lib/auth';
import { money, offeringTotals, sundayLabel, sundayOf } from '../lib/offerings';

/**
 * The finance team's weekly routine on one page: review what came in, mark
 * what has been paid, log Sunday's offerings. Each step says how much is
 * waiting and goes straight to the place to do it.
 */
export default function FinanceTeam() {
  const { can } = useAuth();
  const [summary, setSummary] = useState<QueueSummary[] | null>(null);
  const [sunday, setSunday] = useState<{ total: number; offerings: number } | null>(null);
  const today = sundayOf();

  useEffect(() => {
    queueSummary().then(setSummary).catch(() => setSummary([]));
    if (can('viewOfferingTotals')) {
      offeringTotals(today, today).then((t) => setSunday(t[0] ?? { total: 0, offerings: 0 })).catch(() => {});
    }
  }, [today, can]);

  const stat = (status: string) => summary?.find((s) => s.status === status) ?? { requests: 0, total: 0 };
  const toReview = stat('requested'), toPay = stat('reviewed');

  return (
    <div className="stack">
      <h1>Finance team</h1>
      <p className="muted">This week's jobs, in order.</p>

      <Step n={1} title="Do expense reports" done={summary !== null && toReview.requests === 0}
        status={summary === null ? 'Loading…'
          : toReview.requests ? `${toReview.requests} waiting · ${money(toReview.total)}` : 'Nothing waiting'}>
        Check each request's receipts and categories, then generate its payment form.
        <Link className="button" to="/admin/review">Start reviewing</Link>
        <Link className="button secondary" to="/admin?status=requested">See the list</Link>
      </Step>

      <Step n={2} title="Mark any paid" done={summary !== null && toPay.requests === 0}
        status={summary === null ? 'Loading…'
          : toPay.requests ? `${toPay.requests} reviewed, not yet paid · ${money(toPay.total)}` : 'Nothing waiting'}>
        Once a check has been handed over, mark its request paid.
        <Link className="button" to="/admin?status=reviewed">Open reviewed requests</Link>
      </Step>

      {can('logOfferings') && (
        <Step n={3} title="Log offerings" done={Boolean(sunday?.offerings)}
          status={sunday === null ? 'Loading…'
            : sunday.offerings ? `${sundayLabel(today)}: ${sunday.offerings} offerings · ${money(sunday.total)} so far`
              : `${sundayLabel(today)}: nothing logged yet`}>
          Enter each envelope by the giver's name where there is one; anything without a name goes under Unmarked.
          <Link className="button" to="/offerings/log">Log offerings</Link>
        </Step>
      )}
    </div>
  );
}

function Step({ n, title, status, done, children }: {
  n: number; title: string; status: string; done: boolean; children: React.ReactNode;
}) {
  const [text, ...actions] = Array.isArray(children) ? children : [children];
  return (
    <section className={`card step${done ? ' done' : ''}`}>
      <span className="step-n" aria-hidden="true">{done ? '✓' : n}</span>
      <div className="stack-sm">
        <div className="row-head">
          <h2>{title}</h2>
          <span className={`pill ${done ? 'ok' : 'info'}`}>{status}</span>
        </div>
        <p className="muted">{text}</p>
        <div className="actions">{actions}</div>
      </div>
    </section>
  );
}
