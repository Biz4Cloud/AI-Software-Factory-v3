import { execFile } from 'node:child_process';
import { connect } from 'node:net';
import { promisify } from 'node:util';
import type { CredentialReference, ServiceConfig } from './config.js';

const exec = promisify(execFile);
export type ServiceEnvironment = ServiceConfig['environment'];
export interface CredentialDiagnostic {
  serviceId: string;
  mechanism: string;
  reference: string;
  configKey: string;
  available: boolean;
  reason?: string;
}
export interface ServiceEnvironmentResult {
  /** Runtime-only: never serialize or return these values over an operator/agent command. */
  values: Record<string, string>;
  redact: string[];
  diagnostics: CredentialDiagnostic[];
}
export interface ConnectivityResult {
  serviceId: string;
  endpoint: string;
  status: 'PASS' | 'BLOCKED';
  checkedAt: string;
  reason?: string;
}
const defaultPorts: Record<string, number> = { 'http:':80, 'https:':443, 'postgres:':5432, 'postgresql:':5432, 'redis:':6379, 'rediss:':6379, 'amqp:':5672, 'amqps:':5671, 'mysql:':3306, 'mongodb:':27017, 'grpc:':443 };
function endpointTarget(endpoint: string): {host:string;port:number} {
  const url = new URL(endpoint.includes('://') ? endpoint : 'tcp://' + endpoint);
  if (url.username || url.password) throw Error('Service endpoint must not contain credentials');
  const port = url.port ? Number(url.port) : defaultPorts[url.protocol];
  if (!url.hostname || !port || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Supply an endpoint with a supported scheme or explicit TCP port');
  return {host:url.hostname.replace(/^\[|\]$/g,''),port};
}
const dockerHost='host.docker.internal';
/** A loopback endpoint means the host machine. Inside a bridge container loopback is the container itself, so name the host instead. */
export function bridgeEndpoint(endpoint:string):string{
  return endpoint.replace(/^((?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)?)(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/]|$)/i,(_match,scheme:string)=>scheme+dockerHost);
}
function tcpCheck(host:string,port:number,timeoutMs:number):Promise<void>{
  return new Promise((resolve,reject)=>{
    const socket=connect({host,port});
    let finished=false;
    const finish=(error?:Error)=>{
      if(finished)return;finished=true;clearTimeout(timer);socket.destroy();
      if(error)reject(error);else resolve();
    };
    const timer=setTimeout(()=>finish(Error('Connectivity check timed out')),timeoutMs);
    socket.once('connect',()=>finish());
    socket.once('error', e=>finish(Error('TCP connection failed ('+((e as NodeJS.ErrnoException).code??'UNKNOWN')+')')));
  });
}
const controlKeys=new Set(['PATH','HOME','USER','LOGNAME','SHELL','USERPROFILE','HOMEDRIVE','HOMEPATH','SYSTEMROOT','COMSPEC','PATHEXT','TEMP','TMP','TMPDIR','PWD','OLDPWD','LANG','LANGUAGE','TERM','BASH_ENV','ENV','NODE_OPTIONS','NODE_PATH','PYTHONPATH','PYTHONHOME','RUBYOPT','PERL5OPT','JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','CLASSPATH','GIT_CONFIG','GIT_CONFIG_GLOBAL','GIT_CONFIG_SYSTEM','GIT_SSH','GIT_SSH_COMMAND','GIT_EXEC_PATH','NPM_CONFIG_USERCONFIG','CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY']);
function validConsumerKey(key:string):boolean{
  const upper=key.toUpperCase();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)&&!controlKeys.has(upper)&&!['LD_','DYLD_','XDG_','LC_','GIT_CONFIG_','CLAUDE_CODE_'].some(prefix=>upper.startsWith(prefix));
}
function credentialEnvironment():NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key])=>['PATH','HOME','USER','LOGNAME','LANG','DBUS_SESSION_BUS_ADDRESS','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','XDG_DATA_HOME','XDG_CONFIG_HOME'].includes(key)||key.startsWith('LC_')));
}
/** Consumer-side reference lookup. Secret values are never written to persistent state. */
export class PreparedServices {
  private async resolve(ref: CredentialReference):Promise<{value?:string;reason?:string}>{
    if(ref.mechanism==='environment'){
      const value=process.env[ref.reference];
      return value?{value}:{reason:'Credential reference is not available in host environment'};
    }
    // Linux desktop credentials: reference is the existing Secret Service attribute=value.
    // No store/provisioning command is ever called.
    if(ref.mechanism==='secret-tool'){
      if(process.platform!=='linux')return {reason:'Secret Service credential lookup is unavailable on this host'};
      const eq=ref.reference.indexOf('=');
      if(eq<=0||eq===ref.reference.length-1||!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(ref.reference.slice(0,eq)))return {reason:'Secret Service reference must be attribute=value'};
      try{
        const result=await exec('secret-tool',['lookup',ref.reference.slice(0,eq),ref.reference.slice(eq+1)],{encoding:'utf8',timeout:3000,maxBuffer:64*1024,env:credentialEnvironment()});
        const value=result.stdout.replace(/\r?\n$/,'');
        return value?{value}:{reason:'Secret Service returned no value for the configured reference'};
      }catch{return {reason:'Secret Service lookup unavailable; check configured reference and host credential manager'};}
    }
    // macOS Keychain: reference is service=<name> or account=<name> of an existing generic password.
    if(ref.mechanism==='keychain'){
      if(process.platform!=='darwin')return {reason:'Keychain credential lookup is unavailable on this host'};
      const eq=ref.reference.indexOf('=');
      const kind=ref.reference.slice(0,eq),name=ref.reference.slice(eq+1);
      if(eq<=0||!name||!['service','account'].includes(kind))return {reason:'Keychain reference must be service=<name> or account=<name>'};
      try{
        const result=await exec('/usr/bin/security',['find-generic-password',kind==='service'?'-s':'-a',name,'-w'],{encoding:'utf8',timeout:5000,maxBuffer:64*1024,env:credentialEnvironment()});
        const value=result.stdout.replace(/\r?\n$/,'');
        return value?{value}:{reason:'Keychain returned no value for the configured reference'};
      }catch{return {reason:'Keychain lookup unavailable; check configured reference and host credential manager'};}
    }
    return {reason:'Credential mechanism is not supported on this host'};
  }
  async resolveEnvironment(services:readonly ServiceConfig[],environment:ServiceEnvironment,productionAuthorized=false):Promise<ServiceEnvironmentResult>{
    if(environment==='production'&&!productionAuthorized)throw Error('Production credential consumption requires explicit release authorization');
    const values:Record<string,string>=Object.create(null);
    const diagnostics:CredentialDiagnostic[]=[];
    const secrets=new Set<string>();
    const conflicts=new Set<string>();
    // Sequential lookups avoid unbounded host credential-manager subprocess fan-out.
    for(const s of services.filter(x=>x.environment===environment)){
      for(const ref of s.credentials){
        if(!validConsumerKey(ref.configKey)){
          diagnostics.push({serviceId:s.id,mechanism:ref.mechanism,reference:ref.reference,configKey:ref.configKey,available:false,reason:'Invalid or reserved consumer environment key'});
          continue;
        }
        const {value,reason}=await this.resolve(ref);
        const diag:CredentialDiagnostic={serviceId:s.id,mechanism:ref.mechanism,reference:ref.reference,configKey:ref.configKey,available:value!==undefined,...(reason?{reason}:{})};
        if(value!==undefined){
          secrets.add(value);
          if(conflicts.has(ref.configKey)||(Object.hasOwn(values,ref.configKey)&&values[ref.configKey]!==value)){
            conflicts.add(ref.configKey);delete values[ref.configKey];
            diag.available=false;diag.reason='Conflicting configured credential keys in selected environment';
            for(const existing of diagnostics.filter(x=>x.configKey===ref.configKey)){existing.available=false;existing.reason=diag.reason;}
          }else values[ref.configKey]=value;
        }
        diagnostics.push(diag);
      }
    }
    return {values,redact:[...secrets],diagnostics};
  }
  async diagnostics(services:readonly ServiceConfig[],environment:ServiceEnvironment):Promise<CredentialDiagnostic[]>{
    if(environment==='production')throw Error('Production credential availability must be inspected during explicitly authorized release execution');
    return (await this.resolveEnvironment(services,environment)).diagnostics;
  }
  async connectivity(service:ServiceConfig,timeoutMs=3000,productionAuthorized=false):Promise<ConnectivityResult>{
    if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10_000)throw Error('Connectivity timeout must be between 1 and 10000 ms');
    const base={serviceId:service.id,endpoint:service.endpoint,checkedAt:new Date().toISOString()};
    if(service.environment==='production'&&!productionAuthorized)return {...base,status:'BLOCKED',reason:'Production target requires explicit release authorization'};
    try{const {host,port}=endpointTarget(service.endpoint);await tcpCheck(host.toLowerCase()===dockerHost?'127.0.0.1':host,port,timeoutMs);return {...base,status:'PASS'};}
    catch(e){return {...base,status:'BLOCKED',reason:e instanceof Error?e.message:'Connectivity unavailable'};}
  }
}
