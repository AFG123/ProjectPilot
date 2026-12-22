import { useState, useRef, useEffect } from 'react';
import { Plus, X, ArrowRight, Upload, FileText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import AuthModal from '../components/AuthModal';
import UnlockButton from '../components/UnlockButton';

import { Alert, Badge, Button, EmptyState, Field, Skeleton } from '../design/components';
import './generate.css';
import { snapshotGenerationProfile, storeGenerationForDeepDive } from './generationSnapshot';

const LEVELS = ['beginner', 'intermediate', 'advanced'];
const ROLES = ['Frontend Developer', 'Backend Developer', 'Full Stack Developer', 'Data Engineer', 'ML Engineer', 'DevOps Engineer', 'Android Developer', 'iOS Developer', 'Other'];
const PRESET_TIMES = ['1 week', '2 weeks', '1 month', '2 months'];
const DIFFICULTY_TONE = { Easy: 'success', Medium: 'warning', Hard: 'error' };

export default function GeneratePage() {
  const { user, sessionExpired, sessionFetch } = useAuth();
  const navigate = useNavigate();
  const [showAuth, setShowAuth] = useState(false);

  const [skills, setSkills] = useState([{ name: '', level: 'intermediate' }]);
  const [targetRole, setTargetRole] = useState('');
  const [inferredRole, setInferredRole] = useState('');
  const [company, setCompany] = useState('');
  const [timeAvailable, setTimeAvailable] = useState('2 weeks');
  const [customWeeks, setCustomWeeks] = useState('');
  const [useCustomTime, setUseCustomTime] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generation, setGeneration] = useState(null);
  const projects = generation?.projects ?? [];
  const [skillGap, setSkillGap] = useState('');
  const [error, setError] = useState('');

  // Resume upload state
  const [inputMode, setInputMode] = useState('manual'); // 'manual' | 'upload'
  const [uploadedFile, setUploadedFile] = useState(null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extracted, setExtracted] = useState(false); // true after successful extraction
  const fileInputRef = useRef(null);

  useEffect(() => { document.title = 'Generate Projects · ProjectPilot'; }, []);

  function addSkill() {
    if (skills.length < 6) setSkills([...skills, { name: '', level: 'intermediate' }]);
  }
  function removeSkill(i) { setSkills(skills.filter((_, idx) => idx !== i)); }
  function updateSkill(i, field, val) {
    setSkills(skills.map((s, idx) => idx === i ? { ...s, [field]: val } : s));
  }

  async function handleResumeUpload(file) {
    if (extracting || loading) return;
    if (!file || file.type !== 'application/pdf') {
      setExtractError('Please upload a PDF file.');
      return;
    }
    setUploadedFile(file);
    setExtracting(true);
    setExtractError('');
    setExtracted(false);

    // Build multipart form — backend expects field named "resume"
    const formData = new FormData();
    formData.append('resume', file);
    if (targetRole) formData.append('targetRole', targetRole);

    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/resume/extract`, {
        method: 'POST',
        credentials: 'include',
        body: formData, // no Content-Type header — browser sets it with boundary automatically
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Extraction failed');

      // Pre-fill the form with extracted data — user can still edit everything
      if (data.skills?.length) setSkills(data.skills);
      if (data.inferredRole) {
        setInferredRole(data.inferredRole);
        setTargetRole((current) => current || data.inferredRole);
      }
      if (data.skillGaps) setSkillGap(data.skillGaps);
      setExtracted(true);
    } catch (err) {
      setExtractError(err.message);
    } finally {
      setExtracting(false);
    }
  }

  const validDuration = !useCustomTime || (Number.isInteger(Number(customWeeks)) && Number(customWeeks) >= 1 && Number(customWeeks) <= 52);
  const canGenerate = skills.some((skill) => skill.name.trim()) && targetRole && validDuration;

  async function handleGenerate(e) {
    e.preventDefault();
    if (!canGenerate || loading || extracting) return;
    const profile = snapshotGenerationProfile({ skills, targetRole, company, timeAvailable: duration });

    setLoading(true);
    setError('');

    try {
      // Generation permits guests. Check an apparent session before a run
      // the student expects to save, since generation itself may return 200.
      if (user) {
        const session = await sessionFetch('/api/auth/me');
        if (session.status === 401) return;
        if (!session.ok) throw new Error('Could not check your session. Try again before generating.');
      }
      setGeneration(null);
      setSkillGap('');
      const res = await sessionFetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate');
      setGeneration({ projects: data.projects, profile });
      setSkillGap(data.skillGap || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleProjectClick(index) {
    // Store everything the deep dive page needs — no DB required yet
    if (!generation) return;
    storeGenerationForDeepDive(sessionStorage, generation);
    navigate(`/project/${index}`);
  }


  const duration = useCustomTime ? `${customWeeks} week${Number(customWeeks) === 1 ? '' : 's'}` : timeAvailable;

  return (<>
    <main className="ds pp-generate">
      <div className="ds-container">
        <header className="pp-generation-intro">
          <h1>Find your next project</h1>
          <p>Start with the skills you know and the role you want. Compare project ideas you can build and talk through in an interview.</p>
        </header>

        <div className="pp-generation-grid">
          <form className="ds-spec ds-stack pp-generation-form" onSubmit={handleGenerate}>
            <fieldset disabled={loading || extracting}>
              <legend>Your skills</legend>
              <div className="pp-input-methods" role="group" aria-label="How to add skills">
                <Button variant={inputMode === 'manual' ? 'secondary' : 'outline'} aria-pressed={inputMode === 'manual'} onClick={() => { setInputMode('manual'); setExtractError(''); }}>
                  <FileText size={16} /> Enter manually
                </Button>
                <Button variant={inputMode === 'upload' ? 'secondary' : 'outline'} aria-pressed={inputMode === 'upload'} onClick={() => { setInputMode('upload'); setExtractError(''); }}>
                  <Upload size={16} /> Upload resume
                </Button>
              </div>

              {inputMode === 'upload' && <div className="pp-resume ds-stack">
                <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" hidden onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (file) handleResumeUpload(file);
                }} />
                <div className="pp-drop-area" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleResumeUpload(file);
                }}>
                  <Button variant="outline" busy={extracting} onClick={() => fileInputRef.current?.click()}>
                    {extracting ? 'Reading resume…' : extracted ? 'Choose another PDF' : 'Choose a PDF'}
                  </Button>
                  <p>Or drop a PDF here. Maximum 5 MB.</p>
                </div>
                {extracting && <span role="status">Extracting skills from your resume.</span>}
                {extractError && <div role="alert"><Alert tone="error" title="Could not read the resume">{extractError}</Alert></div>}
                {extracted && <div role="status"><Alert tone="success" title="Resume reviewed">{uploadedFile?.name}. Review and edit the skills below.</Alert></div>}
              </div>}

              <div className="ds-stack">
                {skills.map((skill, index) => (
                  <div className="pp-skill-row" key={index}>
                    <Field label={`Skill ${index + 1}`} value={skill.name} maxLength={60} placeholder="e.g. React" onChange={(e) => updateSkill(index, 'name', e.target.value)} />
                    <Field as="select" label={`Proficiency ${index + 1}`} value={skill.level} onChange={(e) => updateSkill(index, 'level', e.target.value)}>
                      {LEVELS.map((level) => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}
                    </Field>
                    {skills.length > 1 && <Button variant="ghost" aria-label={`Remove skill ${index + 1}`} onClick={() => removeSkill(index)}><X size={16} /></Button>}
                  </div>
                ))}
                {skills.length < 6 && <div><Button variant="outline" onClick={addSkill}><Plus size={16} /> Add skill</Button></div>}
              </div>
            </fieldset>

            <fieldset disabled={loading || extracting}>
              <legend>Career preferences</legend>
              <div className="ds-stack">
                <Field as="select" label="Target developer role" value={targetRole} required onChange={(e) => setTargetRole(e.target.value)}>
                  <option value="">Choose a role</option>
                  {[...new Set([targetRole, inferredRole])].filter((role) => role && !ROLES.includes(role)).map((role) => <option key={role}>{role}</option>)}
                  {ROLES.map((role) => <option key={role}>{role}</option>)}
                </Field>
                <Field label="Time available" as="select" value={useCustomTime ? 'custom' : timeAvailable} onChange={(e) => {
                  const custom = e.target.value === 'custom';
                  setUseCustomTime(custom);
                  if (!custom) setTimeAvailable(e.target.value);
                }}>
                  {PRESET_TIMES.map((time) => <option key={time}>{time}</option>)}
                  <option value="custom">Custom duration</option>
                </Field>
                {useCustomTime && <Field label="Duration in weeks" type="number" min="1" max="52" step="1" required value={customWeeks}
                  hint="Enter a whole number from 1 to 52." error={customWeeks && !validDuration ? 'Enter a whole number from 1 to 52.' : undefined}
                  onChange={(e) => setCustomWeeks(e.target.value)} />}
                <Field label="Target company (optional)" value={company} maxLength={100} placeholder="e.g. Zoho" onChange={(e) => setCompany(e.target.value)} />
              </div>
            </fieldset>
            {!user && <div className="pp-generation-note">
              {sessionExpired && <div role="status"><Alert tone="warning" title="Your session ended">
                Your inputs are still here. Sign in again before generating to save your run, or continue as a guest.
              </Alert></div>}
              {!sessionExpired && <p>Sign in before generating if you want this run saved in My Projects.</p>}
              <Button variant="ghost" onClick={() => setShowAuth(true)}>Sign in</Button>
            </div>}
            <Button type="submit" busy={loading} disabled={!canGenerate || extracting}>
              {loading ? 'Generating projects…' : 'Generate 5 projects'}
            </Button>
          </form>

          <div className="sr-only" role="status" aria-atomic="true">{loading ? 'Generating project recommendations.' : projects.length > 0 ? `${projects.length} recommendations ready.` : ''}</div>
          <section className="pp-recommendations ds-stack" aria-labelledby="recommendations-title" aria-busy={loading}>
            <header><h2 id="recommendations-title">Project recommendations</h2>
              {projects.length > 0 && <p>{projects.length} {projects.length === 1 ? 'idea' : 'ideas'} to compare</p>}
            </header>
            {error && <div role="alert"><Alert tone="error" title="Could not generate projects">{error}</Alert></div>}
            {loading && <div className="ds-spec"><p>Finding projects for your skills and target role…</p><Skeleton label="Generating project recommendations" /></div>}
            {!loading && !error && !projects.length && <EmptyState title="Your recommendations will appear here">Add at least one skill and choose a role to get started.</EmptyState>}
            {skillGap && <Alert tone="warning" title="What to learn next">{skillGap}</Alert>}
            {projects.length > 0 && <>
              <ol className="pp-project-list pp-results-enter">
                {projects.map((project, index) => <li key={index} className="ds-spec pp-project-result">
                  <div className="pp-project-heading">
                    <h3>{project.name}</h3>
                    <div>{project.difficulty && <Badge tone={DIFFICULTY_TONE[project.difficulty]}>{project.difficulty}</Badge>}
                      {project.estimatedTime && <Badge>{project.estimatedTime}</Badge>}</div>
                  </div>
                  <p>{project.description}</p>
                  {project.techStack?.length > 0 && <ul className="ds-tags" aria-label="Technologies">
                    {project.techStack.map((tech, techIndex) => <li key={techIndex}><Badge>{tech}</Badge></li>)}
                  </ul>}
                  {project.whyItImpresses && <p><strong>Why it matters:</strong> {project.whyItImpresses}</p>}
                  <Button variant="outline" onClick={() => handleProjectClick(index)} aria-label={`View build plan for ${project.name}`}>View build plan <ArrowRight size={16} /></Button>
                </li>)}
              </ol>
              {!user?.isPaid && <div className="ds-spec pp-build-access">
                <h3>Build plans</h3>
                <p>Signed-in students get one free deep dive. A deep dive includes setup, implementation steps, common mistakes, and interview questions.</p>
                {user ? <UnlockButton label="Unlock all deep dives · ₹49" subtext="One-time · every project, forever" /> : <Button variant="outline" onClick={() => setShowAuth(true)}>Sign in for your first deep dive</Button>}
              </div>}
            </>}
          </section>
        </div>
      </div>
    </main>
    {showAuth && <AuthModal onClose={() => setShowAuth(false)} stayOnPage initialMode={sessionExpired ? 'signin' : 'signup'} />}
  </>);
}
