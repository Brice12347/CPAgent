import type { CaseForms, Part } from '../lib/types.ts';
import styles from './case.module.css';
import evidence from './evidence.module.css';
import own from './forms.module.css';
import { PrivateFile } from './PrivateFile.tsx';
import { NotLoaded, ui } from './ui.tsx';

/** A date without a time, which is the same everywhere. */
const day = (iso: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));

/** The official forms with the computed amounts, and what the CPA still has to fill in on them. */
export function FilledForms({ caseId, forms, taxYear }: { caseId: string; forms: Part<CaseForms | null>; taxYear: number }) {
  return (
    <section id="forms" aria-labelledby="forms-title" className={styles.section}>
      <h2 id="forms-title" className={ui.title}>
        Filled IRS forms
      </h2>
      {forms.ok ? (
        forms.data ? (
          <>
            {forms.data.computed === 'incomplete' ? <p>There is no refund or amount owed yet, so these forms are not complete.</p> : null}
            <p className={ui.muted}>The official {taxYear} forms with the amounts of the computed return, assumptions included. Each is made again when you open it, and CPAgent keeps no copy and files nothing.</p>
            {forms.data.forms.map((f) => (
              <div key={f.form} className={own.form}>
                <h3>{f.title}</h3>
                <p className={ui.muted}>IRS version of {day(f.created)}</p>
                <div className={evidence.file}>
                  <PrivateFile href={`/api/cases/${caseId}/forms/${f.form}`} label={`Open the filled ${f.title}`} action={`Open ${f.title}`}>
                    <strong>{f.shows.taxpayerId ? `The form shows the client's Social Security number${f.shows.bankAccount ? ' and bank account' : ''}.` : "The form shows the client's name, address and income."}</strong> It opens in a new tab, and the audit log records it. A copy you save is yours to protect. Close the tab when you are done, and mind who can see your screen.
                  </PrivateFile>
                </div>
                <h4>Left blank on it</h4>
                <dl className={own.blanks}>
                  {f.blanks.map((b) => (
                    <div key={`${b.where} ${b.why}`}>
                      <dt>{b.where}</dt>
                      <dd>{b.why}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </>
        ) : (
          <p>The forms are filled in once the interview is finished.</p>
        )
      ) : forms.error === 'tax_year_not_supported' ? (
        <p>CPAgent has no forms for {taxYear}.</p>
      ) : forms.error === 'not_in_demo' ? (
        <p>Demo mode has no filled forms.</p>
      ) : (
        <NotLoaded what="The filled forms" error={forms.error} />
      )}
    </section>
  );
}
