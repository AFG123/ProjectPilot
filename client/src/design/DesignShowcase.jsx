import { useState } from 'react';
import { ArrowDown, ArrowUpRight, BookOpen, Layers3 } from 'lucide-react';
import { Accordion, Alert, Button, CodeBlock, EmptyState, Field, Modal, Navigation, Progress, ProjectCard, ResourceLink, Skeleton, Steps, Tabs } from './components';

const palette = [['canvas','Canvas'],['surface','Surface'],['elevated','Elevated'],['text','Primary text'],['muted','Muted text'],['border','Border'],['accent','Primary accent'],['secondary','Secondary accent'],['success','Success'],['warning','Warning'],['error','Error'],['info','Information']];

export default function DesignShowcase() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.ppTheme || 'dark');
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.ppTheme = next;
    setTheme(next);
    try { localStorage.setItem('projectpilot-theme', next); } catch { /* Theme remains active for this visit. */ }
  }
  return <div className="ds" id="top"><a className="ds-skip" href="#main-design">Skip to content</a><Navigation theme={theme} toggleTheme={toggleTheme} />
    <main className="ds-container" id="main-design">
      <div className="ds-hero">
        <div><span className="ds-kicker"><BookOpen size={15} /> DESIGN SYSTEM</span><h1>Built for<br /> <em>the build.</em></h1><p>A visual language for turning what you know into projects you can build, explain, and take into an interview.</p><a className="ds-button primary" href="#foundations">Explore foundations <ArrowDown size={16} /></a></div>
        <div className="ds-hero-preview"><div className="ds-preview-label"><Layers3 size={15} /> PROJECT BRIEF <span>BACKEND TRACK</span></div><ProjectCard title="Build a job queue" description="Run background tasks reliably, then explain how retries and idempotency keep work from being lost." technologies={['Node.js','PostgreSQL','Redis']}><dl className="ds-meta"><div><dt>Level</dt><dd>Intermediate</dd></div><div><dt>Build time</dt><dd>2 weeks</dd></div></dl><a className="ds-resource" href="#workspace">Preview the build plan<ArrowUpRight size={15} /></a></ProjectCard></div>
      </div>
      <div className="ds-section" id="foundations"><Section title="Foundations" description="Charcoal and warm paper set the reading surface. Teal marks actions, while ochre brings emphasis to learning content." />
        <div className="ds-swatches">{palette.map(([token,label]) => <div key={token}><span style={{ background: 'var(--ds-' + token + ')' }} /><strong>{label}</strong><code>--ds-{token}</code></div>)}</div>
        <div className="ds-grid"><div className="ds-spec"><h3>Typography</h3><div className="ds-type-display">Learn by building.</div><h2>A clearer build plan</h2><p>Readable instructions, precise examples, and enough room to think.</p><code>npm run dev</code></div><div className="ds-spec"><h3>Spacing</h3><div className="ds-spacing">{[1,2,3,4,6,8,12].map(n => <div key={n}><i style={{width: n * 4}} /><code>{n * 4}px</code></div>)}</div></div></div>
      </div>
      <div className="ds-section" id="components"><Section title="Components" description="Controls and feedback for exploring ideas, entering skills, and following a plan." />
        <div className="ds-grid"><div className="ds-spec"><h3>Actions</h3><div className="ds-actions"><Button>Generate ideas</Button><Button variant="secondary">Save project</Button><Button variant="outline">Upload resume</Button><Button variant="ghost">Cancel</Button><Modal title="Remove saved project?" trigger="Review removal"><p>This preview does not remove any projects.</p><form method="dialog"><Button type="submit" variant="destructive">Close preview</Button></form></Modal><Button variant="destructive" disabled>Remove</Button><Button busy>Generating</Button></div><h3>Feedback</h3><div className="ds-stack"><Alert tone="info" title="Resume ready">Review the skills found in your resume.</Alert><Alert tone="success" title="Project saved">Find it in your workspace.</Alert><Alert tone="warning" title="Payment pending">Check your access before starting another payment.</Alert><Alert tone="error" title="Upload failed">Choose a PDF and try again.</Alert></div></div>
        <div className="ds-spec ds-stack"><h3>Project preferences</h3><Field label="Technical skills" placeholder="e.g. React, SQL" hint="Separate skills with commas." /><Field label="Target role" as="select" defaultValue="Backend developer"><option>Backend developer</option><option>Frontend developer</option><option>Full stack developer</option></Field><Field label="Learning goals" as="textarea" rows={3} placeholder="What would you like to practice?" /><Field label="Company" defaultValue="@" error="Enter a company name." /><fieldset><legend>Time available</legend><label><input type="radio" name="duration" defaultChecked /> Two weeks</label><label><input type="radio" name="duration" /> One month</label></fieldset><label><input type="checkbox" /> Include interview practice</label><div className="ds-tooltip"><Button variant="ghost" aria-describedby="scope-tip">What is project scope?</Button><span id="scope-tip" role="tooltip">The amount of work in a build plan.</span></div></div></div>
      </div>
      <div className="ds-section" id="workspace"><Section title="Developer workspace" description="A build plan should read like good documentation and make progress easy to find." />
        <div className="ds-grid"><div className="ds-spec"><h3>Build plan</h3><Tabs items={[{label:'Implementation',content:<Steps items={['Set up the database','Create a worker','Add retries and logging']} current={1} />},{label:'Interview prep',content:<p>How would you prevent duplicate processing when a worker restarts?</p>}]} /><Accordion title="Why use a queue?"><p>Move long-running work out of the request cycle so the API can respond quickly.</p></Accordion><ResourceLink href="https://nodejs.org/docs/latest/api/">Node.js API reference</ResourceLink></div><div className="ds-spec ds-stack"><h3>Workspace states</h3><CodeBlock label="Terminal" code={'npm install\nnpm run dev'} /><Progress label="Build progress · 1 of 3 steps" value={33} /><EmptyState title="No saved projects yet">Save an idea to revisit its build plan here.</EmptyState><Skeleton label="Loading project ideas" /></div></div>
      </div>
    </main>
    <footer className="ds-container ds-footer"><span>ProjectPilot · Design system</span><a href="/">Back to ProjectPilot <ArrowUpRight size={14} /></a></footer>
  </div>;
}

function Section({ title, description }) {
  return <header className="ds-section-heading"><h2>{title}</h2><p>{description}</p></header>;
}
