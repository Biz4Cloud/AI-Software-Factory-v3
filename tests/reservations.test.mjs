import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Reservations, conflicting, normalizePath } from '../dist/engine/reservations.js';
const entry = (attemptId,path,resources=[])=>({attemptId,writes:[{repoId:'project',path}],resources});
test('conflicting parent and child writes wait while independent writers proceed',()=>{
 const db=new DatabaseSync(':memory:'); const r=new Reservations(db);
 assert.deepEqual(r.acquire(entry('a','Backend/Shared')),[]);
 assert.equal(r.acquire(entry('b','Backend/Shared/x.cs'))[0].attemptId,'a');
 assert.deepEqual(r.acquire(entry('c','Frontend')),[]);
 r.release('a'); assert.deepEqual(r.acquire(entry('b','Backend/Shared/x.cs')),[]);
 assert.equal(conflicting(entry('d','BACKEND/SHARED'),r.list(),true).length,1);
 assert.throws(()=>normalizePath('../outside'));
 db.close();
});
