import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import AuthModal from '../components/AuthModal';
import UnlockButton from '../components/UnlockButton';
import { Alert, Badge, Button, CodeBlock, Skeleton } from '../design/components';
import './deep-dive.css';

const list = (value) => Array.isArray(value) ? value : [];
const text = (value) => typeof value === 'string' ? value.trim() : '';
const lines = (value) => (Array.isArray(value) ? value : [value]).map(text).filter(Boolean);

function readProject(index) {
  try {
    const projects = JSON.parse(sessionStorage.getItem('pp_projects') || '[]');
    const profile = JSON.parse(sessionStorage.getItem('pp_profile') || '{}');
    const project = list(projects)[Number(index)];
    return /^\d+$/.test(index) && project?.name && profile ? { project, profile } : null;
  } catch { return null; }
}

function TextList({ items, ordered = false }) {
  const Tag = ordered ? 'ol' : 'ul';
  return <Tag className="pp-guide-list">{items.map((item, i) => <li key={i}>{item}</li>)}</Tag>;
}

function Instructions({ how }) {
  const instructions = lines(how);
  const joined = instructions.join('\n');
  // Older plans sometimes embed fenced examples in the instructions.
  if (!joined.includes('```')) return <TextList items={instructions} ordered />;
  return <div className="ds-stack">{joined.split('```').map((part, i) => {
    if (!part.trim()) return null;
    if (i % 2 === 0) return <p key={i}>{part.trim()}</p>;
    const code = part.replace(/^\n/, '').replace(/^[\w+#-]+\n/, '').trimEnd();
    return code && <CodeBlock key={i} label="Example" code={code} />;
  })}</div>;
}

function StepText({ title, value }) {
  return text(value) ? <div><h4>{title}</h4><p>{value}</p></div> : null;
}

function BuildStep({ step, index }) {
  const code = text(step.code?.snippet) || text(step.code);
  const concepts = list(step.concepts).filter((item) => text(item?.term) || text(item?.explain));
  const files = lines(step.files_involved);
  return <details className="ds-accordion pp-build-step" open={index === 0}>
    <summary>
      <span><span className="pp-step-number">Step {step.step ?? index + 1}</span> {text(step.title)}</span>
      {text(step.estimated_time) && <Badge>{step.estimated_time}</Badge>}
      <ChevronDown className="pp-step-chevron" size={16} aria-hidden="true" />
    </summary>
    <div className="pp-step-content">
      <StepText title="Goal" value={step.goal} />
      <StepText title="What to build" value={step.what_to_build} />
      {lines(step.how).length > 0 && <div><h4>Instructions</h4><Instructions how={step.how} /></div>}
      {code && <div><h4>Code example</h4><CodeBlock label={text(step.code?.file) || 'Example'} code={code} /></div>}
      {concepts.length > 0 && <div><h4>Concepts</h4><dl>{concepts.map((item, i) => <div key={i}>
        {text(item.term) && <dt>{item.term}</dt>}{text(item.explain) && <dd>{item.explain}</dd>}
      </div>)}</dl></div>}
      <StepText title="Why it works" value={step.why_it_works} />
      <StepText title="How to verify" value={step.verify} />
      <StepText title="Troubleshooting" value={step.if_stuck} />
      {files.length > 0 && <div><h4>Files involved</h4><TextList items={files.map((file) => <code>{file}</code>)} /></div>}
    </div>
  </details>;
}

function Guide({ plan }) {
  const prerequisites = list(plan.prerequisites).filter((item) => text(item) || text(item?.concept) || text(item?.why) || text(item?.search));
  const tools = lines(plan.setup?.tools);
  const commands = lines(plan.setup?.commands);
  const folders = [['Backend', lines(plan.folder_structure?.backend)], ['Frontend', lines(plan.folder_structure?.frontend)]];
  const steps = list(plan.build_order).filter((step) => step && typeof step === 'object');
  const routes = list(plan.api_routes).filter((route) => route && typeof route === 'object');
  const tables = list(plan.database_schema).filter((table) => table && typeof table === 'object');
  const mistakes = lines(plan.common_mistakes);
  const questions = lines(plan.interview_questions);

  const sections = [
    ['prerequisites', 'Prerequisites', prerequisites.length > 0 && <ul className="pp-guide-list">{prerequisites.map((item, i) => <li key={i}>
      {typeof item === 'string' ? item : <><strong>{item.concept}</strong>{text(item.why) && <p>{item.why}</p>}
        {text(item.search) && <a className="ds-resource" href={'https://www.google.com/search?q=' + encodeURIComponent(item.search)} target="_blank" rel="noreferrer">Search: {item.search}</a>}</>}
    </li>)}</ul>],
    ['setup', 'Environment setup', (tools.length > 0 || commands.length > 0 || text(plan.setup?.run)) && <div className="ds-stack">
      {tools.length > 0 && <div><h3>Tools</h3><TextList items={tools} /></div>}
      {commands.length > 0 && <CodeBlock label="Setup commands" code={commands.join('\n')} />}
      <StepText title="Run the project" value={plan.setup?.run} />
    </div>],
    ['folders', 'Folder structure', folders.some(([, entries]) => entries.length) && <div className="ds-stack">
      {folders.map(([name, entries]) => entries.length > 0 && <div key={name}><h3>{name}</h3><TextList items={entries.map((entry) => <code>{entry}</code>)} /></div>)}
    </div>],
    ['implementation', 'Step-by-step implementation', steps.length > 0 && steps.map((step, index) => <BuildStep key={index} step={step} index={index} />)],
    ['api', 'API routes', routes.length > 0 && <ul className="pp-guide-list">{routes.map((route, i) => <li key={i}><code>{[text(route.method), text(route.path)].filter(Boolean).join(' ')}</code>{text(route.purpose) && <p>{route.purpose}</p>}</li>)}</ul>],
    ['database', 'Database schema', tables.length > 0 && <div className="ds-stack">{tables.map((table, i) => <div key={i}>
      {text(table.table_name) && <h3><code>{table.table_name}</code></h3>}
      {lines(table.key_columns).length > 0 && <TextList items={lines(table.key_columns)} />}
    </div>)}</div>],
    ['mistakes', 'Common mistakes', mistakes.length > 0 && <TextList items={mistakes} />],
    ['interview', 'Interview questions', questions.length > 0 && <TextList items={questions} ordered />],
  ].filter(([, , content]) => Boolean(content));

  if (!sections.length) return <Alert tone="info" title="No guide sections available">This plan did not return learning content.</Alert>;

  const sectionLinks = [['overview', 'Project overview'], ...sections];
  return <div className="pp-guide-layout">
    <aside className="pp-guide-sidebar">
      <nav className="pp-guide-toc pp-guide-toc-desktop" aria-label="Build guide sections">
        <strong>On this page</strong>
        {sectionLinks.map(([id, title]) => <a key={id} href={`#${id}`}>{title}</a>)}
      </nav>
      <details className="pp-guide-toc pp-guide-toc-mobile">
        <summary>On this page</summary>
        <nav aria-label="Build guide sections">
          {sectionLinks.map(([id, title]) => <a key={id} href={`#${id}`} onClick={(e) => {
            e.currentTarget.closest('details').open = false;
          }}>{title}</a>)}
        </nav>
      </details>
    </aside>
    <article className="pp-guide-reading">
      {sections.map(([id, title, content]) => <section className="pp-guide-section" id={id} key={id} aria-labelledby={id + '-title'}>
        <h2 id={id + '-title'}>{title}</h2>{content}
      </section>)}
    </article>
  </div>;
}

function AuthorizedGuide({ project, profile }) {
  const { sessionFetch } = useAuth();
  const [result, setResult] = useState(null);
  useEffect(() => {
    const request = new AbortController();

    async function loadGuide() {
      try {
        const response = await sessionFetch('/api/project/deep-dive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: request.signal,
          body: JSON.stringify({
            project, targetRole: profile.targetRole, skills: profile.skills, timeAvailable: profile.timeAvailable,
          }),
        });
        const data = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (response.status === 401) setResult({ locked: 'auth' });
        else if (response.status === 403 && data?.locked) setResult({ locked: 'limit' });
        else if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
          setResult({ error: data?.error || 'Could not load this build plan.' });
        } else setResult({ plan: data });
      } catch (error) {
        if (!request.signal.aborted) setResult({ error: error.message || 'Could not load this build plan.' });
      }
    }

    loadGuide();
    return () => request.abort();
  }, [project, profile, sessionFetch]);

  if (!result) return <GuideLoading />;
  if (result.error) return <div role="alert"><Alert tone="error" title="Could not load the build plan">{result.error}</Alert></div>;
  if (result.locked) return <LockedGuide reason={result.locked} />;
  return <Guide plan={result.plan} />;
}

