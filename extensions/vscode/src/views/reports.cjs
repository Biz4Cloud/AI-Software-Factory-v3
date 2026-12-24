const {esc,table,form,details,tag,heading}=require('../core.cjs');
const {picker,act,press,card,page,muted,note,facts,open,moment,when}=require('../ui/parts.cjs');
const words=require('../ui/words.cjs');
/** A measured duration; a value the engine did not record is said to be missing. */
const time=ms=>{if(ms===null||ms===undefined)return 'Not recorded';const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return h?h+'h '+m+'m':m+'m '+String(s%60).padStart(2,'0')+'s';};
const selection=(id,key,from,to)=>({workflowId:id,...(key?.startsWith('phase:')?{phaseId:key.slice(6)}:key?.startsWith('task:')?{taskId:key.slice(5)}:{}),...(from?{from}:{}),...(to?{to}:{})});
/** Colour and name of a timeline part; drawn in this order, so that agent work stays visible over a wait. */
const parts=[['queue','Paused',['pause']],['wait','Waiting for you',['owner-decision','owner-acceptance']],['pink','External job',['external-submitted','external-running','external-uncertain']],['teal','Planning and investigation',['planning','investigation','coordination']],['review','Review',['verification']],['build','Building',['implementation','assistance']]];
const partOf=kind=>{const i=parts.findIndex(p=>p[2].includes(kind));return i<0?parts.length-1:i;};
const names={pause:'Paused','owner-decision':'Your answer','owner-acceptance':'Your acceptance','external-submitted':'External job, submitted','external-running':'External job, running','external-uncertain':'External job, state unknown'};
const kind=k=>names[k]||words.kind(k);

