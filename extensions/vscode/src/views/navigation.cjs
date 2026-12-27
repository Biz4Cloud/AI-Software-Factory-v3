const {esc,icon,duration}=require('../core.cjs');
const {act,press,open}=require('../ui/parts.cjs');
const items=[['overview','Overview','build'],['plan','Task Plan','review'],['requests','Work Requests','teal'],['decisions','Decisions','wait'],['agents','Agents & Logs','done'],['reports','Reports','pink'],['settings','Settings','queue']];
/** Where the owner accepts a finished task, phase, plan or request. */
const acceptAt=a=>a.kind==='task'?open('task',{taskId:a.id}):open(a.workflowType==='REQUEST'?'requests':'plan',{planId:a.workflowId,requestId:a.workflowId});
/** An empty setting means the engine's default folder; an engine that was started with another one then looks stopped. */
const defaultHome=(runtime,setting)=>runtime?.state==='STOPPED'&&!setting?'<p>The VS Code setting <strong>Data Home</strong> is empty, so Factory looks in its default folder. If you started it with another folder, enter that folder in the setting instead of starting it here.</p>'+act('Open the setting',{action:'dataHomeSetting'}):'';
const startable=s=>s==='STOPPED'||s==='UNREACHABLE';

/** The left menu: what runs, what waits for the owner and where to go. It is drawn from the last read, also when that is old. */
function render({runtime,overview:o,problem,readAt,projectName,view,busy,dataHome}){
 const state=problem?'UNREACHABLE':runtime?.state,live=state==='RUNNING';
 const idle=live&&o&&!o.running.length&&o.workflow?.status!=='ACTIVE';
 const label={RUNNING:o?.workflow?.status==='PAUSED'?'Running, work is paused':idle?'Running, no active work':'Running',STOPPED:'Stopped',UNREACHABLE:'Not reachable',RECOVERING:'Starting',STOPPING:'Stopping'}[state]||'Reading…';
 const tone=live?'done':state==='UNREACHABLE'?'block':'queue';
 const stale=!live&&o?'<p class="muted">Below is the last known state, read at '+esc(readAt)+'.</p>':'';
 let html='<div class="brand"><span class="logo">'+icon('factory',22)+'</span><div><strong>'+esc(projectName||'Factory')+'</strong><span class="run on-'+tone+'"><i></i>'+esc(label)+'</span></div></div>';
 if(problem)html+='<div class="side-card block" data-key="problem"><p>'+esc(problem)+'</p></div>';
 else if(startable(state))html+='<div class="side-card" data-key="start"><p>'+(state==='STOPPED'?'The runtime is stopped. Start it to see live work.':esc(runtime.reason||'The runtime does not answer.'))+'</p>'+stale+defaultHome(runtime,dataHome)+act(busy?'Working…':'Start runtime',{action:'runtime',command:'runtime start'},{kind:'primary',icon:'play',disabled:busy})+'</div>';
 const waiting=o?.decisions||[],ready=o?.acceptances||[],all=[...waiting.map(d=>({at:d.createdAt,text:d.question,label:'Answer',go:open('decisions')})),...ready.map(a=>({at:a.since||'',text:a.title+' is ready for you to accept',label:'Review and accept',go:acceptAt(a)}))].sort((a,b)=>a.at.localeCompare(b.at)),first=all[0];
 if(live&&first)html+='<div class="side-card wait" data-key="waiting"><strong>'+icon('hand')+'Waiting for you'+(first.at?' · '+esc(duration(first.at).replace(/ \d+s$/,'')):'')+'</strong><p>'+esc(first.text)+'</p>'+(all.length>1?'<p>'+(all.length-1)+' more</p>':'')+act(first.label,first.go,{kind:'answer'})+'</div>';
 const w=o?.workflow,running=o?.running||[];
 const progress=w?.progress.total?w.progress.completed+'/'+w.progress.total:'';
 const badge={plan:w?.type==='PLAN'?progress:'',requests:w?.type==='REQUEST'?progress:'',decisions:waiting.length||'',agents:running.length||''};
 const spoken={plan:'tasks delivered',requests:'tasks delivered',decisions:'waiting',agents:'running'};
 const item=([id,text,color])=>'<button type="button" class="item" data-key="'+id+'" data-message="'+esc(JSON.stringify(open(id)))+'"'+(view===id?' aria-current="page"':'')+'><span class="tile small '+color+'">'+icon(id,17)+'</span><span class="grow">'+esc(text)+'</span>'+(badge[id]?'<span class="badge'+(id==='decisions'?' loud':'')+'" title="'+badge[id]+' '+spoken[id]+'">'+esc(badge[id])+'</span>':'')+'</button>';
 html+='<nav aria-label="Factory"><h2>Work</h2>'+items.slice(0,4).map(item).join('')+'<h2>Observe</h2>'+items.slice(4).map(item).join('')+'</nav>';
 if(live&&running.length)html+='<div class="now" data-key="now"><div class="title"><h2>Working now</h2><span class="muted">'+o.slots.used+' of '+o.slots.capacity+' slots</span></div>'+running.map(a=>press(icon(a.kind==='verification'?'eye':'play',15)+'<span class="grow">'+esc(a.taskTitle||a.profileName)+'</span><span class="muted mono">'+duration(a.startedAt)+'</span>',open('agents',{attemptId:a.attemptId}),a.kind==='verification'?'on-review':'on-build')).join('')+'</div>';
 return html;
}
module.exports={render,startable,acceptAt,defaultHome};
