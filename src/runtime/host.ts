import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const exec=promisify(execFile);
const windows=process.platform==='win32';
const posixKeys=['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','LANGUAGE','TERM','COLORTERM','LD_LIBRARY_PATH'];
const windowsKeys=['PATH','PATHEXT','USERPROFILE','HOMEDRIVE','HOMEPATH','APPDATA','LOCALAPPDATA','PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','COMMONPROGRAMFILES','SYSTEMROOT','SYSTEMDRIVE','WINDIR','COMSPEC','TEMP','TMP','USERNAME','COMPUTERNAME','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'];
const common=['TEMP','TMP','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','JAVA_HOME','DOTNET_ROOT','DOTNET_ROOT_X64','ANDROID_HOME','ANDROID_SDK_ROOT','GOROOT','GOPATH','CARGO_HOME','RUSTUP_HOME','NVM_DIR','PNPM_HOME','CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CODE_OAUTH_TOKEN','CLAUDE_CODE_GIT_BASH_PATH'];
const wanted=new Set([...(windows?windowsKeys:posixKeys),...common].map(k=>windows?k.toUpperCase():k));

/** Names are compared case-insensitively on Windows; the original spelling is preserved for the child. */
export function selectEnvironment(source:NodeJS.ProcessEnv,keys:Set<string>,win:boolean,prefixes:string[]=[]):NodeJS.ProcessEnv{
 return Object.fromEntries(Object.entries(source).filter(([key])=>{
  const k=win?key.toUpperCase():key;
  return keys.has(k)||prefixes.some(p=>k.startsWith(p));
 }));
}
export function hostEnvironment():NodeJS.ProcessEnv{
 return selectEnvironment(process.env,wanted,windows,windows?[]:['LC_','XDG_']);
}

const exists=async(path:string)=>{try{await access(path);return true;}catch{return false;}};
/**
 * Resolve an executable to a path `execFile`/`spawn` can start without a shell. Absolute paths are used as given.
 * On Windows an npm `.cmd` shim cannot be spawned directly, so the real executable shipped in the package is used.
 */
export async function resolveExecutable(name:string,shimTarget?:string[]):Promise<string>{
 if(isAbsolute(name))return name;
 if(!windows)return name;
 let candidates:string[]=[];
 try{
  const root=process.env.SystemRoot??process.env.SYSTEMROOT??'C:\\Windows';
  const out=(await exec(join(root,'System32','where.exe'),[name],{timeout:5000,windowsHide:true,encoding:'utf8'})).stdout;
  candidates=out.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 }catch{/* not found on PATH */}
 for(const c of candidates){
  if(/\.exe$/i.test(c))return c;
  if(shimTarget&&/\.(cmd|bat)$/i.test(c)){
   const real=join(dirname(c),...shimTarget);
   if(await exists(real))return real;
  }
 }
 return name;
}
