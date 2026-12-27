import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ProjectConfigStore } from '../dist/project/config.js';

test('project configuration, editable profiles and prepared references survive restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'factory-project-'));
  const home = join(root, 'home');
  const project = join(root, 'project');
  const reference = join(root, 'reference');
  await Promise.all([home, project, reference].map(path => mkdir(path)));
  const path = join(home, 'factory.sqlite');
  let db = new DatabaseSync(path);
  try {
    let store = new ProjectConfigStore(db, { dataHome: home });
    assert.equal(store.get().execution.capacity, 10);
    assert.equal(store.listTemplates().length, 7);
    assert.ok(store.validate().some(issue => issue.code === 'PROJECT_REPOSITORY_REQUIRED'));
    const repositories = [
      { id: 'app', path: project, kind: 'project', baseline: 'approved-app', git: { branch: 'main', remote: 'origin', autoPush: true } },
      { id: 'starter', path: reference, kind: 'reference', baseline: 'approved-template' },
    ];
    const services = [{ id: 'db', name: 'Database', environment: 'development', endpoint: 'postgresql://db.internal:5432', credentials: [{ mechanism: 'environment', reference: 'DB_CREDENTIAL', configKey: 'DB_PASSWORD' }] }];
    store.configure({ name: 'Project', repositories, services, execution: { workerImage: 'prepared-worker', capacity: 11 }, language: { documentation: 'English', communication: 'Turkish' } });
    assert.deepEqual(store.validate().map(i => i.code + ' ' + i.subject), ['REPOSITORY_NOT_TOP_FOLDER app']);
    await mkdir(join(project, '.git'));
    assert.equal(store.validate().length, 0);
    const template = store.listTemplates().find(item => item.id === 'development');
    const profile = store.createProfile('development', { name: 'Backend', systemPrompt: 'Original custom role prompt', model: 'opus', skills: ['builtin:targeted-verification'], limits: { deadlineMs: 600000, maxRetries: 1 } });
    const launched = store.snapshotProfile(profile.id);
    store.saveProfile(profile.id, { systemPrompt: 'Replacement role prompt', model: 'sonnet', skills: ['builtin:project-delivery', 'starter:skills/backend.md'], limits: { maxRetries: 2 } });
    assert.equal(launched.systemPrompt, 'Original custom role prompt');
    assert.equal(launched.model, 'opus');
    for (const model of ['two words', '--help', ' ']) assert.throws(() => store.saveProfile(profile.id, { model }), /model/i);
    assert.equal(store.getProfile(profile.id).limits.deadlineMs, 600000);
    const preview = store.preview(profile.id, { taskId: 'task-1', title: 'Implement', attemptId: 'attempt-1' });
    assert.equal(preview.systemPrompt, 'Replacement role prompt');
    assert.ok(preview.skills[0].instructions);
    assert.equal(preview.protocol.attemptId, 'attempt-1');
    assert.equal(preview.project.language.communication, 'Turkish');
    assert.equal(store.resetPrompt(profile.id).systemPrompt, template.systemPrompt);
    store.saveProfile(profile.id, { enabled: false });
    assert.throws(() => store.snapshotProfile(profile.id), /disabled/i);
    assert.equal(store.getProfile(profile.id).enabled, false);
    assert.equal(store.listTemplates().find(item => item.id === 'development').systemPrompt, template.systemPrompt);
    db.close();
    db = new DatabaseSync(path);
    store = new ProjectConfigStore(db, { dataHome: home });
    assert.equal(store.get().name, 'Project');
    assert.equal(store.get().repositories[1].kind, 'reference');
    assert.deepEqual(store.get().services, services);
    assert.equal(store.get().execution.capacity, 11);
    assert.equal(store.getProfile(profile.id).enabled, false);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('material configuration changes respect settlement and stored definitions contain references, not secret fields', () => {
  const db = new DatabaseSync(':memory:');
  try {
    let settled = true;
    const store = new ProjectConfigStore(db, { canChangeMaterial: () => settled });
    const original = { id: 'cache', name: 'Cache', environment: 'development', endpoint: 'redis://cache.internal:6379', credentials: [{ mechanism: 'environment', reference: 'CACHE_TOKEN', configKey: 'CACHE_TOKEN' }] };
    store.configure({ services: [original] });
    settled = false;
    assert.throws(() => store.configure({ services: [{ ...original, endpoint: 'redis://other.internal:6379' }] }), /settle affected work/i);
    assert.deepEqual(store.get().services, [original]);
    store.configure({ execution: { capacity: 22 } });
    assert.equal(store.get().execution.capacity, 22);
    store.saveProfile('development', { model: 'opus' });
    assert.equal(store.getProfile('development').model, 'opus');
    settled = true;
    assert.equal(store.configure({ services: [{ ...original, environment: 'test' }] }).services[0].environment, 'test');
    assert.throws(() => store.configure({ services: [{ ...original, endpoint: 'redis://user:secret@cache.internal:6379' }] }), /embed credentials/i);
    // A Git address may name the account to use, but never carry its password or token.
    const remote = value => store.configure({ repositories: [{ id: 'app', path: process.cwd(), kind: 'project', baseline: 'approved', git: { branch: 'main', remote: value, autoPush: true } }] });
    for (const good of ['https://someone@github.com/team/app.git', 'ssh://git@github.com/team/app.git', 'git@github.com:team/app.git']) { remote(good); assert.equal(store.get().repositories[0].git.remote, good); }
    for (const bad of ['https://someone:secret@github.com/team/app.git', 'https://ghp_abc123@github.com/team/app.git', 'https://github_pat_abc@github.com/team/app.git', 'https://glpat-abc@gitlab.com/team/app.git', 'https://' + 'a1'.repeat(20) + '@github.com/team/app.git']) assert.throws(() => remote(bad), /embed credentials/i);
    assert.throws(() => store.configure({ services: [{ ...original, credentials: [{ ...original.credentials[0], value: 'secret' }] }] }), /unknown credential reference field/i);
    assert.throws(() => store.configure({ policy: { independentReview: false } }), /independent review/i);
  } finally {
    db.close();
  }
});
