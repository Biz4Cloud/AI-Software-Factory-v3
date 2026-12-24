import { execFile } from 'node:child_process';

/**
 * Windows has no process groups, and a background process loses its parent link when the shell that started it exits.
 * The session therefore runs inside a Job Object: a small Windows PowerShell wrapper joins a kill-on-close job and starts
 * the real executable with the inherited standard handles. When the wrapper ends for any reason, Windows ends the whole job.
 */
const exeKey='FACTORY_JOB_EXECUTABLE',argsKey='FACTORY_JOB_ARGUMENTS';
const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
Add-Type -TypeDefinition @'
using System;using System.Diagnostics;using System.Runtime.InteropServices;
public static class FactoryJob{
 [DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr CreateJobObject(IntPtr security,string name);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(IntPtr job,int type,IntPtr info,uint length);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 [DllImport("kernel32.dll")]static extern IntPtr GetCurrentProcess();
 static string Take(string key){string v=Environment.GetEnvironmentVariable(key);Environment.SetEnvironmentVariable(key,null);return v;}
 public static int Run(){
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: LimitFlags at offset 16 = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  int size=IntPtr.Size==8?144:112;IntPtr info=Marshal.AllocHGlobal(size);
  for(int i=0;i<size;i++)Marshal.WriteByte(info,i,0);
  Marshal.WriteInt32(info,16,0x2000);
  // The handle is deliberately never closed: it closes when this process ends.
  IntPtr job=CreateJobObject(IntPtr.Zero,null);
  if(job==IntPtr.Zero||!SetInformationJobObject(job,9,info,(uint)size)||!AssignProcessToJobObject(job,GetCurrentProcess()))throw new Exception("Job Object error "+Marshal.GetLastWin32Error());
  string exe=Take("${exeKey}"),args=Take("${argsKey}");
  Environment.SetEnvironmentVariable("PSModulePath",null); // added by this PowerShell, not part of the session environment
  Process child=Process.Start(new ProcessStartInfo(exe,args){UseShellExecute=false});
  child.WaitForExit();return child.ExitCode;
 }
}
'@
$code=[FactoryJob]::Run()
exit $code`;

/** Standard Windows argument quoting (CommandLineToArgvW rules). */
export function quoteArgument(value:string):string{
 if(value&&!/[\s"]/.test(value))return value;
 return '"'+value.replace(/(\\*)"/g,'$1$1\\"').replace(/(\\+)$/,'$1$1')+'"';
}
export interface JobLaunch{executable:string;args:string[];env:NodeJS.ProcessEnv;}
export function jobLaunch(executable:string,args:string[],env:NodeJS.ProcessEnv):JobLaunch{
 const root=process.env.SystemRoot??process.env.SYSTEMROOT??'C:\\Windows';
 return {
  executable:root+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  args:['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
  env:{...env,[exeKey]:executable,[argsKey]:args.map(quoteArgument).join(' ')},
 };
}
let verified=false;
/** Real check: a trivial command must run inside a job and return its exit code. Host policy can forbid this. */
export async function jobAvailable():Promise<boolean>{
 if(verified||process.platform!=='win32')return true;
 const {executable,args,env}=jobLaunch(process.execPath,['-e','process.exit(7)'],process.env);
 verified=await new Promise<boolean>(resolve=>{execFile(executable,args,{env,timeout:20000,windowsHide:true},e=>resolve(e?.code===7));});
 return verified;
}
