/* Runs inside the Factory webview. The host sends complete view content; only the parts that differ are changed. */
const vscode=acquireVsCodeApi();
const main=document.querySelector('main'),byId=id=>document.getElementById(id);
let dirty=false,view=null,memory={},held=null,reveal=null,tabbed=null;
const scrolls={},followed=new WeakSet();
const tell=msg=>{if(msg.action==='dirty')dirty=true;vscode.postMessage(msg);};
function show(text,error){const n=byId('notice');if(n.textContent!==text)n.textContent=text;n.className=error?'error':'';}

/** Identity of an element among its siblings, so that rows and sections can be added or removed around it. */
function identity(node){
 if(node.nodeType!==1)return node.nodeName;
 // getAttribute: a form field called "id" or "name" hides the property of the same name on its form.
 let key=node.dataset.key||node.getAttribute('id')||'';
 if(!key&&node.tagName==='FORM'&&node.dataset.message)key=JSON.parse(node.dataset.message).action;
 if(!key&&node.tagName==='BUTTON')key=node.dataset.message||'';
 if(!key&&node.tagName==='TR')key=node.querySelector('button[data-message]')?.dataset.message||'';
 if(!key&&node.getAttribute('name'))key=node.getAttribute('name')+(node.type==='checkbox'?'='+node.value:'');
 return node.nodeName+' '+key;
}
function patch(from,to){
 if(from.nodeType!==1){if(from.data!==to.data)from.data=to.data;return;}
 if(from.isEqualNode(to)&&!from.querySelector('template')&&from.tagName!=='TEMPLATE')return;
 for(const {name,value} of [...to.attributes])if(from.getAttribute(name)!==value&&!(from.tagName==='DETAILS'&&name==='open'))from.setAttribute(name,value);
 for(const {name} of [...from.attributes])if(!to.hasAttribute(name)&&!(from.tagName==='DETAILS'&&name==='open'))from.removeAttribute(name);
 if(from.tagName==='TEMPLATE'){if(from.innerHTML!==to.innerHTML)from.innerHTML=to.innerHTML;return;}
 patchChildren(from,to);
}
function patchChildren(from,to){
 const pool=new Map();
 for(const node of from.childNodes){const id=identity(node);if(pool.has(id))pool.get(id).push(node);else pool.set(id,[node]);}
 const pairs=[...to.childNodes].map(node=>[pool.get(identity(node))?.shift(),node]);
 for(const rest of pool.values())for(const node of rest)node.remove();
 let at=from.firstChild;
 for(const [old,node] of pairs){
  if(old)patch(old,node);
  const place=old||node;
  if(place===at)at=at.nextSibling;else from.insertBefore(place,at);
 }
}
/** Content is only applied when there is nothing unsaved, so every field shows the value the host sent. */
function resetFields(){
 for(const f of main.querySelectorAll('input,textarea,select')){
  if(f.tagName==='SELECT'){const i=Math.max(0,[...f.options].findIndex(o=>o.defaultSelected));if(f.options.length&&f.selectedIndex!==i)f.selectedIndex=i;}
  else if(f.type==='checkbox'||f.type==='radio'){if(f.checked!==f.defaultChecked)f.checked=f.defaultChecked;}
  else if(f.value!==f.defaultValue)f.value=f.defaultValue;
 }
}
function sections(){
 const seen={};
 return [...main.querySelectorAll('details')].map(node=>{
  const path=[];for(let n=node;n;n=n.parentElement.closest('details'))path.unshift(n.dataset.key||'');
  const key=JSON.stringify(path);seen[key]=(seen[key]||0)+1;return {node,key:key+seen[key]};
 });
}
function restoreSections(){
 const open=memory[view]||{};
 for(const {node,key} of sections())if(key in open&&node.open!==open[key])node.open=open[key];
}
function refocus(node){if(node&&node!==document.activeElement&&node!==document.body&&node.isConnected)node.focus({preventScroll:true});}
/** The content of a tab arrives after the tab bar was replaced or while the page is inert: its current tab gets the focus back. */
function focusTab(){
 if(!tabbed||view===null||main.inert||document.activeElement!==document.body)return;
 const bar=[...main.querySelectorAll('.tabs')].find(n=>n.getAttribute('aria-label')===tabbed),tab=bar?.querySelector('[aria-current]');
 if(tab){tab.focus({preventScroll:true});tabbed=null;}
}
function update(next,body){
 const same=next===view,focus=document.activeElement;
 // A log that is read at its end keeps following it.
 const ends=new Set([...main.querySelectorAll('[data-follow]')].filter(n=>n.scrollHeight-n.scrollTop-n.clientHeight<24));
 const fresh=document.createElement('main');fresh.innerHTML=body;
 if(same)patchChildren(main,fresh);else main.replaceChildren(...fresh.childNodes);
 view=next;if(main.classList.contains('loading'))main.classList.remove('loading');
 resetFields();restoreSections();
 for(const n of main.querySelectorAll('[data-follow]'))if(ends.has(n)||!followed.has(n)){followed.add(n);n.scrollTop=n.scrollHeight;}
 if(same)refocus(focus);else scrollTo(0,scrolls[view]||0);
 focusTab();
}
const status=text=>{const n=byId('refresh');if(n&&text!==undefined)n.textContent=text;};

