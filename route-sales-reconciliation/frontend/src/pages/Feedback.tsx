import { FormEvent, useEffect, useState } from 'react';
import { api, cachedGet } from '../api';
import { discard, enqueue, retry, usePending, uuid } from '../offline';
import { Badge, Card, ConfirmButton, Empty, FEEDBACK_TYPE_LABEL, Field, Loaded, Msg, StatusBadge, useAction, useLoad } from '../ui';

const TYPES = Object.keys(FEEDBACK_TYPE_LABEL);
const when = (d: string | number) => new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/**
 * FSR: record customer feedback after a visit (FR-45). It is saved on the phone first and sent in the
 * background, so it works without a connection and is never duplicated (FR-46). The FSR sees whether each
 * entry is new or handled (FR-47).
 */
export function FsrFeedback() {
  const pend = usePending().filter((p) => p.kind === 'feedback');
  const s = useLoad(() => cachedGet('/feedback?limit=100'), [pend.length]);
  return (
    <>
      <FeedbackForm />
      <Card title="My feedback">
        {pend.length > 0 && (
          <div className="scroll"><table>
            <caption className="sr-only">Feedback waiting to be sent</caption>
            <tbody>{pend.map((p) => (
              <tr key={p.id}>
                <td>{p.payload.customerName}<div className="muted">{FEEDBACK_TYPE_LABEL[p.payload.type]} · {when(p.payload.recordedAt)}</div><div>{p.payload.comment}</div></td>
                <td style={{ width: 1, whiteSpace: 'nowrap' }}>{p.error
                  ? <><Badge tone="bad">{p.conflict ? 'conflict' : 'rejected'}</Badge><div className="muted">{p.error}</div>
                      <div className="row" style={{ flexWrap: 'nowrap' }}><button className="small secondary" onClick={() => void retry(p.id)}>Retry</button>
                        <ConfirmButton label="Remove" question="Remove this entry from the phone?" onConfirm={() => void discard(p.id)} /></div></>
                  : <Badge tone="warn">waiting to sync</Badge>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Loaded s={s} empty={(d: any[]) => (d.length === 0 && pend.length === 0 ? <Empty>No feedback recorded yet.</Empty> : null)}>
          {(d: any[]) => (
            <div className="scroll"><table>
              <caption className="sr-only">Feedback sent</caption>
              <thead><tr><th>Customer and comment</th><th>Status</th></tr></thead>
              <tbody>{d.map((f) => (
                <tr key={f.id}>
                  <td>{f.customerName}<div className="muted">{FEEDBACK_TYPE_LABEL[f.type]} · {when(f.recordedAt)}</div><div>{f.comment}</div></td>
                  <td><StatusBadge s={f.status} />{f.handledBy && <div className="muted">by {f.handledBy}, {when(f.handledAt)}</div>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Loaded>
      </Card>
    </>
  );
}

function FeedbackForm() {
  const [customer, setCustomer] = useState('');
  const [type, setType] = useState('');
  const [comment, setComment] = useState('');
  const [suggest, setSuggest] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    if (customer.trim().length < 2) return setSuggest([]);
    const t = setTimeout(() => api(`/customers?q=${encodeURIComponent(customer.trim())}`).then((r) => setSuggest(r.map((c: any) => c.name))).catch(() => setSuggest([])), 200);
    return () => clearTimeout(t);
  }, [customer]);
  const errors = {
    customer: !customer.trim() ? 'Enter the customer name.' : customer.trim().length > 160 ? 'At most 160 characters.' : '',
    type: !type ? 'Choose a type.' : '',
    comment: !comment.trim() ? 'Write what the customer said.' : comment.length > 1000 ? 'At most 1000 characters.' : '',
  };
  const valid = !errors.customer && !errors.type && !errors.comment;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    await enqueue('feedback', { id: uuid(), customerName: customer.trim(), type, comment: comment.trim(), recordedAt: new Date().toISOString() });
    setDone(`Saved feedback for ${customer.trim()}. It is sent automatically when there is a connection.`);
    setCustomer(''); setType(''); setComment(''); setTouched(false);
  };
  return (
    <Card title="Record customer feedback">
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="fb-cust" label="Customer" error={touched ? errors.customer : ''}>
          <input id="fb-cust" list="fb-cust-list" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Name or business" aria-invalid={touched && !!errors.customer} aria-describedby="fb-cust-err" />
          <datalist id="fb-cust-list">{suggest.map((x) => <option key={x} value={x} />)}</datalist>
        </Field>
        <fieldset className="choice">
          <legend>Type</legend>
          {TYPES.map((t) => (
            <label key={t} className="chip"><input type="radio" name="fb-type" value={t} checked={type === t} onChange={() => setType(t)} /> {FEEDBACK_TYPE_LABEL[t]}</label>
          ))}
          {touched && errors.type && <small className="field-error" role="alert">{errors.type}</small>}
        </fieldset>
        <Field id="fb-comment" label="Comment" hint={`${comment.length}/1000`} error={touched ? errors.comment : ''}>
          <textarea id="fb-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} aria-invalid={touched && !!errors.comment} />
        </Field>
        <button className="amber">Save feedback</button>
        <Msg ok={done} />
      </form>
    </Card>
  );
}

/** Agent and management: read feedback (FR-48) and mark it handled, recording who and when (FR-49). No replies. */
export function FeedbackInbox() {
  const [status, setStatus] = useState('new');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const s = useLoad(() => api(`/feedback?limit=100${status ? `&status=${status}` : ''}${type ? `&type=${type}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`), [status, type, query]);
  const a = useAction();
  const handle = (id: string) => a.run(async () => { await api(`/feedback/${id}/handled`, { method: 'POST' }); s.reload(); return 'Marked as handled.'; });
  return (
    <Card title="Customer feedback from the FSR">
      <div className="row filters">
        <div><label htmlFor="ff-status">Status</label><select id="ff-status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="new">New</option><option value="handled">Handled</option><option value="">All</option></select></div>
        <div><label htmlFor="ff-type">Type</label><select id="ff-type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{TYPES.map((t) => <option key={t} value={t}>{FEEDBACK_TYPE_LABEL[t]}</option>)}</select></div>
        <div><label htmlFor="ff-q">Search</label><input id="ff-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer or comment" /></div>
      </div>
      <Msg error={a.error} ok={a.ok} />
      <Loaded s={s} empty={(d: any[]) => (d.length === 0 ? <Empty>{status === 'new' ? 'No new feedback. Everything has been handled.' : 'No feedback matches these filters.'}</Empty> : null)}>
        {(d: any[]) => (
          <div className="scroll"><table>
            <thead><tr><th>Customer and comment</th><th>Recorded</th><th>Status</th></tr></thead>
            <tbody>{d.map((f) => (
              <tr key={f.id}>
                <td><strong>{f.customerName}</strong> <Badge>{FEEDBACK_TYPE_LABEL[f.type]}</Badge><div>{f.comment}</div></td>
                <td className="muted">{when(f.recordedAt)}<div>by {f.recordedBy}</div></td>
                <td>{f.status === 'handled'
                  ? <><StatusBadge s="handled" /><div className="muted">by {f.handledBy}, {when(f.handledAt)}</div></>
                  : <button className="small" disabled={a.busy} onClick={() => void handle(f.id)}>Mark handled</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Loaded>
    </Card>
  );
}
