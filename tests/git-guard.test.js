import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {startProtectedJob,reviewProtectedJob,previewProtectedJob,approveProtectedJob,cleanupProtectedJob} from '../git-guard.js';
function setup(){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mesh-git-test-'));
 execFileSync('git',['init','-q'],{cwd:tmp});fs.writeFileSync(path.join(tmp,'a.txt'),'initial\n');
 execFileSync('git',['add','.'],{cwd:tmp});execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.test','commit','-qm','initial'],{cwd:tmp});
 return tmp;
}
test('보호된 작업 공간은 승인 전 원본을 수정하지 않고 승인 시 반영한다',async()=>{
 const root=setup();let info;
 try{
  info=await startProtectedJob(root,'approve-test');
  fs.writeFileSync(path.join(info.worktree,'a.txt'),'changed\n');fs.writeFileSync(path.join(info.worktree,'b.txt'),'added\n');
  assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'initial\n');
  const review=await reviewProtectedJob(info);assert.ok(review.files.some(x=>x.includes('b.txt')));
  const preview=await previewProtectedJob(info);assert.ok(preview.diff.includes('changed'));assert.ok(preview.diff.includes('added'));
  const approved=await approveProtectedJob(info);info=null;
  assert.equal(approved.applied,true);assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'changed\n');
  assert.equal(fs.readFileSync(path.join(root,'b.txt'),'utf8'),'added\n');
 }finally{if(info)await cleanupProtectedJob(info);fs.rmSync(root,{recursive:true,force:true})}
});
test('폐기하면 원본이 변경되지 않는다',async()=>{
 const root=setup();let info;
 try{info=await startProtectedJob(root,'reject-test');fs.writeFileSync(path.join(info.worktree,'a.txt'),'bad\n');await cleanupProtectedJob(info);info=null;assert.equal(fs.readFileSync(path.join(root,'a.txt'),'utf8'),'initial\n')}
 finally{if(info)await cleanupProtectedJob(info);fs.rmSync(root,{recursive:true,force:true})}
});
test('원본에 미커밋 변경이 있으면 시작하지 않는다',async()=>{
 const root=setup();try{fs.writeFileSync(path.join(root,'a.txt'),'dirty');await assert.rejects(()=>startProtectedJob(root,'dirty-test'),/미커밋/)}finally{fs.rmSync(root,{recursive:true,force:true})}
});
