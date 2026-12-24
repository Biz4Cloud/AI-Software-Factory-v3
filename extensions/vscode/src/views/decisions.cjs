const {esc,duration,details,heading,field}=require('../core.cjs');
const {act,card,page,muted,note,open,pill,record,when,wide}=require('../ui/parts.cjs');
async function render(ctx){
 const [decisions,tasks,workflows]=await Promise.all([ctx.command('decision.list'),ctx.command('task.list'),ctx.command('workflow.list')]);
 const waiting=decisions.filter(d=>d.status==='PENDING'&&!['COMPLETED','CANCELLED'].includes(workflows.find(w=>w.id===d.workflowId)?.status)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)),answered=decisions.filter(d=>d.status==='ANSWERED').reverse();
 const flow=d=>workflows.find(w=>w.id===d.workflowId)?.title||d.workflowId;
 const link=t=>act(t.title,open('task',{taskId:t.id}),{kind:'link'});
 const affected=d=>{
  const t=tasks.find(t=>t.id===d.taskId);
  return t?[t,...tasks.filter(x=>x.parentId===t.id||x.dependencies?.includes(t.id))]:tasks.filter(x=>x.workflowId===d.workflowId&&(!d.phaseId||x.phaseId===d.phaseId)&&!['COMPLETED','CANCELLED'].includes(x.status));
 };
 const question=d=>{
  const about=new Map((d.optionDetails||[]).map(o=>[o.label,o.description])),list=affected(d),task=tasks.find(t=>t.id===d.taskId);
  const options=(d.options||[]).map(o=>'<label class="option"><input type="radio" name="option" value="'+esc(o)+'"><span class="grow"><b>'+esc(o)+'</b>'+(about.get(o)?'<small>'+esc(about.get(o))+'</small>':'')+(o===d.recommendedOption&&d.recommendation?'<small>'+esc(d.recommendation)+'</small>':'')+'</span>'+(o===d.recommendedOption?'<em>Recommended</em>':'')+'</label>').join('');
  return '<section data-key="'+esc(d.id)+'"><div class="actions">'+pill('wait','hand','Waiting '+duration(d.createdAt))+(task?link(task):'')+muted('in '+flow(d))+'</div><h2 class="question">'+esc(d.question)+'</h2>'+
   (d.recommendation&&!d.recommendedOption?'<p><strong>Recommendation:</strong> '+esc(d.recommendation)+'</p>':'')+
   '<form data-message="'+esc(JSON.stringify({action:'answerDecision',decisionId:d.id}))+'">'+(options?'<fieldset class="options"><legend>Choose an answer</legend>'+options+'</fieldset>':'')+field(options?'Or answer in your own words':'Your answer','answer','',{multiline:true})+'<div class="actions"><button type="submit" class="answer">Send answer</button></div></form>'+
   (d.evidence?details('Evidence',typeof d.evidence==='string'?'<p class="pre">'+esc(d.evidence)+'</p>':'<pre>'+esc(JSON.stringify(d.evidence,null,2))+'</pre>',d.id+' evidence'):'')+
   (list.length?'<p class="muted">Work that waits for it: '+list.slice(0,8).map(link).join(', ')+(list.length>8?' and '+(list.length-8)+' more':'')+'. Other work continues.</p>':'')+'</section>';
 };
 const past=answered.map(d=>details(d.question,'<p><strong>'+esc(d.answer)+'</strong></p><p class="muted">Answered '+esc(when(d.answeredAt))+' after '+duration(d.createdAt,d.answeredAt)+', '+esc(flow(d))+'</p>'+(d.options?.length?'<p class="muted">Offered: '+d.options.map(esc).join(' · ')+'</p>':'')+record(d.recommendation)+record(d.evidence,'Evidence',d.id+' evidence'),d.id)).join('');
 return page(heading('Decisions','decisions',waiting.length?waiting.length+(waiting.length===1?' question is':' questions are')+' waiting for you':'No question is waiting'),'',
  wide(waiting.map(question).join('')||'<div class="empty"><h2>Nothing is waiting for you</h2><p>When an agent needs a choice that only you can make, its question appears here and in the menu.</p></div>',card('Answered',past||note('No answers yet.'))));
}
async function handle(ctx,m){
 if(m.action!=='answerDecision')return false;
 const answer=m.values?.answer?.trim()||m.values?.option;
 if(!answer)throw Error('Choose an answer, or write your own.');
 await ctx.command('decision.answer',{id:m.decisionId,answer});return true;
}
module.exports={render,handle};