function timeline(r,titles){
 const items=r.timeline.map(x=>({...x,from:Date.parse(x.start),to:Date.parse(x.end),part:partOf(x.kind)}));
 if(!items.length)return note('Nothing has run in this period.');
 const start=Math.min(...items.map(x=>x.from)),end=Math.max(...items.map(x=>x.to)),span=Math.max(1,end-start),share=ms=>Math.round(ms/span*1e4)/100;
 const lanes=new Map(r.rows.map(t=>[t.taskId,[]]));lanes.set('',[]);
 for(const x of items){const key=x.taskId||'';if(!lanes.has(key))lanes.set(key,[]);lanes.get(key).push(x);}
 const lane=([id,list])=>'<div class="lane" data-key="'+esc(id)+'"><span>'+esc(id?titles.get(id)||id:'Whole workflow')+'</span><svg height="32" role="img" aria-label="'+esc(list.map(x=>kind(x.kind)+' '+time(x.to-x.from)).join(', '))+'">'+[...list].sort((a,b)=>a.part-b.part||a.from-b.from).map(x=>{
  const width=Math.max(.5,share(x.to-x.from));
  return '<rect class="fill-'+parts[x.part][0]+'" data-key="'+esc(x.kind+x.start+(x.id||''))+'" x="'+Math.min(share(x.from-start),100-width)+'%" y="4" width="'+width+'%" height="24" rx="5"><title>'+esc(kind(x.kind)+(x.label?', '+x.label:'')+': '+time(x.to-x.from)+', from '+when(x.start)+' to '+when(x.end))+'</title></rect>';
 }).join('')+'</svg></div>';
 return '<div class="lanes">'+[...lanes].filter(([,list])=>list.length).map(lane).join('')+'<div class="lane axis"><span></span><div>'+[0,1,2,3].map(i=>'<span>'+time(span*i/3)+'</span>').join('')+'</div></div></div>'+
  details('The same as a table',table(['Activity','Work','Start','End','Duration'],r.timeline.map(x=>[esc(kind(x.kind))+(x.label?'<small>'+esc(x.label)+'</small>':''),esc(titles.get(x.taskId)||x.taskId||'Workflow'),esc(when(x.start)),esc(when(x.end)),time(Date.parse(x.end)-Date.parse(x.start))])),'table');
}
async function render(ctx){
 const s=ctx.state,sub='Measured by the engine. Nothing here is an estimate.',workflows=await ctx.command('workflow.list');
 if(!workflows.length)return page(heading('Reports','reports',sub),'',card('Nothing to measure yet',note('Times appear here when the first plan or work request runs.')));
 const w=workflows.find(w=>w.id===s.reportWorkflow)||workflows.find(w=>w.status==='ACTIVE')||workflows.at(-1);
 s.reportWorkflow=w.id;
 const [phases,tasks]=await Promise.all([ctx.command('phase.list',{workflowId:w.id}),ctx.command('task.list',{workflowId:w.id})]);
 const scopes=[['all','Whole workflow'],...phases.map(p=>['phase:'+p.id,'Phase: '+p.title]),...tasks.map(t=>['task:'+t.id,(t.parentId?'Subtask: ':'Task: ')+t.title])];
 if(!scopes.some(x=>x[0]===s.reportScope))s.reportScope='all';
 const compared=workflows.find(x=>x.id===s.compareId&&x.id!==w.id);
 const selected=selection(w.id,s.reportScope,s.reportFrom,s.reportTo);
 const [r,c]=await Promise.all([ctx.command('report.get',selected),compared&&ctx.command('report.compare',{selections:[selected,{workflowId:compared.id}]})]),m=r.metrics;
 const titles=new Map(tasks.map(t=>[t.id,t.title])),sum=kind=>time(r.attempts.filter(a=>a.kind===kind).reduce((n,a)=>n+a.elapsedMs,0));
 const flows=workflows.map(x=>[x.id,x.title+', '+words.plain(x.status).toLowerCase()]).reverse(),windowed=s.reportFrom||s.reportTo;
 const big=(tone,ms,label)=>'<div class="big" data-key="'+label+'"><strong class="on-'+tone+'">'+time(ms)+'</strong><span class="muted">'+label+'</span></div>';
 let html='<div class="toolbar">'+picker('Workflow',flows,w.id,open('reports',{reportScope:'all',reportFrom:'',reportTo:''}),'reportWorkflow')+picker('Scope',scopes,s.reportScope,open('reports'),'reportScope')+(workflows.length>1?picker('Compare with',[['','Nothing'],...flows.filter(x=>x[0]!==w.id)],compared?.id||'',open('reports'),'compareId'):'')+'</div>';
 html+=card(r.scope.title,'<div class="bigs">'+big('pink',m.elapsedMs,'Start to finish')+big('build',m.agentSumMs,'Agent work, added up')+big('wait',m.ownerWaitMs,'Waiting for you')+big('queue',m.pauseMs,'Paused')+'</div>'+
  '<p class="muted">'+esc(r.scope.startedAt?when(r.scope.startedAt)+' to '+(r.scope.endedAt?when(r.scope.endedAt):'now'):'Not started')+(windowed?'. Only the time from '+esc(s.reportFrom?when(s.reportFrom):'the start')+' to '+esc(when(r.window.to))+' is counted.':'')+'</p>'+
  details('All measurements',facts([['Time you alone could end',time(m.ownerOnlyWaitMs)],['Start to finish without it',time(m.elapsedExcludingOwnerOnlyMs)],['Waited before the first run',time(m.preStartQueueMs)],['Waiting for external jobs',time(m.externalWaitMs)],['Worker runs, added up',time(m.workerSumMs)],['Time with a worker running',time(m.workerWallMs)],['Time with several workers',time(m.workerOverlapMs)],['Most workers at once',esc(m.workerPeak)],['Planning',sum('planning')],['Coordination',sum('coordination')],['Failed runs',esc(m.failedAttempts)],['Repeated runs',esc(m.retryAttempts)]]),'all')+
  '<details data-key="window"'+(windowed?' open':'')+'><summary>Count only part of the time</summary>'+form({action:'reportWindow'},'<div class="pair">'+moment('From','from',s.reportFrom)+moment('To','to',s.reportTo)+'</div>','Apply',windowed?act('Count everything',open('reports',{reportFrom:'',reportTo:''})):'')+'</details>',{key:'numbers',right:tag(r.scope.status)});
 const present=parts.filter((p,i)=>r.timeline.some(x=>partOf(x.kind)===i)).reverse();
 html+=card('Timeline',timeline(r,titles),{right:'<div class="legend">'+present.map(([tone,label])=>'<span><svg width="14" height="14" aria-hidden="true"><rect class="fill-'+tone+'" width="14" height="14" rx="4"></rect></svg>'+label+'</span>').join('')+'</div>'});
 if(c)html+=card('Comparison',table(['Measure',...c.reports.map(x=>x.scope.title)],[['Start to finish','elapsedMs'],['Agent work, added up','agentSumMs'],['Time you alone could end','ownerOnlyWaitMs'],['Start to finish without it','elapsedExcludingOwnerOnlyMs'],['Time with several workers','workerOverlapMs'],['Waiting for external jobs','externalWaitMs']].map(([name,key])=>[esc(name),...c.reports.map(x=>time(x.metrics[key]))]))+note(c.note));
 if(r.rows.length)html+=card('By task',table(['Task','Start to finish','Agent work','Waiting for you','External jobs','Before the first run'],r.rows.map(t=>[press('<strong>'+esc(t.title)+'</strong>'+(t.parentId?'<small>Subtask of '+esc(titles.get(t.parentId)||t.parentId)+'</small>':''),open('task',{taskId:t.taskId})),...['elapsedMs','agentSumMs','ownerWaitMs','externalWaitMs','preStartQueueMs'].map(k=>time(t.metrics[k]))])));
 if(r.attempts.length)html+=details('Every run ('+r.attempts.length+')',table(['Work','Agent','Status','Elapsed','Queue'],r.attempts.map(a=>[press('<strong>'+esc(titles.get(a.taskId)||a.taskId||'Workflow')+'</strong><small>'+esc(words.kind(a.kind))+'</small>',open('agents',{attemptId:a.id})),esc(a.profileName||a.profileId)+'<small>'+esc(a.model||'Model not recorded')+'</small>',tag(a.status),time(a.elapsedMs),time(a.queueMs)])),'runs');
 html+=details('How these numbers are measured',r.limitations.map(note).join(''),'limits');
 return page(heading('Reports','reports',sub),act('Export JSON',{action:'exportReport',selection:selected}),html);
}
const iso=(value,label)=>{if(!value)return '';const d=new Date(value);if(Number.isNaN(d.valueOf()))throw Error(label+' is not a valid date and time');return d.toISOString();};
async function handle(ctx,m){
 if(m.action==='reportWindow'){
  const from=iso(m.values.from,'From'),to=iso(m.values.to,'To');if(from&&to&&from>=to)throw Error('The start must be before the end.');
  Object.assign(ctx.state,{reportFrom:from,reportTo:to});return true;
 }
 if(m.action!=='exportReport')return false;
 const report=await ctx.command('report.export',m.selection);
 const uri=await ctx.vscode.window.showSaveDialog({filters:{JSON:['json']},defaultUri:ctx.vscode.Uri.file('factory-report.json')});
 if(!uri)return false;
 await ctx.vscode.workspace.fs.writeFile(uri,Buffer.from(JSON.stringify(report,null,2)));return true;
}
module.exports={render,handle,time};