document.addEventListener('toggle',e=>{
 if(view===null||e.target.tagName!=='DETAILS')return;
 const key=sections().find(s=>s.node===e.target)?.key;if(!key)return;
 const open=memory[view]||(memory[view]={});
 if(!!open[key]===e.target.open)return;
 open[key]=e.target.open;tell({action:'remember',view,key,open:e.target.open});
},true);
document.addEventListener('scroll',()=>{if(view!==null)scrolls[view]=scrollY;},{passive:true});
document.addEventListener('click',e=>{
 const add=e.target.closest('button[data-row-add]'),remove=e.target.closest('button[data-row-remove]');
 if(add){const group=add.closest('[data-rows]');group.querySelector('[data-row-list]').append(group.querySelector('template').content.cloneNode(true));edited(add.closest('form'));return;}
 if(remove){const form=remove.closest('form');remove.closest('[data-row]').remove();edited(form);return;}
 const b=e.target.closest('button[data-message]');if(!b||b.disabled)return;
 const {reveal:to,...message}=JSON.parse(b.dataset.message);reveal=to||null;tabbed=b.closest('.tabs')?.getAttribute('aria-label')||null;tell(message);
});
const edited=form=>{form.dataset.dirty='';tell({action:'dirty'});};
for(const type of ['input','change'])document.addEventListener(type,e=>{const form=e.target.closest('form');if(form)edited(form);});
// A choice outside a form opens what was chosen: its value is added to the message under the given name.
document.addEventListener('change',e=>{
 const s=e.target;if(!s.matches('select[data-pick]'))return;
 const message={...JSON.parse(s.dataset.message),[s.dataset.pick]:s.value};resetFields();tell(message);
});
// One box ticks every task of its group.
document.addEventListener('change',e=>{if(e.target.matches('input[data-all]'))for(const box of e.target.closest('fieldset').querySelectorAll('input[name]'))box.checked=e.target.checked;});
document.addEventListener('submit',e=>{
 const form=e.target.closest('form[data-message]');if(!form)return;e.preventDefault();
 try{
  const values={};
  for(const input of form.querySelectorAll('[name]')){
   if(input.disabled)continue;
   const name=input.name,kind=input.dataset.kind;
   if(input.type==='checkbox'){
    if(kind==='list'){if(!values[name])values[name]=[];if(input.checked)values[name].push(input.value);}
    else values[name]=input.checked;
   }else if(input.type==='radio'){if(input.checked)values[name]=input.value;}
   else if(kind==='json')values[name]=JSON.parse(input.value);
   else if(kind==='lines')values[name]=input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
   else values[name]=input.value;
  }
  for(const group of form.querySelectorAll('[data-rows]')){
   values[group.dataset.rows]=[...group.querySelectorAll('[data-row-list] [data-row]')].map(row=>Object.fromEntries([...row.querySelectorAll('[data-member]')].map(input=>[input.dataset.member,input.value])));
  }
  const others=[...document.querySelectorAll('form[data-dirty]')].some(f=>f!==form);
  tell({...JSON.parse(form.dataset.message),values,...(others?{others}:{})});
 }catch(error){show('Invalid field: '+error.message,true);}
});
window.addEventListener('message',({data:m})=>{
 if(m.type==='notice')show(m.text,m.error);
 if(m.type==='refresh')status(m.text);
 if(m.type==='busy'){
  // An inert element loses the focus; give it back when the command has finished.
  if(m.busy)held=document.activeElement;
  main.inert=m.busy;byId('busy').textContent=m.busy?'Working…':'';
  if(!m.busy){if(document.activeElement===document.body)refocus(held);held=null;focusTab();}
 }
 if(m.type==='clean'){dirty=false;for(const f of document.querySelectorAll('form[data-dirty]'))delete f.dataset.dirty;}
 if(m.type==='memory')memory=m.memory;
 if(m.type==='loading'){
  dirty=false;view=null;
  const p=document.createElement('p');p.className='muted';p.textContent=m.text;main.replaceChildren(p);main.classList.add('loading');
 }
 // An edit made while an automatic refresh was being read must not be overwritten.
 if(m.type==='body'&&!(m.auto&&dirty)){
  dirty=false;update(m.view,m.body);status(m.text);
  // What was opened from a list further down is brought into sight.
  if(reveal&&!m.auto){[...main.querySelectorAll('[data-key]')].find(n=>n.dataset.key===reveal)?.scrollIntoView({block:'start',behavior:'smooth'});reveal=null;}
 }
});
tell({action:'ready'});
