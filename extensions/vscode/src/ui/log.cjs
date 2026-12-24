/** Turns the recorded output of a Claude session into lines a person can read. What is left out stays in the raw output. */
const words=require('./words.cjs');
const factory={read_work:'Read the assigned work',declare_intent:'Declared the files it will use',report_progress:'Reported progress',report_blocker:'Reported a blocker',report_continuation:'Asked for another run',request_decision:'Asked you a question',propose_work:'Proposed a solution',submit_candidate:'Submitted the result',submit_review:'Submitted the review'};
const cut=(text,size)=>{const s=String(text??'').trim();return s.length>size?s.slice(0,size)+'…':s;};
const path=p=>String(p??'').replace(/^\/workspace\/[^/]+\//,'');
function used({name='',input={}}){
 if(name.startsWith('mcp__factory-task__')){
  const tool=name.slice(19),said=input.message||input.question||input.outcome||input.result||input.reason||input.proposal?.solution;
  return (factory[tool]||words.plain(tool))+(typeof said==='string'?': '+cut(said,400):'');
 }
 if(name==='Bash'||name==='PowerShell')return '$ '+cut(input.command,400);
 if(name==='Read')return 'Read '+path(input.file_path);
 if(['Edit','MultiEdit','Write','NotebookEdit'].includes(name))return 'Changed '+path(input.file_path||input.notebook_path);
 if(name==='Glob'||name==='Grep')return 'Searched for '+cut(input.pattern,120);
 if(name==='ToolSearch')return '';
 return name+(input.description?': '+cut(input.description,120):'');
}
const body=content=>typeof content==='string'?content:Array.isArray(content)?content.map(c=>c?.text||'').join('\n'):'';
/** logs: recorded lines in order. Returns {key, at, text, tone}. */
function readable(logs){
 const commands=new Set(),out=[];
 for(const [index,l] of logs.entries()){
  let n=0;const add=(text,tone='')=>{if(text)out.push({key:(l.seq??index)+'.'+n++,at:l.at,text,tone});};
  let j;try{j=JSON.parse(l.line);}catch{/* plain text, or a record that was cut at the size limit */}
  if(!j||typeof j!=='object'){
   if(!/^\{"type":"/.test(l.line))add(l.line,l.stream==='stderr'?'wait':'');
   else if(l.line.startsWith('{"type":"assistant"'))add('A long message from the agent. The raw output has its beginning.','muted');
   continue;
  }
  if(typeof j.type!=='string'){add(l.line,l.stream==='stderr'?'wait':'');continue;}
  const blocks=Array.isArray(j.message?.content)?j.message.content:typeof j.message?.content==='string'&&j.type==='assistant'?[{type:'text',text:j.message.content}]:[];
  for(const b of blocks){
   if(b?.type==='text'&&j.type==='assistant')add(b.text);
   else if(b?.type==='tool_use'){if(b.name==='Bash')commands.add(b.id);add(used(b),'build');}
   else if(b?.type==='tool_result'){const text=body(b.content);if(b.is_error)add(cut(text,600),'block');else if(commands.has(b.tool_use_id))add(text.trim().split('\n').slice(-8).join('\n').slice(-600),'muted');}
  }
  if(j.type==='result')add(j.is_error||j.subtype!=='success'?'Ended with a problem: '+(typeof j.result==='string'?cut(j.result,400):words.plain(j.subtype)):'Finished',j.is_error||j.subtype!=='success'?'block':'done');
 }
 return out;
}
module.exports={readable};
