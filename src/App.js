import { useState, useEffect } from 'react';
import { monthly, yearly, money, nextBilling, daysUntil, toISO, parseCSV, detectRecurring, toICS, download, uid } from './utils';
import "./App.css";

const USAGE = ['Never', 'Rarely', 'Sometimes', 'Often'];
const PER = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' };
const blank = () => ({ name: '', amount: '', cycle: 'monthly', next: toISO(new Date()), usage: 3, trial: false });
const when = (d) => (d <= 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

function useLocal(key, init) {
  const [v, setV] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : init;
    } catch {
      return init;
    }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch {}
  }, [key, v]);
  return [v, setV];
}

function Gap({ guess, actual }) {
  const max = Math.max(guess, actual, 1);
  const diff = actual - guess;
  const base = (Math.min(guess, actual) / max) * 100;
  const extra = (Math.max(diff, 0) / max) * 100;
  return (
    <section className="gap">
      <h2>
        {diff > 0 ? `You're off by ${money(diff)} a month.` : diff < 0 ? `You guessed ${money(-diff)} too high.` : 'Your guess was exact.'}
      </h2>
      <p className="muted">{diff > 0 ? `That is ${money(diff * 12)} a year you were not counting.` : `Total: ${money(actual)} a month.`}</p>
      <p className="lab">Your guess <b>{money(guess)}</b></p>
      <div className="bar"><span className="solid" style={{ width: `${(guess / max) * 100}%` }} /></div>
      <p className="lab">Actual <b>{money(actual)}</b> a month, {money(actual * 12)} a year</p>
      <div className="bar">
        <span className="solid" style={{ width: `${base}%` }} />
        <span className="hatch" style={{ width: `${extra}%` }} />
      </div>
    </section>
  );
}

