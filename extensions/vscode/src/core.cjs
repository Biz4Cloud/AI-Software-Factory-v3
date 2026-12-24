const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {mkdtemp,writeFile,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join,dirname,basename}=require('node:path');
const {existsSync}=require('node:fs');
const {icon}=require('./ui/icons.cjs');
const exec=promisify(execFile);

/** Windows cannot spawn the npm `factory` shim without a shell: run its dist/cli/main.js with Node instead. */
function resolveCli(cli,nodePath){
 if(process.platform!=='win32'||/\.(?:m?js|cjs)$/i.test(cli))return {cli,nodePath};
 const dirs=cli.includes('\\')||cli.includes('/')?[dirname(cli)]:(process.env.PATH||process.env.Path||'').split(';').filter(Boolean);
 const name=basename(cli);
 for(const dir of dirs){
  const entry=join(dir,'node_modules','ai-software-factory','dist','cli','main.js');
  if(existsSync(join(dir,/\.cmd$/i.test(name)?name:name+'.cmd'))||existsSync(join(dir,name)))if(existsSync(entry))return {cli:entry,nodePath};
 }
 return {cli,nodePath};
}

class Client {
 constructor(settings){this.settings=settings;}
 async call(command,input){
  const cfg=this.settings();
  const {cli,nodePath}=resolveCli(cfg.cliPath||'factory',cfg.nodePath);
  const js=/\.(?:m?js|cjs)$/i.test(cli);
  const file=js?(nodePath||'node'):cli;
  const args=js?[cli]:[];
  if(cfg.dataHome)args.push('--data-home',cfg.dataHome);
  let folder;
  if(command.startsWith('runtime '))args.push(...command.split(' '));
  else {
   args.push('command',command);
   if(input!==undefined){
    folder=await mkdtemp(join(tmpdir(),'factory-vscode-'));
    const payload=join(folder,'input.json');
    await writeFile(payload,JSON.stringify(input),{mode:0o600});
    args.push('--json-file',payload);
   }
  }
  try{
   let stdout;
   try{({stdout}=await exec(file,args,{timeout:20000,maxBuffer:64*1024*1024,windowsHide:true}));}
   catch(e){
    // Failed engine calls still produce a structured response on stdout.
    try{const result=JSON.parse(e.stdout);throw Error(result.error?.message||'Factory command failed');}
    catch(inner){if(inner instanceof SyntaxError)throw Error('Factory command unavailable or timed out: '+(e.code||file));throw inner;}
   }
   const response=JSON.parse(stdout);
   if(response.ok===false)throw Error(response.error?.message||'Factory command failed');
   return response.ok===true?response.data:response;
  }finally{if(folder)await rm(folder,{recursive:true,force:true});}
 }
}

