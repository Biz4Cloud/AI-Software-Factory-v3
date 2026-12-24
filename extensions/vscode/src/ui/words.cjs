/** Plain wording for the engine's codes. An unknown code is shown as it is, never hidden. */
const reasons={
 COMPLETED:'Delivered',CANCELLED:'Cancelled',
 APPROVAL_REQUIRED:'Not approved yet',PARENT_APPROVAL_REQUIRED:'Its parent task is not approved yet',PARENT_TERMINAL:'Its parent task has ended',DECOMPOSED_PARENT:'Waits for its subtasks',
 OWNER_DECISION:'Waiting for your answer',SEMANTIC_ISSUE:'The coordinator is resolving a question',COORDINATOR_BUSY:'Waits for the coordinator',
 DEPENDENCY:'Starts after',CAPACITY:'Waits for a free worker slot',RESOURCE_CONFLICT:'Waits for files another run is using',EXTERNAL_WAIT:'Waits for an external job',EXTERNAL_UNKNOWN:'The result of an external job is not known',EXTERNAL_FAILED:'An external job failed',
 REVIEW_CONFLICT:'Waits for its files until this result is accepted',UNEXPECTED_CHANGES:'Files outside its scope were changed',NO_INDEPENDENT_REVIEWER:'No enabled profile can review it independently',
 IMPLEMENTATION_QUEUED:'Queued',AWAITING_VERIFICATION:'Waits for the review',CANDIDATE_PENDING:'The change is being recorded for the review',OWNER_ACCEPTANCE:'Waiting for your acceptance',DELIVERY_PENDING:'Being delivered',DELIVERY_WAITING:'Delivery waits for files another run is using',DELIVERY_BLOCKED:'The delivery stopped',SUBTASK_CORRECTION_REQUIRED:'The review sent it back. Choose the subtask to correct',VERIFICATION_INCOMPLETE:'Acceptance evidence is not complete',CONTINUATION_REQUIRED:'Needs another run',
 CLAUDE_NOT_AVAILABLE:'Claude Code is not ready',DOCKER_RUNNER_NOT_AVAILABLE:'The Docker worker is not ready',PROJECT_REPOSITORY_REQUIRED:'No project repository is configured',
 HOST_WORK_NOT_AUTHORIZED:'Needs your permission to work outside the container',PROFILE_UNAVAILABLE:'Its agent profile is not available',PROFILE_ROLE_MISMATCH:'Its agent profile has the wrong role',
 OTHER_WORKFLOW_ACTIVE:'Another workflow is running',OTHER_WORKFLOW_UNSETTLED:'Another workflow still has a run in progress',WORKFLOW_NOT_ACTIVE:'The workflow is not running'
};
/** Codes whose detail is an internal id or repeats the text. */
const silent=new Set(['OWNER_DECISION','SEMANTIC_ISSUE','IMPLEMENTATION_QUEUED','RESOURCE_CONFLICT','WORKFLOW_NOT_ACTIVE','PARENT_TERMINAL','DELIVERY_WAITING','CONTINUATION_REQUIRED','UNEXPECTED_CHANGES']);
const plain=s=>{const t=String(s??'').replaceAll('_',' ').toLowerCase();return t.charAt(0).toUpperCase()+t.slice(1);};
const reason=(r,titles)=>{
 const text=reasons[r.code]||plain(r.code);
 if(r.code==='DEPENDENCY')return text+' '+(titles?.get(r.detail)||r.detail);
 if(r.code==='REVIEW_CONFLICT')return text+': '+(titles?.get(r.detail)||r.detail);
 return r.detail&&!silent.has(r.code)?text+': '+(typeof r.detail==='string'?r.detail:JSON.stringify(r.detail)):text;
};
const kinds={planning:'Planning',investigation:'Investigation',coordination:'Coordination',implementation:'Implementation',assistance:'Assistance',verification:'Review'};
const kind=k=>kinds[k]||plain(k);
/** Title and tone of a recorded event; `by` groups the history: the owner's actions, agent work and reviews. */
const events={
 'task.created':['Task prepared','queue','plan','agent'],'task.edited':['Definition changed','teal','settings','you'],'task.started':['Work started','build','play','agent'],'task.submitted':['Result submitted','review','eye','agent'],
 'task.accepted':['Task completed','done','check','agent'],'task.ownerAccepted':['You accepted the result','done','check','you'],'task.reopened':['Sent back for correction','wait','refresh','you'],'task.cancelled':['Task cancelled','block','cross','you'],'task.removedFromScope':['Removed from the scope','queue','cross','you'],'task.configurationRevalidated':['Checked again after a settings change','teal','settings','you'],
 'workflow.approved':['You approved this task','done','check','you'],'attempt.queued':['Run queued','queue','clock','agent'],'attempt.started':['Run started','build','play','agent'],'attempt.finished':['Run ended','queue','stop','agent'],
 'decision.created':['Asked you a question','wait','hand','agent'],'decision.answered':['You answered','done','check','you'],'decision.withdrawn':['Question withdrawn','queue','cross','agent']
};
const event=name=>events[name]||[plain(name.replace('.',' ')),'queue','dash','agent'];
module.exports={event,plain,reason,kind};
