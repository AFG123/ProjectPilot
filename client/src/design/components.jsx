import { useId, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Check, ChevronDown, Code2, Copy, Layers3, Menu, Moon, Sun, Terminal, X } from 'lucide-react';
import './design.css';

export function Button({ variant = 'primary', busy = false, disabled, children, type = 'button', ...props }) {
  return <button {...props} type={type} className={'ds-button ' + variant} disabled={disabled || busy} aria-busy={busy || undefined}>{busy && <span className="ds-spinner" aria-hidden="true" />}{children}</button>;
}

export function Field({ label, as: Control = 'input', error, hint, children, ...props }) {
  const id = useId();
  return <div className="ds-field"><label htmlFor={id}>{label}</label><Control {...props} id={id} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? id + '-hint' : undefined}>{Control === 'input' ? undefined : children}</Control>{(error || hint) && <small id={id + '-hint'} className={error ? 'ds-error' : ''}>{error || hint}</small>}</div>;
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={'ds-badge ' + tone}>{children}</span>;
}

export function Alert({ tone = 'info', title, children }) {
  return <div className={'ds-alert ' + tone}><strong>{title}</strong><div>{children}</div></div>;
}

export function Accordion({ title, children }) {
  return <details className="ds-accordion"><summary>{title}<ChevronDown size={16} /></summary><div>{children}</div></details>;
}

export function Tabs({ items }) {
  const [active, setActive] = useState(0);
  const id = useId();
  return <div><div className="ds-tabs" role="tablist" aria-label="Build plan">{items.map(({ label }, i) => <button key={label} id={id + '-tab-' + i} role="tab" aria-selected={active === i} aria-controls={id + '-panel-' + i} tabIndex={active === i ? 0 : -1} onClick={() => setActive(i)} onKeyDown={(e) => {
    const next = { ArrowLeft: (i + items.length - 1) % items.length, ArrowRight: (i + 1) % items.length, Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(next);
    document.getElementById(id + '-tab-' + next)?.focus();
  }}>{label}</button>)}</div>{items.map(({ label, content }, i) => <div key={label} className="ds-panel" role="tabpanel" id={id + '-panel-' + i} aria-labelledby={id + '-tab-' + i} hidden={active !== i} tabIndex={0}>{content}</div>)}</div>;
}

export function Modal({ title, trigger, children }) {
  const dialog = useRef(null);
  const id = useId();
  return <><Button variant="outline" onClick={() => dialog.current.showModal()}>{trigger}</Button><dialog className="ds-dialog" ref={dialog} aria-labelledby={id}><form method="dialog"><Button variant="ghost" aria-label="Close dialog"><X size={17} /></Button></form><h3 id={id}>{title}</h3>{children}</dialog></>;
}

export function CodeBlock({ label, code }) {
  const [status, setStatus] = useState('');
  return <div className="ds-code"><div><span><Terminal size={15} />{label}</span><Button variant="ghost" aria-label="Copy code" onClick={async () => {
    try { await navigator.clipboard.writeText(code); setStatus('Copied'); }
    catch { setStatus('Copy unavailable'); }
  }}>{status === 'Copied' ? <Check size={15} /> : <Copy size={15} />}<span aria-live="polite">{status || 'Copy'}</span></Button></div><pre><code>{code}</code></pre></div>;
}

export function Progress({ value, label }) {
  return <label className="ds-progress">{label}<progress max={100} value={value} /></label>;
}

export function EmptyState({ title, children }) {
  return <div className="ds-empty"><BookOpen size={22} /><strong>{title}</strong><p>{children}</p></div>;
}

export function Skeleton({ label }) {
  return <div className="ds-skeleton" role="status" aria-label={label}><span /><span /><span /></div>;
}

export function ProjectCard({ title, description, technologies, children }) {
  return <article className="ds-card"><div className="ds-row"><span className="ds-project-icon"><Code2 size={21} /></span><Badge tone="success">Buildable</Badge></div><h3>{title}</h3><p>{description}</p><ul className="ds-tags" aria-label="Technologies">{technologies.map((tech) => <li key={tech}><Badge>{tech}</Badge></li>)}</ul>{children}</article>;
}

export function ResourceLink({ href, children }) {
  return <a className="ds-resource" href={href}>{children}<ArrowUpRight size={15} /></a>;
}

export function Steps({ items, current }) {
  return <ol className="ds-steps">{items.map((item, i) => <li key={item} aria-current={i === current ? 'step' : undefined}><span>{i < current ? <Check size={15} aria-label="Complete" /> : i + 1}</span>{item}</li>)}</ol>;
}

const links = [['foundations', 'Foundations'], ['components', 'Components'], ['workspace', 'Workspace']];
export function Navigation({ theme, toggleTheme }) {
  return <header className="ds-header"><div className="ds-container ds-nav"><a className="ds-brand" href="#top"><Layers3 size={21} /><span>ProjectPilot</span></a><nav className="ds-nav-links" aria-label="Showcase">{links.map(([id, label]) => <a key={id} href={'#' + id}>{label}</a>)}</nav><div className="ds-nav-actions"><Button variant="ghost" aria-label="Light theme" aria-pressed={theme === 'light'} onClick={toggleTheme}>{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</Button><details className="ds-menu"><summary aria-label="Profile menu">AS</summary><div><strong>Asha Sharma</strong><a href="/saved">Saved projects</a></div></details><details className="ds-menu ds-mobile"><summary aria-label="Navigation menu"><Menu size={19} /></summary><nav aria-label="Mobile showcase">{links.map(([id, label]) => <a key={id} href={'#' + id} onClick={(e) => { e.currentTarget.closest('details').open = false; }}>{label}</a>)}</nav></details></div></div></header>;
}
