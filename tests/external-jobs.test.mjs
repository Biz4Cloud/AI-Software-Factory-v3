import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExternalJobStore } from '../dist/runtime/external-jobs.js';

test('external job references survive restart; uncertain submission and production require explicit reconciliation', async () => {
  const dir=await mkdtemp(join(tmpdir(),'factory-external-'));
  const path=join(dir,'jobs.sqlite');
  let db=new DatabaseSync(path);
  const intent={workflowId:'workflow',taskId:'task',attemptId:'attempt',provider:'prepared-tool',target:'test-build',environment:'test',submissionKey:'build-once'};
  try {
    let jobs=new ExternalJobStore(db);
    jobs.configureObserver({provider:'prepared-tool',executable:process.execPath,args:['-e','process.stdout.write(JSON.stringify({operationRef:process.argv[1],status:"SUCCEEDED"}))','{operationRef}'],cwd:dir,intervalMs:1000,maxChecks:2});
    const original=jobs.begin(intent);
    assert.equal(original.created,true);
    assert.equal(jobs.begin({...intent,attemptId:'second-attempt'}).created,false);
    db.close();db=new DatabaseSync(path);jobs=new ExternalJobStore(db);
    assert.equal(jobs.reconcile()[0].status,'UNKNOWN');
    assert.equal(jobs.begin(intent).created,false);
    assert.equal(jobs.begin({...intent,submissionKey:'another-key'}).job.id,original.job.id);
    assert.equal(jobs.begin({...intent,submissionKey:'another-key'}).created,false);
    assert.equal((await jobs.observeDue()).length,0);
    assert.throws(()=>jobs.retryObservation(original.job.id,'Retry'), /actual provider reference/);
    assert.throws(()=>jobs.attachReference(original.job.id,'--delete'),/non-secret provider operation identifier/);
    const recorded=jobs.attachReference(original.job.id,'provider-reference');
    assert.equal(recorded.status,'SUBMITTED');
    assert.throws(()=>jobs.attachReference(original.job.id,'another-reference'),/different reference/);
    db.close();db=new DatabaseSync(path);jobs=new ExternalJobStore(db);
    // Local deterministic status-command fixture only; this is not real provider validation.
    const results=await jobs.observeDue();
    assert.equal(results[0].status,'SUCCEEDED');
    assert.equal(jobs.get(original.job.id).operationRef,'provider-reference');
    assert.equal(jobs.get(original.job.id).observations,1);
    assert.equal((await jobs.observeDue()).length,0);
    assert.ok(jobs.events(original.job.id).some(e=>e.kind==='submission.uncertain'));
    const production={...intent,target:'production-build',environment:'production',submissionKey:'production-once'};
    assert.throws(()=>jobs.begin(production),/Production authorization ID/);
    const authorization=jobs.authorizeProduction({workflowId:'workflow',taskId:'task',provider:'prepared-tool',target:'production-build',reason:'Fixture release authorization; no deployment'});
    const prod=jobs.begin({...production,productionAuthorizationId:authorization.id});
    assert.equal(prod.job.productionAuthorizationId,authorization.id);
    assert.equal(jobs.settleAttempt('attempt').find(j=>j.id===prod.job.id).status,'UNKNOWN');
    assert.equal(jobs.begin({...production,submissionKey:'production-again',productionAuthorizationId:authorization.id}).created,false);
  } finally {db.close();await rm(dir,{recursive:true,force:true});}
});

test('invalid or uncertain status output never becomes success or initiates another submission', async () => {
  const dir=await mkdtemp(join(tmpdir(),'factory-status-'));
  const db=new DatabaseSync(':memory:');
  try {
    const script=join(dir,'status.cjs');
    await writeFile(script,'console.log(JSON.stringify({operationRef:"wrong-operation",status:"SUCCEEDED"}));');
    const secret='fixture-status-consumer-secret';
    const jobs=new ExternalJobStore(db,{consumerEnvironment:async()=>({PROVIDER_TOKEN:secret})});
    jobs.configureObserver({provider:'tool',executable:process.execPath,args:[script,'{operationRef}'],cwd:dir,maxChecks:2});
    const job=jobs.begin({workflowId:'workflow',taskId:'task',attemptId:'attempt',provider:'tool',target:'test',environment:'test',submissionKey:'one'}).job;
    jobs.attachReference(job.id,'actual-operation');
    assert.equal((await jobs.observe(job.id)).status,'UNKNOWN');
    assert.equal(jobs.get(job.id).operationRef,'actual-operation');
    assert.ok(!JSON.stringify(jobs.events(job.id)).includes(secret));
    assert.ok(!JSON.stringify(jobs.list()).includes(secret));
    await writeFile(script,'if(process.env.PROVIDER_TOKEN!=="fixture-status-consumer-secret") process.exit(1);console.log(JSON.stringify({operationRef:process.argv[2],status:"FAILED"}));');
    jobs.retryObservation(job.id,'Fixed status tooling');
    assert.equal((await jobs.observe(job.id)).status,'FAILED');
    assert.equal(jobs.list().length,1);
  } finally {db.close();await rm(dir,{recursive:true,force:true});}
});
