import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Domain } from '../dist/domain/index.js';

function fixture(t, persistent = false) {
  const folder = persistent ? mkdtempSync(join(tmpdir(), 'factory-domain-')) : undefined;
  const path = folder ? join(folder, 'factory.sqlite') : ':memory:';
  let db = new DatabaseSync(path);
  let domain = new Domain(db);
  t.after(() => { db.close(); if (folder) rmSync(folder, { recursive: true, force: true }); });
  return {
    cmd: (command, data) => domain.execute(command, data),
    restart() { db.close(); db = new DatabaseSync(path); domain = new Domain(db); }
  };
}
const makeTask = (cmd, workflowId, id, patch = {}) => cmd('task.create', {
  id, workflowId, title: id, description: 'Implement ' + id,
  scope: { writes: [], resources: [] },
  deliverables: ['Outcome'],
  acceptanceCriteria: [{ id: 'AC', description: 'Outcome verified' }],
  executionMode: 'DIRECT', primaryAgent: 'developer', ...patch
});
const plan = (cmd, opts = {}) => cmd('workflow.create', { id: 'plan', title: 'Delivery', type: 'PLAN', ...opts });
const approveAndStart = (cmd) => {
  cmd('workflow.approve', { id: 'plan' }); cmd('workflow.start', { id: 'plan' });
};
function attempt(cmd, taskId, kind = 'implementation', profileId = 'developer') {
  const a = cmd('attempt.create', { workflowId: 'plan', taskId, kind, profileId });
  cmd('attempt.start', { id: a.id });
  return cmd('attempt.finish', { id: a.id, outcome: 'SUCCEEDED' });
}
function submit(cmd, id) {
  return cmd('task.submit', { id, outcome: 'Implementation completed', evidence: ['checked output'] });
}
function check(cmd, id, submissionId, result = 'PASS') {
  return cmd('task.check', { id, submissionId, criterionId: 'AC', result, evidence: 'Targeted check' });
}

test('authorized lifecycle, attempt versus delivery, dependencies, owner acceptance and durable history', t => {
  const { cmd, restart } = fixture(t, true);
  plan(cmd, { humanAcceptance: true });
  cmd('phase.create', { id: 'phase', workflowId: 'plan', title: 'Delivery', humanAcceptance: true });
  makeTask(cmd, 'plan', 'source', {
    phaseId: 'phase', scope: { writes: [{ repoId: 'main', path: 'src' }] }, humanAcceptance: true
  });
  makeTask(cmd, 'plan', 'consumer', { phaseId: 'phase', dependencies: ['source'] });
  assert.throws(() => cmd('workflow.start', { id: 'plan' }), { code: 'APPROVAL_REQUIRED' });
  approveAndStart(cmd);
  assert.equal(cmd('task.eligibility', { id: 'source' }).state, 'READY');
  assert.ok(cmd('task.eligibility', { id: 'consumer' }).reasons.some(r => r.code === 'DEPENDENCY'));
  const run = attempt(cmd, 'source');
  assert.equal(run.status, 'SUCCEEDED');
  assert.equal(cmd('task.get', { id: 'source' }).status, 'IN_PROGRESS');
  const candidate = submit(cmd, 'source');
  restart();
  assert.equal(cmd('attempt.get', { id: run.id }).status, 'SUCCEEDED');
  assert.equal(cmd('submission.get', { id: candidate.id }).outcome, 'Implementation completed');
  check(cmd, 'source', candidate.id, 'BLOCKED');
  assert.throws(() => cmd('task.accept', { id: 'source' }), { code: 'CHECKS_PENDING' });
  check(cmd, 'source', candidate.id);
  const self = attempt(cmd, 'source', 'verification');
  assert.throws(() => cmd('task.review', { id:'source', submissionId:candidate.id, attemptId:self.id, result:'PASS' }),{code:'STALE_EVIDENCE'});
  cmd('task.candidate',{id:'source',submissionId:candidate.id,candidateDigest:'digest'});
  assert.throws(() => cmd('task.review', { id: 'source', submissionId: candidate.id, attemptId: self.id, result: 'PASS', candidateDigest:'digest',commitMessage:'Implement source' }), { code: 'NOT_INDEPENDENT' });
  const independent = attempt(cmd, 'source', 'verification', 'reviewer');
  cmd('task.review', { id: 'source', submissionId: candidate.id, attemptId: independent.id, result: 'PASS',candidateDigest:'digest',commitMessage:'Implement source' });
  cmd('task.delivery', { id: 'source', submissionId: candidate.id, result: 'BLOCKED' });
  assert.throws(() => cmd('task.accept', { id: 'source' }), { code: 'DELIVERY_PENDING' });
  cmd('task.delivery', { id: 'source', submissionId: candidate.id, result: 'PASS' });
  assert.throws(() => cmd('task.accept', { id: 'source' }), { code: 'OWNER_ACCEPTANCE_REQUIRED' });
  cmd('task.ownerAccept', { id: 'source', submissionId: candidate.id });
  cmd('task.accept', { id: 'source' });
  assert.equal(cmd('task.eligibility', { id: 'consumer' }).state, 'READY');
  attempt(cmd, 'consumer'); const downstream = submit(cmd, 'consumer'); check(cmd, 'consumer', downstream.id);
  cmd('task.accept', { id: 'consumer' });
  assert.equal(cmd('workflow.get', { id: 'plan' }).status, 'ACTIVE');
  assert.ok(cmd('phase.accept', { id: 'phase' }).completedAt);
  assert.equal(cmd('workflow.accept', { id: 'plan' }).status, 'COMPLETED');
  assert.throws(() => cmd('task.reopen', { id: 'source', reason: 'Late defect' }), { code: 'TERMINAL_WORKFLOW' });
});

