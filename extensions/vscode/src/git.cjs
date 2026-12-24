/** Reads the state of a local repository for the settings page. It never changes the repository and takes no lock an agent could meet. */
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const run=async(path,args)=>(await exec('git',['--no-optional-locks','-c','core.fsmonitor=false',...args],{cwd:path,timeout:10000,maxBuffer:4*1024*1024,windowsHide:true,encoding:'utf8'})).stdout.trim();
const maybe=(path,args)=>run(path,args).catch(()=>undefined);
/** The full commit a name or short number stands for; the engine only accepts full numbers. */
const commit=(path,name)=>!name||name.startsWith('-')?Promise.resolve(undefined):maybe(path,['rev-parse','--verify','--quiet',name+'^{commit}']);
/** baseline: the approved commit to compare with. `problem` says why nothing could be read. */
async function inspect(path,baseline){
 let root;
 try{root=await run(path,['rev-parse','--show-toplevel']);}
 catch(e){return {problem:e.code==='ENOENT'?'The folder or the git command was not found.':/dubious ownership/.test(e.stderr||'')?'Git refuses this folder because it belongs to another user.':'This folder is not a Git repository.'};}
 const [head,branch,remotes,branches,changes,approved]=await Promise.all([commit(path,'HEAD'),maybe(path,['symbolic-ref','--short','HEAD']),maybe(path,['remote']),maybe(path,['for-each-ref','--format=%(refname:short)','refs/heads']),maybe(path,['status','--porcelain','--untracked-files=normal']),commit(path,baseline)]);
 const newer=head&&approved&&head!==approved?await maybe(path,['log','--format=%h %s','-n','200',approved+'..'+head]):'';
 const lines=s=>(s||'').split('\n').filter(Boolean);
 return {root,head,branch,remotes:lines(remotes),branches:lines(branches),changes:lines(changes).length,approved,newer:lines(newer)};
}
module.exports={inspect,commit};
