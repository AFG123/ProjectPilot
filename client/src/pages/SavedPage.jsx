import { Fragment, useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import UnlockButton from '../components/UnlockButton';
import { Alert, Badge, Button, EmptyState, Skeleton } from '../design/components';
import './saved.css';

const CACHE_KEY = 'pp_generations_cache';
const DIFFICULTY_TONE = { Easy: 'success', Medium: 'warning', Hard: 'error' };

function readCache() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
    return Array.isArray(cached?.generations) ? cached : null;
  } catch { return null; }
}

function GenerationDate({ value }) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return <time dateTime={date.toISOString()}>{date.toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
  })}</time>;
}

function Difficulty({ value }) {
  return value ? <Badge tone={DIFFICULTY_TONE[value]}>{value}</Badge> : null;
}

function GenerationCard({ generation, open, panelId, onToggle }) {
  const { projects = [], skills, target_role: role, time_available: duration, created_at: date, skill_gap: gap } = generation;
  const headingId = useId();
  return <article className="ds-spec pp-run-card" aria-labelledby={headingId}>
    <header>
      <div className="pp-run-meta"><GenerationDate value={date} />{duration && <span>{duration}</span>}</div>
      <h3 id={headingId}>{role}</h3>
      <p>{projects.length} {projects.length === 1 ? 'project' : 'projects'}</p>
    </header>
    {skills?.length > 0 && <ul className="ds-tags" aria-label="Skills entered">
      {skills.map(({ name, level }, index) => <li key={index}><Badge>{name}{level && ' · ' + level}</Badge></li>)}
    </ul>}
    {projects.length > 0 && <ul className="pp-run-preview" aria-label="Project preview">
      {projects.slice(0, 3).map((project, index) => <li key={index}><span>{project.name}</span><Difficulty value={project.difficulty} /></li>)}
    </ul>}
    {gap && <Alert tone="warning" title="What to learn next">{gap}</Alert>}
    <Button variant={open ? 'secondary' : 'outline'} aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
      {open ? 'Close generation' : 'Open generation'} <ChevronDown size={16} aria-hidden="true" />
    </Button>
  </article>;
}

function GenerationDetail({ generation, id, paid, freeProject, onOpenProject }) {
  const { projects = [], target_role: role, created_at: date } = generation;
  return <section className="ds-spec pp-run-detail" id={id} aria-labelledby={id + '-heading'}>
    <header><h3 id={id + '-heading'}>{role} recommendations</h3><GenerationDate value={date} /></header>
    {projects.length === 0 ? <p>This generation has no project recommendations.</p> :
      <ol className="pp-library-projects">
        {projects.map((project, index) => {
          const unlocked = paid || project.name === freeProject;
          return <li key={index}>
            <div className="pp-library-project-heading">
              <h4>{project.name}</h4>
              <div className="pp-run-meta"><Difficulty value={project.difficulty} />
                {project.estimatedTime && <Badge>{project.estimatedTime}</Badge>}
                {unlocked && <Badge tone="success">Unlocked</Badge>}
              </div>
            </div>
            {project.description && <p>{project.description}</p>}
            {project.techStack?.length > 0 && <ul className="ds-tags" aria-label="Technologies">
              {project.techStack.map((tech, techIndex) => <li key={techIndex}><Badge>{tech}</Badge></li>)}
            </ul>}
            <Button variant="outline" onClick={() => onOpenProject(generation, index)}
              aria-label={`${unlocked ? 'Open' : 'Preview'} build plan for ${project.name}`}>
              {unlocked ? 'Open build plan' : 'Preview build plan'} <ArrowRight size={16} aria-hidden="true" />
            </Button>
          </li>;
        })}
      </ol>}
  </section>;
}

export default function SavedPage() {
  const { user, loading: authLoading, sessionExpired, sessionCheckFailed, sessionFetch } = useAuth();
  const navigate = useNavigate();
  const [history, setHistory] = useState(readCache);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [retry, setRetry] = useState(0);
  const generations = history?.generations || [];

  useEffect(() => { document.title = 'My Projects · ProjectPilot'; }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user) return;
    const controller = new AbortController();

    async function loadHistory() {
      try {
        const response = await sessionFetch('/api/generations', {
          signal: controller.signal,
        });
        if (response.status === 401) return;
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.generations)) {
          throw new Error(data?.error || 'Could not load your project history.');
        }
        if (controller.signal.aborted) return;
        const result = { generations: data.generations, freeDeepDiveProject: data.freeDeepDiveProject ?? null };
        setHistory(result);
        setError('');
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(result)); } catch { /* History remains available this visit. */ }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem.message);
      }
    }

    loadHistory();
    return () => controller.abort();
  }, [user, authLoading, sessionFetch, retry]);

  function openProject(generation, index) {
    sessionStorage.setItem('pp_projects', JSON.stringify(generation.projects));
    sessionStorage.setItem('pp_profile', JSON.stringify({
      skills: generation.skills,
      targetRole: generation.target_role,
      company: generation.company || '',
      timeAvailable: generation.time_available,
    }));
    navigate(`/project/${index}`);
  }

  return <main className="ds pp-saved">
    <div className="ds-container">
      <header className="pp-library-intro">
        <div><h1>My Projects</h1><p>Revisit ideas you generated while signed in and open their build plans.</p></div>
        <Link className="ds-button primary" to="/generate">Generate new projects <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>

      {!authLoading && !user ? <div role="status"><Alert tone={sessionCheckFailed ? 'error' : 'info'}
        title={sessionCheckFailed ? 'Could not check your session' : sessionExpired ? 'Your session ended' : 'Sign in to view My Projects'}>
        <p>{sessionCheckFailed ? 'Reload this page to try again.' : 'Sign in to see your saved project history.'}</p>
        {!sessionCheckFailed && <Link className="ds-button outline" to="/login">Sign in</Link>}
      </Alert></div> : authLoading || (!history && !error) ? <div className="ds-spec"><Skeleton label="Loading your project history" /></div> : <>
        {error && <div role="alert"><Alert tone="error" title="Could not refresh your project history">
          <p>{error}{generations.length > 0 && ' The runs shown below are from your last successful load.'}</p>
          <Button variant="outline" onClick={() => { setError(''); setRetry((value) => value + 1); }}>Try again</Button>
        </Alert></div>}
        {!error && generations.length === 0 && <EmptyState title="Your library is empty">Generate your first set of project ideas to see it here.</EmptyState>}

        {generations.length > 0 && <section className="pp-library-section" aria-labelledby="recent-runs">
          <h2 id="recent-runs">Recent generations</h2>
          <div className="pp-run-grid">
            {generations.map((generation) => {
              const panelId = 'generation-' + generation.id;
              const open = expanded === generation.id;
              return <Fragment key={generation.id}>
                <GenerationCard generation={generation} open={open} panelId={panelId}
                  onToggle={() => setExpanded(open ? null : generation.id)} />
                <div className="pp-run-panel" id={panelId} hidden={!open}>
                  {open && <GenerationDetail generation={generation} id={panelId + '-detail'}
                    paid={user.isPaid} freeProject={history.freeDeepDiveProject} onOpenProject={openProject} />}
                </div>
              </Fragment>;
            })}
          </div>
          {!user.isPaid && <aside className="ds-spec pp-library-unlock">
            <div><h3>Full build plans</h3><p>Eligible students get their first deep dive free. Unlock every build plan with a one-time payment.</p></div>
            <UnlockButton label="Unlock all deep dives · ₹49" subtext="One-time payment" />
          </aside>}
        </section>}
      </>}
    </div>
  </main>;
}
