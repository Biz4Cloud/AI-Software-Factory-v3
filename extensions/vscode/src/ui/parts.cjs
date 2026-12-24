/** Building blocks of the pages. Text arguments are escaped; arguments named html are not. */
const {esc,attr,data,icon,tag,details,json}=require('../core.cjs');
const words=require('./words.cjs');
const act=(label,message,{kind='secondary',icon:name,disabled=false}={})=>'<button type="button" class="'+kind+'" data-message="'+data(message)+'"'+(disabled?' disabled':'')+'>'+(name?icon(name,15):'')+esc(label)+'</button>';
const run=(label,command,input,options)=>act(label,{action:'command',command,input},options);
/** A whole surface that can be pressed. */
const press=(html,message,cls='',label)=>'<button type="button" class="press '+cls+'" data-message="'+data(message)+'"'+(label?' aria-label="'+attr(label)+'"':'')+'>'+html+'</button>';
const card=(title,html,{right='',key=title,cls=''}={})=>'<section data-key="'+attr(key)+'"'+(cls?' class="'+cls+'"':'')+'><div class="title"><h2>'+esc(title)+'</h2>'+right+'</div>'+html+'</section>';
const banner=(tone,name,title,html,actions='',key=title)=>'<section class="banner '+tone+'" data-key="'+attr(key)+'">'+icon(name,24)+'<div class="grow"><h2>'+esc(title)+'</h2>'+html+'</div>'+(actions?'<div class="actions">'+actions+'</div>':'')+'</section>';
const pill=(tone,name,label)=>'<span class="tag '+tone+'">'+icon(name,13)+esc(label)+'</span>';
/** Status of a task as the owner reads it: a question or a missing approval matters more than the engine state. */
const accepting=entry=>!!entry?.reasons?.some(r=>r.code==='OWNER_ACCEPTANCE');
const taskTag=(t,entry,asked)=>asked||accepting(entry)?pill('wait','hand','Waiting for you'):!t.approved&&t.status==='PENDING'?pill('queue','dash','Not approved'):tag(!entry||entry.state==='TERMINAL'||t.status==='IN_REVIEW'&&entry.state!=='BLOCKED'?t.status:entry.state);
const check=(label,name,checked,help='',value)=>'<label class="checkbox"><input type="checkbox" name="'+attr(name)+'"'+(value===undefined?'':' data-kind="list" value="'+attr(value)+'"')+(checked?' checked':'')+'><span><b>'+esc(label)+'</b>'+(help?'<small>'+esc(help)+'</small>':'')+'</span></label>';
/** Opens the chosen item: the value is sent with the message under `name`. options: [value, label] */
const picker=(label,options,value,message,name)=>'<label class="picker"><span>'+esc(label)+'</span><select data-pick="'+attr(name)+'" data-message="'+data(message)+'">'+options.map(([v,text])=>'<option value="'+attr(v)+'"'+(v===value?' selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>';
/** A form whose Save and Discard appear with the first edit and stay in sight. */
const editForm=(message,html,{label='Save',hint='',extra=''}={})=>'<form class="edit" data-message="'+data(message)+'">'+html+'<div class="savebar"><div class="idle"><button type="button" disabled>'+esc(label)+'</button>'+(hint?'<span class="muted">'+esc(hint)+'</span>':'')+'</div><div class="pending"><strong>You have unsaved changes</strong>'+extra+'<div class="actions"><button type="submit">'+esc(label)+'</button>'+act('Discard',{action:'discard'})+'</div></div></div></form>';
/** A recorded value: text is shown as text, structured data as a closed section. */
const record=(value,title='Details',key=title)=>value===undefined||value===null||value===''?'':typeof value==='string'?'<p class="pre">'+esc(value)+'</p>':details(title,json(value),key);
const page=(headHtml,actions,html)=>'<header class="top">'+headHtml+(actions?'<div class="actions">'+actions+'</div>':'')+'</header>'+html;
const wide=(html,aside)=>'<div class="wide"><div>'+html+'</div><div>'+aside+'</div></div>';
const muted=text=>'<span class="muted">'+esc(text)+'</span>';
const note=text=>'<p class="muted">'+esc(text)+'</p>';
/** rows: [label, html] */
const facts=rows=>'<dl class="facts">'+rows.map(([label,html])=>'<dt>'+esc(label)+'</dt><dd>'+html+'</dd>').join('')+'</dl>';
const mono=text=>'<span class="mono">'+esc(text)+'</span>';
const open=(view,fields={})=>({action:'navigate',view,...fields});
const reasons=(list,titles)=>(list??[]).map(r=>esc(words.reason(r,titles))).join('<br>');
const clock=at=>at?new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
const when=at=>{if(!at)return '';const d=new Date(at);return (d.toDateString()===new Date().toDateString()?'':d.toLocaleDateString()+' ')+clock(at);};
/** items: [label, message, chosen] */
const chips=(label,items)=>'<div class="chips" role="group" aria-label="'+attr(label)+'">'+items.map(([text,message,on])=>'<button type="button" class="chip" aria-pressed="'+!!on+'" data-message="'+data(message)+'">'+esc(text)+'</button>').join('')+'</div>';
/** Date and time in the local zone of this computer. */
const moment=(label,name,at)=>{const d=at?new Date(at):undefined;return '<label><span>'+esc(label)+'</span><input type="datetime-local" step="1" name="'+attr(name)+'" value="'+(d?new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,19):'')+'"></label>';};
/** Asks for a reason, then for a yes. Returns the reason, or nothing when the owner steps back. */
async function reasonFor(ctx,prompt,warning,yes,value=''){
 const reason=await ctx.vscode.window.showInputBox({prompt,value,validateInput:x=>x.trim()?null:'A reason is required'});
 if(!reason?.trim())return;
 return !warning||await ctx.vscode.window.showWarningMessage(warning,{modal:true},yes)===yes?reason.trim():undefined;
}
async function cancelWorkflow(ctx,id,what){
 const reason=await reasonFor(ctx,'Why do you cancel this '+what+'?','Cancel this '+what+'? Running agents are stopped and open questions are withdrawn. Delivered work and partial changes stay in the repository. This cannot be undone.','Yes, cancel the '+what);
 if(!reason)return false;
 await ctx.command('workflow.cancel',{id,reason,stopRunning:true});return true;
}
module.exports={accepting,reasonFor,cancelWorkflow,chips,moment,pill,taskTag,check,picker,editForm,record,act,run,press,card,banner,page,wide,muted,note,facts,mono,open,reasons,clock,when};