function GuideLoading() {
  return <div className="ds-spec"><p>Loading your build plan…</p><Skeleton label="Loading build plan" /></div>;
}

function LockedGuide({ reason, expired = false }) {
  const [showAuth, setShowAuth] = useState(false);
  return <>
    <section className="ds-spec pp-guide-access">
      <h2>{reason === 'auth' ? expired ? 'Your session ended' : 'Sign in to see the build plan' : 'Unlock the full build plan'}</h2>
      {reason === 'auth'
        ? <><p>Your first deep dive is free. Sign in to access setup instructions, examples, and interview practice.</p><Button onClick={() => setShowAuth(true)}>Sign in</Button></>
        : <><p>You’ve used your free deep dive. A one-time payment unlocks all build plans.</p><UnlockButton label="Unlock all deep dives · ₹49" subtext="One-time · every project, forever" /></>}
    </section>
    {showAuth && <AuthModal onClose={() => setShowAuth(false)} initialMode={expired ? 'signin' : 'signup'} />}
  </>;
}

export default function DeepDivePage() {
  const { index } = useParams();
  const { key } = useLocation();
  return <ProjectDeepDive key={key + ':' + index} index={index} />;
}

function ProjectDeepDive({ index }) {
  const navigate = useNavigate();
  const { user, loading, sessionExpired, sessionCheckFailed } = useAuth();
  const [selection] = useState(() => readProject(index));
  const projectName = selection?.project.name;

  useEffect(() => {
    if (projectName) document.title = `${projectName} · ProjectPilot`;
  }, [projectName]);

  if (!selection) return <Navigate to="/generate" replace />;
  const { project, profile } = selection;
  return <main className="ds pp-deep-dive">
    <div className="ds-container">
      <header className="pp-guide-overview" id="overview">
        <nav aria-label="Project navigation">
          <Button variant="ghost" onClick={() => navigate(-1)}><ArrowLeft size={16} /> Back</Button>
        </nav>
        <h1>{project.name}</h1>
        {text(project.description) && <p>{project.description}</p>}
        <ul className="ds-tags" aria-label="Project details">
          {[project.difficulty, project.estimatedTime, ...lines(project.techStack)].filter(text).map((item, i) => <li key={i}><Badge>{item}</Badge></li>)}
        </ul>
        <StepText title="Why this project matters" value={project.whyItImpresses} />
      </header>
      {loading ? <GuideLoading /> : !user && sessionCheckFailed
        ? <div role="alert"><Alert tone="error" title="Could not check your session">Reload this page to try again.</Alert></div>
        : !user ? <LockedGuide reason="auth" expired={sessionExpired} /> :
        <AuthorizedGuide key={JSON.stringify([user.email, user.isPaid])} project={project} profile={profile} />}
    </div>
  </main>;
}