export default function App() {
  const [subs, setSubs] = useLocal('drip.subs.v1', []);
  const [guess, setGuess] = useLocal('drip.guess.v1', null);
  const [draft, setDraft] = useState('');
  const [form, setForm] = useState(null);
  const [found, setFound] = useState(null);
  const [msg, setMsg] = useState('');

  const active = subs.filter((s) => !s.trial);
  const total = active.reduce((a, s) => a + monthly(s), 0);
  const leaks = active.filter((s) => s.usage <= 2).sort((a, b) => yearly(b) - yearly(a));
  const leakYear = leaks.reduce((a, s) => a + yearly(s), 0);
  const soon = subs
    .map((s) => ({ ...s, days: daysUntil(nextBilling(s)) }))
    .filter((s) => s.days <= 14)
    .sort((a, b) => a.days - b.days);
  const sorted = [...subs].sort((a, b) => yearly(b) - yearly(a));

  const update = (id, patch) => setSubs(subs.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = (e) => {
    e.preventDefault();
    const amount = parseFloat(form.amount);
    if (!form.name.trim() || !(amount > 0) || !form.next) return setMsg('Add a name, an amount above 0 and a charge date.');
    const item = { ...form, name: form.name.trim(), amount, usage: Number(form.usage), id: form.id || uid() };
    setSubs(subs.some((s) => s.id === item.id) ? subs.map((s) => (s.id === item.id ? item : s)) : [...subs, item]);
    setForm(null);
    setMsg('');
  };

  const onFile = async (e) => {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    const res = detectRecurring(parseCSV(await file.text()));
    input.value = '';
    if (res.error) return setMsg(res.error);
    if (!res.items.length) return setMsg('No recurring charges found. Export at least 3 months of history and try again.');
    setMsg('');
    setFound(res.items.map((i) => ({ ...i, pick: true })));
  };

  const addFound = () => {
    const have = new Set(subs.map((s) => s.name.toLowerCase()));
    const add = found
      .filter((f) => f.pick && !have.has(f.name.toLowerCase()))
      .map(({ pick, count, ...s }) => ({ ...s, id: uid(), usage: 3, trial: false }));
    setSubs([...subs, ...add]);
    setFound(null);
  };

  const row = (s) => (
    <li key={s.id} className={s.usage <= 2 && !s.trial ? 'item leak' : 'item'}>
      <div className="top">
        <b>{s.name}</b>
        {s.trial && <em className="tag">Trial</em>}
        <span>{money(s.amount)}/{PER[s.cycle]}</span>
      </div>
      <div className="muted">
        {money(yearly(s))} a year, {s.trial ? 'first charge' : 'next charge'} {nextBilling(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </div>
      <div className="row">
        <select aria-label={`How often you use ${s.name}`} value={s.usage} onChange={(e) => update(s.id, { usage: Number(e.target.value) })}>
          {USAGE.map((u, i) => <option key={u} value={i + 1}>{u}</option>)}
        </select>
        <button onClick={() => setForm({ ...s, amount: String(s.amount) })}>Edit</button>
        <button onClick={() => setSubs(subs.filter((x) => x.id !== s.id))}>Remove</button>
      </div>
    </li>
  );

  return (
    <main className="wrap">
      <header>
        <h1>Drip</h1>
        <p className="lede">Find the subscriptions quietly draining your account. Your data and any bank file you import stay in this browser.</p>
      </header>

      {guess === null ? (
        <section className="card">
          <h2>First, guess.</h2>
          <p className="muted">How much do you think you spend on subscriptions each month, in total? Don't look anything up.</p>
          <div className="row">
            <input type="number" inputMode="decimal" min="0" placeholder="e.g. 80" aria-label="Your monthly guess" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button className="primary" disabled={draft === ''} onClick={() => setGuess(Math.max(0, parseFloat(draft) || 0))}>Lock in my guess</button>
          </div>
        </section>
      ) : active.length > 0 ? (
        <Gap guess={guess} actual={total} />
      ) : (
        <section className="card">
          <h2>Guess locked: {money(guess)} a month.</h2>
          <p className="muted">Now find the real number. Import a bank export or add subscriptions by hand.</p>
        </section>
      )}

      <div className="tools">
        <button className="primary" onClick={() => { setMsg(''); setForm(blank()); }}>Add subscription</button>
        <label className="btn">
          Import bank CSV
          <input className="sr" type="file" accept=".csv,text/csv" onChange={onFile} />
        </label>
        <button disabled={!subs.length} onClick={() => download('drip-reminders.ics', toICS(subs), 'text/calendar')}>Export reminders</button>
      </div>
      {msg && <p className="msg" role="alert">{msg}</p>}

      {form && (
        <form className="card form" onSubmit={save}>
          <h2>{form.id ? 'Edit subscription' : 'Add subscription'}</h2>
          <label>Name<input value={form.name} onChange={set('name')} autoFocus /></label>
          <div className="row">
            <label>Amount<input type="number" step="0.01" min="0" inputMode="decimal" value={form.amount} onChange={set('amount')} /></label>
            <label>Billed every
              <select value={form.cycle} onChange={set('cycle')}>
                {Object.keys(PER).map((c) => <option key={c} value={c}>{PER[c]}</option>)}
              </select>
            </label>
          </div>
          <label>{form.trial ? 'First charge on' : 'Next charge on'}<input type="date" value={form.next} onChange={set('next')} /></label>
          <label className="check">
            <input type="checkbox" checked={form.trial} onChange={(e) => setForm({ ...form, trial: e.target.checked })} /> This is a free trial
          </label>
          <label>How often do you use it?
            <select value={form.usage} onChange={set('usage')}>
              {USAGE.map((u, i) => <option key={u} value={i + 1}>{u}</option>)}
            </select>
          </label>
          <div className="row">
            <button className="primary">Save</button>
            <button type="button" onClick={() => { setForm(null); setMsg(''); }}>Cancel</button>
          </div>
        </form>
      )}

      {found && (
        <section className="card">
          <h2>{found.length} recurring charges found</h2>
          <p className="muted">Untick anything that is not a subscription, like rent or utilities. Dates in the file are read as YYYY-MM-DD or MM/DD/YYYY.</p>
          <ul className="list">
            {found.map((f, i) => (
              <li key={f.name}>
                <label className="check">
                  <input type="checkbox" checked={f.pick} onChange={() => setFound(found.map((x, j) => (j === i ? { ...x, pick: !x.pick } : x)))} />
                  <span><b>{f.name}</b> {money(f.amount)}/{PER[f.cycle]} <span className="muted">seen {f.count} times</span></span>
                </label>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="primary" onClick={addFound}>Add selected</button>
            <button onClick={() => setFound(null)}>Dismiss</button>
          </div>
        </section>
      )}

      {subs.length > 0 && (
        <>
          <section>
            <h2>Likely leaks</h2>
            {leaks.length ? (
              <>
                <p className="muted">You use these Never or Rarely. Cancelling all of them keeps <b>{money(leakYear)}</b> a year.</p>
                <ul className="list">
                  {leaks.map((s) => (
                    <li key={s.id} className="split"><span>{s.name}</span><b className="warn">{money(yearly(s))} a year</b></li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">Rate how often you use each subscription below. Anything you rate Never or Rarely shows up here.</p>
            )}
          </section>

          {soon.length > 0 && (
            <section>
              <h2>Charges in the next 14 days</h2>
              <ul className="list">
                {soon.map((s) => (
                  <li key={s.id} className="split">
                    <span>{s.name} {s.trial && <em className="tag">Trial converts to paid</em>}</span>
                    <span>{money(s.amount)} {when(s.days)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2>All subscriptions</h2>
            <ul className="list">{sorted.map(row)}</ul>
          </section>

          <button className="danger" onClick={() => { if (window.confirm('Delete all subscriptions and your guess?')) { setSubs([]); setGuess(null); setDraft(''); } }}>
            Delete all my data
          </button>
        </>
      )}
    </main>
  );
}
