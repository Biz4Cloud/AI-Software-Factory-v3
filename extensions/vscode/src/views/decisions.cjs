const {esc,button,command,section,form,field,tag,details,json,duration,heading}=require('../core.cjs');
async function render(ctx){
 const [decisions,tasks,workflows]=await Promise.all([ctx.command('decision.list'),ctx.command('task.list'),ctx.command('workflow.list')]);
 const pending=decisions.filter(d=>d.status==='PENDING');
 function card(d){
  const t=tasks.find(t=>t.id===d.taskId),w=workflows.find(w=>w.id===d.workflowId);
  const affected=t?tasks.filter(x=>x.id===t.id||x.parentId===t.id||x.dependencies.includes(t.id)):tasks.filter(x=>x.workflowId===d.workflowId&&(!d.phaseId||x.phaseId===d.phaseId));
  return section(d.question,tag(d.status)+' <span class="muted">'+duration(d.createdAt,d.answeredAt)+'</span><p>'+esc(w?.title||d.workflowId)+'</p>'+
   (d.recommendation?'<p><strong>Recommendation:</strong> '+esc(d.recommendation)+'</p>':'')+
   (d.evidence?details('Evidence',json(d.evidence)):'')+
   '<p>Applicable work: '+affected.map(x=>button(x.id,{action:'navigate',view:'task',taskId:x.id},{secondary:true})).join(' ')+'</p>'+
   (d.status==='PENDING'?'<div class="actions">'+(d.options||[]).map(answer=>command(answer,'decision.answer',{id:d.id,answer})).join('')+'</div>'+
    form({action:'answerDecision',decisionId:d.id},field('Alternative answer or clarification','answer','',{multiline:true}),'Submit answer'):'<p><strong>Answer:</strong> '+esc(d.answer)+'</p>'),d.id);
 }
 return heading('Decisions','decisions',pending.length+' pending')+(pending.length?pending.map(card).join(''):'<p>No pending owner decisions.</p>')+
  (decisions.some(d=>d.status!=='PENDING')?details('Answered decisions',decisions.filter(d=>d.status!=='PENDING').map(card).join('')):'');
}
async function handle(ctx,m){if(m.action!=='answerDecision')return false;await ctx.command('decision.answer',{id:m.decisionId,answer:m.values?.answer});return true;}
module.exports={render,handle};