const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const attr=esc;
const data=v=>esc(JSON.stringify(v));
const json=v=>'<pre>'+esc(JSON.stringify(v??null,null,2))+'</pre>';
const button=(label,message,{disabled=false,secondary=false}={})=>'<button type="button" data-message="'+data(message)+'" '+(disabled?'disabled':'')+' class="'+(secondary?'secondary':'')+'">'+esc(label)+'</button>';
const command=(label,operation,input,opts)=>button(label,{action:'command',command:operation,input},opts);
const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const section=(title,body,key=title)=>'<section data-key="'+attr(key)+'"><h2>'+esc(title)+'</h2>'+body+'</section>';
/** The key identifies the section across refreshes; supply one when the title contains changing state. */
const details=(title,body,key=title)=>'<details data-key="'+attr(key)+'"><summary>'+esc(title)+'</summary>'+body+'</details>';
const form=(message,body,label='Save',other='')=>'<form data-message="'+data(message)+'">'+body+'<div class="actions"><button type="submit">'+esc(label)+'</button>'+other+'</div></form>';
const field=(label,name,value='',{multiline=false,kind='text',readonly=false,placeholder=''}={})=>'<label><span>'+esc(label)+'</span>'+(multiline?'<textarea name="'+attr(name)+'" data-kind="'+attr(kind)+'" '+(readonly?'readonly':'')+' placeholder="'+attr(placeholder)+'">'+esc(value)+'</textarea>':'<input name="'+attr(name)+'" data-kind="'+attr(kind)+'" value="'+attr(value)+'" '+(readonly?'readonly':'')+' placeholder="'+attr(placeholder)+'">')+'</label>';
const select=(label,name,values,value)=>'<label><span>'+esc(label)+'</span><select name="'+attr(name)+'">'+values.map(v=>'<option value="'+attr(v.value)+'" '+(v.value===value?'selected':'')+'>'+esc(v.label)+'</option>').join('')+'</select></label>';
const checkbox=(label,name,checked)=>'<label class="checkbox"><input type="checkbox" name="'+attr(name)+'" '+(checked?'checked':'')+'>'+esc(label)+'</label>';
function duration(from,to){
 if(!from)return 'Not started';
 const ms=Date.parse(to||new Date().toISOString())-Date.parse(from);
 if(!Number.isFinite(ms)||ms<0)return 'Unknown';
 const seconds=Math.floor(ms/1000),h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;
 return (h?h+'h ':'')+m+'m '+s+'s';
}
/** When work stopped. Older records name no cancellation time; their last change is the cancellation. */
const endOf=x=>x?.completedAt||x?.cancelledAt||(x?.status==='CANCELLED'?x.updatedAt:undefined);
const reasons=x=>(x??[]).map(r=>esc(r.code.replaceAll('_',' ')+(r.detail?' — '+r.detail:''))).join('<br>')||'—';
/** Tone, icon and wording of every state the engine reports; the word is never replaced by the colour. */
const states={
 DRAFT:['queue','dash'],PENDING:['queue','clock'],QUEUED:['queue','clock'],WAITING:['queue','clock'],STOPPED:['queue','dash'],CANCELLED:['queue','cross'],'NOT RUN':['queue','dash'],NOT_RUN:['queue','dash'],NO_CHANGES:['queue','dash','No changes'],
 APPROVED:['teal','check'],READY:['teal','play'],
 RUNNING:['build','play'],ACTIVE:['build','play'],IN_PROGRESS:['build','play','In progress'],RECOVERING:['build','clock'],STOPPING:['build','clock'],
 IN_REVIEW:['review','eye','In review'],PAUSED:['wait','clock'],
 COMPLETED:['done','check'],SUCCEEDED:['done','check'],PASS:['done','check'],ANSWERED:['done','check'],RESOLVED:['done','check'],COMMITTED:['done','check'],PUSHED:['done','check'],
 FAILED:['block','cross'],FAIL:['block','cross'],BLOCKED:['block','cross'],UNREACHABLE:['block','cross']
};
const words=s=>{const t=String(s??'Unknown').replaceAll('_',' ').toLowerCase();return t[0]?.toUpperCase()+t.slice(1);};
const tag=s=>{const [tone,name,label]=states[s]||['queue','dash'];return '<span class="tag '+tone+'">'+icon(name,13)+esc(label||words(s))+'</span>';};
/** Page title with the icon and colour of its area. */
const heading=(title,area,sub='')=>'<div class="head"><span class="tile '+({overview:'build',plan:'review',requests:'teal',decisions:'wait',agents:'done',reports:'pink',settings:'queue'})[area]+'">'+icon(area,22)+'</span><div><h1>'+esc(title)+'</h1>'+(sub?'<div class="muted">'+sub+'</div>':'')+'</div></div>';
/** items: [label, message]; the current one is marked for the eye and for screen readers. */
const tabs=(label,items,current)=>'<div class="tabs" role="group" aria-label="'+attr(label)+'">'+items.map(([text,message])=>'<button type="button" data-message="'+data(message)+'"'+(text===current?' aria-current="true"':'')+'>'+esc(text)+'</button>').join('')+'</div>';
/** Steps before `current` are done, the ones after it are still to come. */
const steps=(labels,current)=>'<ol class="steps">'+labels.map((text,i)=>'<li'+(i<current?' class="done"':i===current?' aria-current="step"':'')+'><span>'+(i<current?icon('check',15):i+1)+'</span><span>'+esc(text)+'</span></li>').join('')+'</ol>';
module.exports={resolveCli,Client,esc,attr,data,json,button,command,table,section,details,form,field,select,checkbox,duration,endOf,reasons,icon,tag,heading,tabs,steps};
