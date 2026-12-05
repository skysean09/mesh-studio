import {execFile} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
const exec=promisify(execFile);
export async function git(cwd,...args){
  const {stdout}=await exec('git',args,{cwd,timeout:30000,maxBuffer:4*1024*1024,windowsHide:true});
  return stdout.trim();
}
export async function gitAvailable(cwd){try{return await git(cwd,'rev-parse','--is-inside-work-tree')==='true'}catch{return false}}
export async function gitRoot(cwd){return await git(cwd,'rev-parse','--show-toplevel')}
export async function gitSummary(cwd){
 const raw=await git(cwd,'status','--porcelain=v1','--untracked-files=all');
 const diff=await git(cwd,'diff','--stat','HEAD');
 return {files:raw.split('\n').filter(Boolean).slice(0,150),stat:diff.slice(0,16000)};
}
export async function startProtectedJob(projectPath,jobId){
 if(!await gitAvailable(projectPath))throw new Error('안전 실행에는 Git 저장소가 필요해. 프로젝트에 git init을 하거나 별도 백업 후 보호 없는 실행을 명시적으로 선택해.');
 const root=await gitRoot(projectPath);
 if(path.resolve(root)!==path.resolve(projectPath))throw new Error('Git 저장소 최상위 폴더를 프로젝트로 연결해 줘.');
 if((await git(root,'status','--porcelain=v1','--untracked-files=all')).trim())throw new Error('작업 폴더에 미커밋 변경이 있어. 먼저 커밋하거나 보관해 줘.');
 const base=await git(root,'rev-parse','HEAD');
 const branch=`mesh/job-${jobId}`;
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'mesh-worktree-'));
 const worktree=path.join(temp,'project');
 try{await git(root,'worktree','add','-b',branch,worktree,'HEAD')}
 catch(e){fs.rmSync(temp,{recursive:true,force:true});throw new Error('격리 작업 폴더 생성 실패: '+e.message)}
 return {root,worktree,temp,branch,base};
}
export async function reviewProtectedJob(info){
 const working=(await git(info.worktree,'status','--porcelain=v1','--untracked-files=all')).split('\n').filter(Boolean);
 const commits=(await git(info.worktree,'diff','--name-status',info.base,'HEAD')).split('\n').filter(Boolean);
 const files=[...commits.map(x=>'C '+x),...working].slice(0,200);
 const stat=(await git(info.worktree,'diff','--stat',info.base,'HEAD'))+'\n'+(await git(info.worktree,'diff','--stat','HEAD'));
 const untracked=files.filter(x=>x.startsWith('??')).length;
 return {files,stat:stat.slice(0,16000),untracked,branch:info.branch};
}
export async function approveProtectedJob(info){
 if(await git(info.root,'rev-parse','HEAD')!==info.base)throw new Error('원본 브랜치가 변경됐어. 자동 반영을 중단했어.');
 if((await git(info.root,'status','--porcelain=v1','--untracked-files=all')).trim())throw new Error('원본에 미커밋 변경이 있어. 자동 반영을 중단했어.');
 await git(info.worktree,'add','-A');
 const staged=await git(info.worktree,'diff','--cached','--name-only');
 if(staged)await git(info.worktree,'-c','user.name=MESH Approval','-c','user.email=mesh@localhost','commit','-m',`MESH: approve ${info.branch}`);
 const hasCommits=(await git(info.worktree,'rev-parse','HEAD'))!==info.base;
 if(!hasCommits){await cleanupProtectedJob(info);return {applied:false,message:'변경된 파일이 없어.'}}
 await git(info.root,'merge','--ff-only',info.branch);
 await cleanupProtectedJob(info);
 return {applied:true,files:staged.split('\n').filter(Boolean)};
}
export async function cleanupProtectedJob(info){
 try{await git(info.root,'worktree','remove','--force',info.worktree)}finally{
  try{await git(info.root,'branch','-D',info.branch)}catch{}
  fs.rmSync(info.temp,{recursive:true,force:true});
 }
}

export async function previewProtectedJob(info){
  // intent-to-add allows git diff to display new files without staging their content.
  const status=await git(info.worktree,'ls-files','--others','--exclude-standard');
  const names=status.split('\n').filter(Boolean);
  // Avoid unexpectedly dumping huge or binary files into the local browser.
  const small=names.filter(name=>{try{const st=fs.statSync(path.join(info.worktree,name));return st.isFile()&&st.size<=120000}catch{return false}});
  if(small.length)await git(info.worktree,'add','-N','--',...small.slice(0,100));
  let diff='';
  try{diff=await git(info.worktree,'diff','--no-ext-diff','--no-color',info.base,'HEAD','--')+'\n'+await git(info.worktree,'diff','--no-ext-diff','--no-color','HEAD','--')}catch(e){diff=e.message}
  return {diff:diff.slice(0,60000),truncated:diff.length>60000,omittedUntracked:names.filter(n=>!small.includes(n)).slice(0,30)};
}
