const {esc,button,section,table,form,field,select,details,tag,heading}=require('../core.cjs');
const time=ms=>ms===null||ms===undefined?'Not recorded':([Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(x=>String(x).padStart(2,'0')).join(':'));
const selection=(id,key,from,to)=>({workflowId:id,...(key?.startsWith('phase:')?{phaseId:key.slice(6)}:key?.startsWith('task:')?{taskId:key.slice(5)}:{}),...(from?{from}:{}),...(to?{to}:{})});
function summary(r){
 const m=r.metrics;
 return section(r.scope.title+' · '+r.scope.type,'<p>'+tag(r.scope.status)+' · '+esc(r.scope.startedAt||'Not started')+' → '+esc(r.scope.endedAt||r.generatedAt)+'</p><p>Measurement window: '+esc(r.window.from||'Scope start')+' → '+esc(r.window.to)+'</p><div class="metrics">'+[
 ['Wall elapsed',m.elapsedMs],['Agent effort sum',m.agentSumMs],['Owner wait',m.ownerWaitMs],['Elapsed excluding owner-only wait',m.elapsedExcludingOwnerOnlyMs],['Worker overlap (wall)',m.workerOverlapMs],['External wait',m.externalWaitMs],['Pause',m.pauseMs],['Pre-start queue',m.preStartQueueMs]
 ].map(([label,v])=>'<div class="metric"><strong>'+time(v)+'</strong><span>'+esc(label)+'</span></div>').join('')+'</div>'+
 '<p>Worker sum '+time(m.workerSumMs)+' · Worker active wall '+time(m.workerWallMs)+' · Peak slots '+esc(m.workerPeak)+' · Owner-only wait '+time(m.ownerOnlyWaitMs)+' · Failed '+esc(m.failedAttempts)+' · Retries '+esc(m.retryAttempts)+'</p>'+
 '<p>Planning '+time(r.attempts.filter(a=>a.kind==='planning').reduce((n,a)=>n+a.elapsedMs,0))+' · Coordinator '+time(r.attempts.filter(a=>a.kind==='coordination').reduce((n,a)=>n+a.elapsedMs,0))+'</p>');
}
async function render(ctx){
 const workflows=await ctx.command('workflow.list');
 if(!workflows.length)return heading('Reports','reports')+'<p>No workflow records yet.</p>';
 const w=workflows.find(w=>w.id===ctx.state.reportWorkflow)||workflows.find(w=>w.status==='ACTIVE')||workflows.at(-1);
 ctx.state.reportWorkflow=w.id;
 const [phases,tasks]=await Promise.all([ctx.command('phase.list',{workflowId:w.id}),ctx.command('task.list',{workflowId:w.id})]);
 const scopes=[{value:'all',label:'Whole workflow'},...phases.map(p=>({value:'phase:'+p.id,label:'Phase · '+p.title})),...tasks.map(t=>({value:'task:'+t.id,label:(t.parentId?'Subtask · ':'Task · ')+t.title}))];
 if(!scopes.some(x=>x.value===ctx.state.reportScope))ctx.state.reportScope='all';
 const selected=selection(w.id,ctx.state.reportScope,ctx.state.reportFrom,ctx.state.reportTo);
 const r=await ctx.command('report.get',selected);
 let html=heading('Reports','reports')+form({action:'reportWorkflow'},select('Workflow','workflowId',workflows.map(w=>({value:w.id,label:w.title+' · '+w.status})),w.id),'Select workflow')+
 form({action:'reportScope'},select('Report scope','scope',scopes,ctx.state.reportScope)+field('Window start (ISO timestamp, optional)','from',ctx.state.reportFrom||'')+field('Window end (ISO timestamp, optional)','to',ctx.state.reportTo||''),'Apply scope')+
 '<div class="actions">'+button('Export structured report',{action:'exportReport',selection:selected})+'</div>'+summary(r);
 html+=section('Task / subtask duration',table(['Task','Wall','Agent sum','Queue','Owner','External'],r.rows.map(t=>[button((t.parentId?'↳ ':'')+t.title,{action:'navigate',view:'task',taskId:t.taskId},{secondary:true}),time(t.metrics.elapsedMs),time(t.metrics.agentSumMs),time(t.metrics.preStartQueueMs),time(t.metrics.ownerWaitMs),time(t.metrics.externalWaitMs)])));
 html+=section('Attempts',table(['Work','Role / model','Status','Elapsed','Queue'],r.attempts.map(a=>[esc(a.taskId||'Workflow'),esc((a.profileName||a.profileId)+' / '+(a.model||'Not recorded')+' · '+a.kind),tag(a.status),time(a.elapsedMs),time(a.queueMs)])));
 html+=section('Timeline',r.timeline.length?table(['Activity','Work','Start','End','Duration'],r.timeline.map(x=>[esc(x.kind+' · '+(x.label||'')),esc(x.taskId||'Workflow'),esc(x.start),esc(x.end),time(Date.parse(x.end)-Date.parse(x.start))])):'<p>No activity intervals yet.</p>');
 if(workflows.length>1)html+=section('Compare actual scopes',form({action:'compareReport'},select('Compare with whole workflow','compareId',workflows.filter(x=>x.id!==w.id).map(x=>({value:x.id,label:x.title+' · '+x.status})),ctx.state.compareId||workflows.find(x=>x.id!==w.id).id),'Compare'));
 if(ctx.state.compareId&&ctx.state.compareId!==w.id&&workflows.some(x=>x.id===ctx.state.compareId)){
  const c=await ctx.command('report.compare',{selections:[selected,{workflowId:ctx.state.compareId}]});
  html+=section('Comparison','<p>'+esc(c.note)+'</p>'+table(['Measure',...c.reports.map(x=>x.scope.title+' · '+x.scope.type)],[
   ['Wall elapsed','elapsedMs'],['Agent sum','agentSumMs'],['Owner only wait','ownerOnlyWaitMs'],['Elapsed without owner-only wait','elapsedExcludingOwnerOnlyMs'],['Worker overlap','workerOverlapMs'],['External wait','externalWaitMs']
  ].map(([name,key])=>[esc(name),...c.reports.map(x=>time(x.metrics[key]))])));
 }
 html+=details('Measurement limitations',r.limitations.map(s=>'<p>'+esc(s)+'</p>').join(''));
 return html;
}
async function handle(ctx,m){
 const v=m.values||{};
 switch(m.action){
 case 'reportWorkflow':ctx.state.reportWorkflow=v.workflowId;ctx.state.reportScope='all';ctx.state.reportFrom='';ctx.state.reportTo='';return true;
 case 'reportScope':ctx.state.reportScope=v.scope;ctx.state.reportFrom=v.from;ctx.state.reportTo=v.to;return true;
 case 'compareReport':ctx.state.compareId=v.compareId;return true;
 case 'exportReport':{
 const report=await ctx.command('report.export',m.selection);
 const uri=await ctx.vscode.window.showSaveDialog({filters:{JSON:['json']},defaultUri:ctx.vscode.Uri.file('factory-report.json')});
 if(!uri)return false;
 await ctx.vscode.workspace.fs.writeFile(uri,Buffer.from(JSON.stringify(report,null,2)));return true;
 }
 default:return false;
 }
}
module.exports={render,handle,time};
