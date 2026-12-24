import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../dist/cli/main.js', import.meta.url));

test('runtime applies project commands, protects active scope and persists configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'factory-project-runtime-'));
  const home = join(root, 'home');
  const app = join(root, 'app');
  const other = join(root, 'other');
  await Promise.all([app, other].map(path => mkdir(path)));
  const run = (...args) => exec(process.execPath, [cli, ...args, '--data-home', home]);
  const command = async (name, payload = {}) => {
    const response = JSON.parse((await run('command', name, '--json', JSON.stringify(payload))).stdout);
    assert.equal(response.ok, true);
    return response.data;
  };
  const repositories = [
    { id: 'app', path: app, kind: 'project', baseline: 'app-initial', git: { autoPush: false } },
    { id: 'other', path: other, kind: 'project', baseline: 'other-initial', git: { autoPush: false } },
  ];
  const services = [{ id: 'db', name: 'Database', environment: 'development', endpoint: 'postgresql://db.internal:5432', credentials: [{ mechanism: 'environment', reference: 'DB_CREDENTIAL', configKey: 'DB_PASSWORD' }] }];
  const revisedOther = [repositories[0], { ...repositories[1], baseline: 'other-revised' }];
  try {
    await run('runtime', 'start');
    await command('project.configure', { name: 'Integration project', repositories, services, execution: { workerImage: 'prepared-worker' } });
    const profile = await command('project.createProfile', { templateId: 'development', overrides: { name: 'Backend', systemPrompt: 'Custom complete prompt', model: 'opus' } });
    const preview = await command('project.preview', { id: profile.id, context: { taskId: 'task', attemptId: 'attempt' } });
    assert.deepEqual(preview.project.services, services);
    assert.equal(preview.task.attemptId, undefined);
    assert.equal(preview.protocol.attemptId, 'attempt');
    assert.equal(preview.systemPrompt, 'Custom complete prompt');
    const imported=await command('plan.import', { id: 'plan', title: 'Project work', sourceRef:'TaskPlan.md', tasks:[{ id: 'task', title: 'App change', description: 'Only modify application', scope: { writes: [{ repoId: 'app', path: 'src' }] }, deliverables: ['Outcome'], acceptanceCriteria: [{ id: 'AC', description: 'Outcome verified' }], executionMode: 'DIRECT', primaryAgent: profile.id }] });
    assert.equal(imported.workflow.status,'DRAFT');
    await command('plan.edit',{id:'plan',taskId:'task',patch:{description:'Modify only app source'}});
    const spare = await command('project.createProfile', { templateId: 'development' });
    assert.deepEqual(await command('project.deleteProfile', { id: spare.id }), { id: spare.id, deleted: true });
    await assert.rejects(command('project.profile', { id: spare.id }), error => /Unknown profile/.test(JSON.parse(error.stdout).error.message));
    await assert.rejects(command('project.deleteProfile', { id: spare.id }));
    const primary = (await command('task.get', { id: 'task' })).primaryAgent;
    await assert.rejects(command('project.deleteProfile', { id: primary }), error => /unfinished work: task "App change"/.test(JSON.parse(error.stdout).error.message));
    await command('workflow.approve', { id: 'plan' }); // Low-level alias applies plan validation.
    const start=JSON.parse((await run('plan','start','--json',JSON.stringify({id:'plan'}))).stdout);
    assert.equal(start.data.status,'ACTIVE');
    const report=await command('report.get',{workflowId:'plan'});
    assert.equal(report.scope.workflowId,'plan'); assert.equal(report.rows.length,1);
    await assert.rejects(command('project.configure', { repositories: [{ ...repositories[0], baseline: 'app-revised' }, repositories[1]] }), error => {
      const body = JSON.parse(error.stdout);
      return body.ok === false && /settle affected work/i.test(body.error.message);
    });
    assert.equal((await command('project.get')).repositories[0].baseline, 'app-initial');
    const unchangedScope = await command('project.configure', { repositories: revisedOther, execution: { capacity: 12 } });
    assert.equal(unchangedScope.repositories[1].baseline, 'other-revised');
    assert.equal(unchangedScope.execution.capacity, 12);
    await run('runtime', 'stop');
    await run('runtime', 'start');
    assert.equal((await command('project.get')).repositories[1].baseline, 'other-revised');
    assert.equal((await command('project.profile', { id: profile.id })).systemPrompt, 'Custom complete prompt');
    await command('workflow.pause', { id: 'plan' });
    for(const a of await command('attempt.list',{workflowId:'plan'}))if(a.status==='QUEUED')await command('scheduler.cancelQueued',{id:a.id,reason:'Test revalidation'});
    const authorized = [{ ...repositories[0], baseline: 'app-revalidated' }, revisedOther[1]];
    await assert.rejects(command('project.configure', { repositories: authorized, revalidation: { taskIds: ['other'], reason: 'Wrong scope' } }));
    await command('project.configure', { repositories: authorized, revalidation: { taskIds: ['task'], reason: 'Owner confirms updated baseline' } });
    assert.equal((await command('task.get', { id: 'task' })).status, 'PENDING');
    assert.equal((await command('project.get')).repositories[0].baseline, 'app-revalidated');
    await command('workflow.cancel', { id: 'plan', reason: 'Test lifecycle complete' });
    const revisedApp = [{ ...repositories[0], baseline: 'app-revised' }, revisedOther[1]];
    assert.equal((await command('project.configure', { repositories: revisedApp })).repositories[0].baseline, 'app-revised');
    const request=await command('request.create',{id:'request',title:'Investigate fixture',description:'Inspect source only'});
    assert.equal(request.workflow.status,'DRAFT');
    await command('request.discuss',{id:'request',content:'No index change',rejectedAlternatives:['index']});
    await assert.rejects(command('workflow.approve',{id:'request'}),error=>/request.authorize/.test(JSON.parse(error.stdout).error.message));
    const findings=await command('request.close',{id:'request',findings:'No change requested'});
    assert.equal(findings.workflow.status,'COMPLETED');assert.equal(findings.tasks.length,0);
    await command('request.create',{id:'direct',title:'Known correction',description:'Explicit direct correction'});
    const authorizedRequest=await command('request.authorize',{id:'direct',start:false,proposal:{solution:'Change app',expectedOutcome:'Build passes',tasks:[{id:'direct-work',title:'Change app',description:'Change app source',scope:{writes:[{repoId:'app',path:'src'}]},deliverables:['Source'],acceptanceCriteria:[{id:'AC',description:'Build passes'}],executionMode:'DIRECT',primaryAgent:profile.id}]}});
    assert.equal(authorizedRequest.workflow.status,'APPROVED');assert.equal(authorizedRequest.tasks.length,1);assert.equal(authorizedRequest.tasks[0].approved,true);
    await command('workflow.cancel', { id: 'direct', reason: 'No longer needed' });
    assert.equal((await command('project.deleteProfile', { id: primary })).deleted, true);
    assert.equal((await command('report.get', { workflowId: 'plan' })).rows.length, 1); // History stays readable.
  } finally {
    await run('runtime', 'stop').catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