test('targeted child reopen invalidates parent and consumers while keeping sibling and historical evidence', t => {
  const { cmd } = fixture(t);
  plan(cmd);
  cmd('phase.create', { id: 'phase', workflowId: 'plan', title: 'Delivery' });
  makeTask(cmd, 'plan', 'parent', { phaseId: 'phase', executionMode: 'DECOMPOSED' });
  makeTask(cmd, 'plan', 'child1', { parentId: 'parent' });
  makeTask(cmd, 'plan', 'child2', { parentId: 'parent' });
  makeTask(cmd, 'plan', 'consumer', { dependencies: ['parent'] });
  approveAndStart(cmd);
  assert.throws(() => attempt(cmd, 'parent'), { code: 'INVALID_ADMISSION' });
  for (const id of ['child1', 'child2']) {
    attempt(cmd, id);
    assert.equal(cmd('task.get', { id: 'parent' }).status, 'IN_PROGRESS');
    const s = submit(cmd, id); check(cmd, id, s.id); cmd('task.accept', { id });
    if (id === 'child1') assert.throws(() => submit(cmd, 'parent'), { code: 'INCOMPLETE' });
  }
  const first = submit(cmd, 'parent'); check(cmd, 'parent', first.id); cmd('task.accept', { id: 'parent' });
  const sibling = cmd('task.get', { id: 'child2' });
  assert.ok(cmd('phase.get', { id: 'phase' }).completedAt);
  assert.throws(() => cmd('task.edit', { id: 'consumer', patch: { description: 'New scope' } }), { code: 'OWNER_AUTHORIZATION_REQUIRED' });
  cmd('task.edit', { id: 'consumer', patch: { description: 'New scope' }, ownerAuthorized: true });
  cmd('task.reopen', { id: 'child1', reason: 'Defect found' });
  assert.equal(cmd('task.get', { id: 'parent' }).status, 'IN_PROGRESS');
  assert.equal(cmd('task.get', { id: 'child2' }).submissionId, sibling.submissionId);
  assert.equal(cmd('task.get', { id: 'child2' }).status, 'COMPLETED');
  assert.ok(cmd('task.eligibility', { id: 'consumer' }).reasons.some(r => r.code === 'DEPENDENCY'));
  assert.equal(cmd('phase.get', { id: 'phase' }).completedAt, undefined);
  assert.equal(cmd('submission.get', { id: first.id }).taskId, 'parent');
});

test('workflow settlement is reevaluated after the last live attempt ends', t => {
  const { cmd } = fixture(t);
  plan(cmd); makeTask(cmd, 'plan', 'task'); approveAndStart(cmd);
  const coordination = cmd('attempt.create', { workflowId: 'plan', kind: 'coordination', profileId: 'coordinator' });
  cmd('attempt.start', { id: coordination.id });
  attempt(cmd, 'task'); const s = submit(cmd, 'task'); check(cmd, 'task', s.id); cmd('task.accept', { id: 'task' });
  assert.equal(cmd('workflow.get', { id: 'plan' }).status, 'ACTIVE');
  cmd('attempt.finish', { id: coordination.id, outcome: 'SUCCEEDED' });
  assert.equal(cmd('workflow.get', { id: 'plan' }).status, 'COMPLETED');
});

test('review of a previous candidate cannot be reused on corrected submission', t => {
  const { cmd } = fixture(t);
  plan(cmd); makeTask(cmd, 'plan', 'task', { requiresReview: true }); approveAndStart(cmd);
  attempt(cmd, 'task'); const first = submit(cmd, 'task');
  const firstReview = attempt(cmd, 'task', 'verification', 'reviewer');
  cmd('task.review', { id: 'task', submissionId: first.id, attemptId: firstReview.id, result: 'FAIL' });
  attempt(cmd, 'task'); const revised = submit(cmd, 'task');
  assert.throws(() => cmd('task.review', { id: 'task', submissionId: revised.id, attemptId: firstReview.id, result: 'PASS' }));
  check(cmd, 'task', revised.id);
  const fresh = attempt(cmd, 'task', 'verification', 'reviewer');
  cmd('task.review', { id: 'task', submissionId: revised.id, attemptId: fresh.id, result: 'PASS' });
  assert.equal(cmd('task.accept', { id: 'task' }).status, 'COMPLETED');
});

