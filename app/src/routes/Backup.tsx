import { useState } from 'react';
import { errMessage } from '../lib/api';
import { buildBackup } from '../lib/backup';

/** Download a complete copy of everything, to keep outside Supabase. Finance only. */
export default function Backup() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true); setError(null);
    try {
      const r = await buildBackup(setStatus);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.zip);
      a.download = `chara-finance-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      setStatus(`Downloaded ${r.rows.toLocaleString()} rows from ${r.tables} tables and ${r.files} files.`
        + (r.missing.length ? ` ${r.missing.length} files could not be read; they are listed in the README inside.` : ''));
    } catch (e) {
      setError(errMessage(e, 'The backup did not finish.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Backup</h1>
      <div className="card stack-sm">
        <h2>Download everything</h2>
        <p className="muted">
          One ZIP with every table (as spreadsheets and as exact JSON), every receipt and generated
          form, the original Google Drive links from the old sheets, and the full audit trail. It
          does not depend on Supabase, so keep a copy somewhere safe, such as the finance team's
          Google Drive, at least once a month.
        </p>
        <p className="muted small">
          It contains names, giving amounts, and payee addresses on the forms: store it where only the finance team can see it.
        </p>
        <div className="actions">
          <button disabled={busy} onClick={run}>{busy ? 'Working…' : 'Download backup'}</button>
        </div>
        {status && <p className={busy ? 'muted' : 'notice'}>{status}</p>}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
