import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowDown, ArrowRight, BookOpen } from 'lucide-react';
import { Accordion, ProjectCard, Steps } from '../design/components';

export default function LandingPage() {
  const { hash, state, key } = useLocation();

  useEffect(() => {
    const section = hash.slice(1) || state?.scrollTo;
    if (section) document.getElementById(section)?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [hash, state, key]);

  return <div className="ds-container">
    <section className="ds-hero">
      <div>
        <span className="ds-kicker"><BookOpen size={15} aria-hidden="true" /> FOR CS AND IT STUDENTS</span>
        <h1>Turn your skills into <em>projects worth building.</em></h1>
        <p>Find project ideas based on what you know and the role you want. Learn what to tackle next, then build something you can explain in an interview.</p>
        <Link className="ds-button primary" to="/generate">Get started <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <div className="ds-hero-preview pp-preview-enter">
        <div className="ds-preview-label">SAMPLE PROJECT <span>BACKEND DEVELOPMENT</span></div>
        <ProjectCard title="Build a job queue" description="Let users upload a file and check back when it’s ready. Learn how to handle slow work in the background and recover when a task fails." technologies={['Node.js', 'PostgreSQL', 'Redis']}>
          <dl className="ds-meta"><div><dt>Level</dt><dd>Intermediate</dd></div><div><dt>Build time</dt><dd>2 weeks</dd></div></dl>
          <a className="ds-resource" href="#build-plan">See the sample build plan <ArrowDown size={15} aria-hidden="true" /></a>
        </ProjectCard>
      </div>
    </section>
    <section className="ds-section" id="how-it-works">
      <header className="ds-section-heading"><h2>How it works</h2></header>
      <ol className="pp-learning-flow">
        <li><h3>Start with your skills</h3><p>Enter the technologies you know, or upload a PDF resume and review the skills ProjectPilot finds.</p></li>
        <li><h3>Choose a target role</h3><p>Tell us the kind of developer you want to become and how much time you have to build.</p></li>
        <li><h3>Compare five project ideas</h3><p>See how each idea fits your skills, what you’d learn, and what it would take to build.</p></li>
      </ol>
    </section>
    <section className="ds-section ds-grid" id="build-plan">
      <header className="ds-section-heading"><h2>Learn by building</h2><p>A deep dive turns an idea into a sequence of tasks. Follow the build order, check common mistakes, and practice explaining your decisions before an interview.</p></header>
      <article className="ds-spec ds-stack"><h3>Sample build plan</h3>
        <Steps items={['Create a table to track jobs', 'Run a background worker', 'Retry failed tasks and log errors']} />
        <div className="pp-interview"><strong>Interview practice</strong><p>How would you prevent the same job from running twice if your worker restarts?</p></div>
      </article>
    </section>
    <section className="ds-section ds-grid" id="pricing">
      <header className="ds-section-heading"><h2>Start free</h2><p>Generate project ideas as a guest. Sign up to keep your project history and get your first full build plan free.</p></header>
      <article className="ds-spec"><h3>₹49 one-time unlock</h3><p>Unlock all detailed build plans for your account. There’s no subscription.</p><Link className="ds-button outline" to="/generate">Explore project ideas <ArrowRight size={16} aria-hidden="true" /></Link></article>
    </section>
    <section className="ds-section" id="faq">
      <header className="ds-section-heading"><h2>Frequently asked questions</h2></header>
      <div className="pp-faq">
        <Accordion title="Who is ProjectPilot for?"><p>CS and IT students looking for realistic projects for their portfolio, placements, or developer interviews.</p></Accordion>
        <Accordion title="Do I need an account to generate ideas?"><p>No. You can generate ideas as a guest. Sign in before generating if you want the results saved to your project history.</p></Accordion>
        <Accordion title="What happens to my projects when I sign out?"><p>Your account and saved project history remain available. Sign back in with the same email to access them.</p></Accordion>
        <Accordion title="What does the unlock include?"><p>The one-time payment unlocks detailed plans with setup, implementation steps, common mistakes, and interview preparation.</p></Accordion>
      </div>
    </section>
  </div>;
}