test('pending material decision blocks new assistance and acceptance of affected task, but not unrelated work', t => {
  const { cmd } = fixture(t);
  plan(cmd); makeTask(cmd, 'plan', 'target'); makeTask(cmd, 'plan', 'other'); approveAndStart(cmd);
  const primary = cmd('attempt.create', { workflowId: 'plan', taskId: 'target', kind: 'implementation', profileId: 'developer' });
  cmd('attempt.start', { id: primary.id });
  const d = cmd('decision.create', { workflowId: 'plan', taskId: 'target', question: 'Choose implementation', options: ['A', 'B'] });
  const helper = cmd('attempt.create', { workflowId: 'plan', taskId: 'target', kind: 'assistance', profileId: 'specialist', requesterAttemptId: primary.id });
  assert.throws(() => cmd('attempt.start', { id: helper.id }));
  assert.equal(cmd('task.eligibility', { id: 'other' }).state, 'READY');
  cmd('decision.answer', { id: d.id, answer: 'A' });
  cmd('attempt.start', { id: helper.id });
  cmd('attempt.finish', { id: helper.id, outcome: 'SUCCEEDED' });
  cmd('attempt.finish', { id: primary.id, outcome: 'SUCCEEDED' });
  const s = submit(cmd, 'target'); check(cmd, 'target', s.id);
  assert.equal(cmd('task.accept', { id: 'target' }).status, 'COMPLETED');
});

test('work requests can investigate and close without artificial tasks; another workflow must settle before switching', t => {
  const { cmd } = fixture(t);
  plan(cmd);
  makeTask(cmd, 'plan', 'existing');
  approveAndStart(cmd);
  const existingRun = cmd('attempt.create', { workflowId: 'plan', taskId: 'existing', kind: 'implementation', profileId: 'developer' });
  cmd('attempt.start', { id: existingRun.id });
  cmd('workflow.create', { id: 'request', title: 'Investigate a reported problem', type: 'REQUEST' });
  cmd('workflow.conversation', { id: 'request', role: 'OWNER', content: 'Investigate; do not modify files' });
  assert.throws(() => cmd('workflow.start', { id: 'request' }), { code: 'WORKFLOW_ACTIVE' });
  cmd('workflow.pause', { id: 'plan' });
  assert.throws(() => cmd('workflow.start', { id: 'request' }), { code: 'WORKFLOW_UNSETTLED' });
  cmd('attempt.finish', { id: existingRun.id, outcome: 'CANCELLED', reason: 'Switch work' });
  cmd('workflow.start', { id: 'request' });
  const investigation = cmd('attempt.create', { workflowId: 'request', kind: 'investigation', profileId: 'developer' });
  cmd('attempt.start', { id: investigation.id });
  cmd('attempt.finish', { id: investigation.id, outcome: 'SUCCEEDED' });
  cmd('workflow.conversation', { id: 'request', role: 'AGENT', content: 'Cause established; recommend no changes', evidence: ['actual findings'] });
  assert.equal(cmd('workflow.close', { id: 'request', findings: 'No changes needed' }).status, 'COMPLETED');
  assert.equal(cmd('task.list', { workflowId: 'request' }).length, 0);
  assert.equal(cmd('conversation.list', { workflowId: 'request' }).length, 2);
  assert.equal(cmd('workflow.resume', { id: 'plan' }).status, 'ACTIVE');
});

test('decision options carry explanations and one checked recommendation; plain text options still work', t => {
  const { cmd } = fixture(t);
  cmd('workflow.create', { id: 'plan', type: 'PLAN', title: 'Plan' });
  const ask = extra => cmd('decision.create', { workflowId: 'plan', question: 'Which?', ...extra });
  const plain = ask({ options: ['A', 'B'], recommendation: 'A is simpler' });
  assert.deepEqual(plain.options, ['A', 'B']); assert(!('optionDetails' in plain)); assert(!('recommendedOption' in plain));
  const rich = ask({ options: [{ label: 'Plain letters', description: 'Çilek becomes cilek' }, 'Keep'], recommendedOption: 'Plain letters', recommendation: 'Safe in URLs' });
  assert.deepEqual(rich.options, ['Plain letters', 'Keep']);
  assert.deepEqual(rich.optionDetails, [{ label: 'Plain letters', description: 'Çilek becomes cilek' }]);
  assert.equal(rich.recommendedOption, 'Plain letters');
  assert.deepEqual(ask({}).options, []);
  for (const [bad, message] of [
    [{ options: ['A'], recommendedOption: 'Wait' }, /exactly one of the option labels: A/],
    [{ recommendedOption: 'A' }, /none given/],
    [{ options: [{ description: 'x' }] }, /option label/],
    [{ options: [{ label: 'A', example: 'x' }] }, /Unknown option field example/],
    [{ options: [{ label: 'A', description: 'x' }, { label: 'A', description: 'y' }] }, /unique/],
    [{ options: 'A' }, /must be a list/],
  ]) assert.throws(() => ask(bad), message);
  assert.equal(cmd('decision.answer', { id: rich.id, answer: 'Keep' }).answer, 'Keep');
});
