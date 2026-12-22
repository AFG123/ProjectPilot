const test = require('node:test');
const assert = require('node:assert/strict');

test('checkout treats reconciliation and pending as unresolved without rewriting server guidance', async () => {
  const { unresolvedPaymentMessage } = await import('../client/src/components/paymentVerification.js');
  const guidance = 'Payment requires reconciliation. Please contact support before trying again.';
  assert.equal(unresolvedPaymentMessage(409, { error: guidance }), guidance);
  assert.match(unresolvedPaymentMessage(409, {}), /contact support/i);
  assert.equal(unresolvedPaymentMessage(202, { message: 'Awaiting capture' }), 'Awaiting capture');
  assert.match(unresolvedPaymentMessage(503, {}), /could not confirm/i);
  assert.equal(unresolvedPaymentMessage(200, { user: { isPaid: true } }), null);
  assert.equal(unresolvedPaymentMessage(400, { error: 'Invalid details' }), null);
});

test('deep dive receives the submitted profile paired with the returned project list despite later edits', async () => {
  const { snapshotGenerationProfile, storeGenerationForDeepDive } = await import('../client/src/pages/generationSnapshot.js');
  const form = {
    skills: [{ name: 'React', level: 'beginner' }, { name: ' ', level: 'advanced' }],
    targetRole: 'Frontend Developer',
    company: 'Example',
    timeAvailable: '3 weeks',
  };
  const profile = snapshotGenerationProfile(form);
  const sent = JSON.parse(JSON.stringify(profile));
  form.skills[0].name = 'PostgreSQL';
  form.skills[0].level = 'advanced';
  form.targetRole = 'Backend Developer';
  form.company = '';
  form.timeAvailable = '1 week';
  const projects = [{ name: 'First suggestion' }, { name: 'Second suggestion' }];
  const storage = new Map();
  storeGenerationForDeepDive({ setItem: (key, value) => storage.set(key, value) }, { profile, projects });
  assert.deepEqual(sent, {
    skills: [{ name: 'React', level: 'beginner' }],
    targetRole: 'Frontend Developer', company: 'Example', timeAvailable: '3 weeks',
  });
  assert.deepEqual(JSON.parse(storage.get('pp_profile')), sent);
  assert.deepEqual(JSON.parse(storage.get('pp_projects')), projects);
});
