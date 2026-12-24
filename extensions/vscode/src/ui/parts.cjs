/** Building blocks of the pages. Text arguments are escaped; arguments named html are not. */
const {esc,attr,data,icon}=require('../core.cjs');
const words=require('./words.cjs');
const act=(label,message,{kind='secondary',icon:name,disabled=false}={})=>'<button type="button" class="'+kind+'" data-message="'+data(message)+'"'+(disabled?' disabled':'')+'>'+(name?icon(name,15):'')+esc(label)+'</button>';
const run=(label,command,input,options)=>act(label,{action:'command',command,input},options);
/** A whole surface that can be pressed. */
const press=(html,message,cls='',label)=>'<button type="button" class="press '+cls+'" data-message="'+data(message)+'"'+(label?' aria-label="'+attr(label)+'"':'')+'>'+html+'</button>';
const card=(title,html,{right='',key=title,cls=''}={})=>'<section data-key="'+attr(key)+'"'+(cls?' class="'+cls+'"':'')+'><div class="title"><h2>'+esc(title)+'</h2>'+right+'</div>'+html+'</section>';
const banner=(tone,name,title,html,actions='',key=title)=>'<section class="banner '+tone+'" data-key="'+attr(key)+'">'+icon(name,24)+'<div class="grow"><h2>'+esc(title)+'</h2>'+html+'</div>'+(actions?'<div class="actions">'+actions+'</div>':'')+'</section>';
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
module.exports={act,run,press,card,banner,page,wide,muted,note,facts,mono,open,reasons,clock,when};
