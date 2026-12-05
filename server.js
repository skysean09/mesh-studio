import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {DEFAULT_ROUTING,validateRouting,chooseTier,nextTier,modelArgs} from './model-router.js';
import {gitAvailable,gitSummary,startProtectedJob,reviewProtectedJob,approveProtectedJob,cleanupProtectedJob,previewProtectedJob} from './git-guard.js';

const HOME = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HOME, 'public');
const SAVE = process.env.MESH_STATE_FILE || path.join(HOME, '.mesh-state.json');
const PORT = Number(process.env.MESH_PORT || 4177);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('유효하지 않은 MESH_PORT 값');
const LIMIT = 130;
const roles = [
  { id:'lead', name:'총괄 디렉터', short:'LEAD', group:'Leadership', title:'Engineering Director', tint:'#d8b6fb', description:'요구사항 분석, 작업 분배, 의존성 조율, 최종 보고', expertise:'최고 엔지니어링 디렉터. 요청을 명확한 구현 작업으로 분해하고 의존성을 조정한다.' },
  { id:'arch', name:'시스템 아키텍트', short:'ARCH', group:'Design', title:'System Architect', tint:'#82baff', description:'아키텍처, 설계 결정, 리팩터링', expertise:'숙련된 시스템 아키텍트. 유지보수 가능한 설계, 컴포넌트 경계와 기술적 트레이드오프를 고려한다.' },
  { id:'unity', name:'Unity 엔지니어', short:'UNITY', group:'Implementation', title:'Unity / C# Engineer', tint:'#8bdbc6', description:'Unity 게임플레이, C# 스크립트, 게임 시스템', expertise:'시니어 Unity/C# 개발자. 기존 Unity 프로젝트 패턴, 컴포넌트, 직렬화, 성능을 존중한다.' },
  { id:'frontend', name:'프론트엔드 엔지니어', short:'FRONT', group:'Implementation', title:'Frontend Engineer', tint:'#fad08b', description:'웹 UI, 대시보드, 클라이언트 로직', expertise:'시니어 프론트엔드 개발자. 가독성, 접근성, 상태 관리, 상호작용을 중시한다.' },
  { id:'backend', name:'백엔드 엔지니어', short:'BACK', group:'Implementation', title:'Backend Engineer', tint:'#a1adfa', description:'API, 로직, DB, 인프라', expertise:'시니어 백엔드 개발자. 데이터 무결성, 테스트, 보안, 오류 처리를 중시한다.' },
  { id:'qa', name:'테스트 엔지니어', short:'QA', group:'Verification', title:'QA / Test Engineer', tint:'#fab0af', description:'실행 검증, 자동 테스트, 회귀 테스트', expertise:'시니어 QA 엔지니어. 필요한 테스트를 작성·실행하고 재현 가능한 문제만 보고한다.' },
  { id:'review', name:'코드 리뷰어', short:'REVIEW', group:'Verification', title:'Code Reviewer', tint:'#92dfa6', description:'코드 품질, 통합 검토, 위험 요소 확인', expertise:'시니어 코드 리뷰어. 중요한 결함, 회귀 위험, 누락된 테스트를 발견하고 필요한 부분을 수정한다.' }
];
const roleIds = new Set(roles.map(r=>r.id));
const now = () => new Date().toISOString();
const truncate = (s,n=250) => String(s||'').replace(/\x1b\[[0-9;]*m/g,'').slice(0,n);

function initialState() { return { projectPath:'', jobs:[], selectedJobId:null, conversations:{}, routing:validateRouting() }; }
let state = initialState();
try {
  const old = JSON.parse(fs.readFileSync(SAVE,'utf8'));
  if (old && typeof old === 'object') state={...initialState(),...old};
} catch {}
state.jobs=Array.isArray(state.jobs)?state.jobs:[];
try{state.routing=validateRouting(state.routing)}catch{state.routing=validateRouting()}
state.conversations=(state.conversations && typeof state.conversations==='object')?state.conversations:{};
for (const job of state.jobs) {
  if (job.guard && ['running','planning','queued'].includes(job.status) && fs.existsSync(job.guard.worktree)){job.status='review';job.review??={files:['작업 중단 후 복구: 변경 내역을 확인해 줘.'],branch:job.guard.branch};}
  if (job.status==='running'||job.status==='queued'||job.status==='planning') job.status='interrupted';
  for(const t of job.tasks||[]) if(t.status==='running'||t.status==='queued') t.status='interrupted';
}
state.jobs = state.jobs.slice(0,40);
const clients=new Set();
let saveTimer, broadcastTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{
    try { fs.writeFileSync(SAVE+'.tmp',JSON.stringify(state,null,2));fs.renameSync(SAVE+'.tmp',SAVE); } catch(e) {console.error('save',e.message);}
  },750);
}
function publicState() {
  return { ...state, roles, busy: Boolean(activeRun), platform:process.platform, version:'0.3.0' };
}
function publish() {
  persist();
  if (broadcastTimer) return;
  broadcastTimer=setTimeout(()=>{
    broadcastTimer=null;
    const message=`event: state\ndata: ${JSON.stringify(publicState())}\n\n`;
    for(const c of [...clients]) { try {c.write(message);}catch{clients.delete(c);} }
  },90);
}
function log(job, task, kind, message) {
  const entry={ at:now(), taskId:task?.id??null, agentId:task?.agentId??null, kind, text:truncate(message,540) };
  job.logs.push(entry);
  if(job.logs.length>LIMIT)job.logs.splice(0,job.logs.length-LIMIT);
  if(task){task.lastActivity=entry.text;task.logs??=[];task.logs.push(entry);if(task.logs.length>65)task.logs.shift();}
  publish();
}
function envForCodex(){
  const env={...process.env};
  for(const key of ['OPENAI_API_KEY','CODEX_API_KEY','AZURE_OPENAI_API_KEY','OPENAI_BASE_URL','OPENAI_API_BASE']) delete env[key];
  return env;
}
function execCodexCommand(args,options={}) {
  // Windows npm's codex.cmd is invoked via cmd.exe; prompts are sent via stdin, never shell arguments.
  if(process.platform==='win32'){
    const command='codex '+args.join(' ');
    return spawn(process.env.ComSpec||'cmd.exe',['/d','/s','/c',command],{...options,windowsHide:true,env:envForCodex()});
  }
  return spawn('codex',args,{...options,env:envForCodex()});
}
function inspectCodex() {
  return new Promise(resolve=>{
    const cmd=process.platform==='win32'?(process.env.ComSpec||'cmd.exe'):'codex';
    const args=process.platform==='win32'?['/d','/s','/c','codex login status']:['login','status'];
    execFile(cmd,args,{timeout:8000,windowsHide:true,env:envForCodex()},(err,stdout,stderr)=>{
      resolve({ready:!err,detail:truncate((stdout||stderr||err?.message||'').trim(),320)});
    });
  });
}
function cancelChild(child){
  try{
    if (process.platform==='win32') {
      spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
    } else child.kill('SIGTERM');
  }catch{}
}
let activeRun=null;
function executeCodex(job,task,prompt,readOnly=false,selectedTier='balanced'){
  return new Promise((resolve,reject)=>{
    if(!fs.existsSync(job.executionPath||job.projectPath))return reject(new Error('프로젝트 폴더가 존재하지 않아.'));
    task.status='running';task.startedAt=now();log(job,task,'status','작업 시작 · Codex 연결 중');
    const args=['exec','--json','--skip-git-repo-check','--sandbox',readOnly?'read-only':'workspace-write',...modelArgs(selectedTier,job.routing||state.routing),'-'];
    task.selectedTier=selectedTier;task.selectedModel=(job.routing||state.routing).models[selectedTier]||'Codex CLI 기본 모델';
    log(job,task,'model',`모델 ${selectedTier.toUpperCase()} · ${task.selectedModel} · ${task.modelReason||'자동 선택'}`);
    let child;
    try{child=execCodexCommand(args,{cwd:job.executionPath||job.projectPath,stdio:['pipe','pipe','pipe']});}
    catch(e){return reject(e);}
    activeRun?.children.add(child);
    let stdout='',stderr='',lastText='',turnFailed=false,finished=false,turnCompleted=false;
    const hardTimer=setTimeout(()=>{cancelChild(child);finish(new Error('Codex 작업 제한시간(30분) 초과'));},30*60*1000);
    let timeoutHandle=null;
    const finish=(err)=>{
      if(finished)return;
      finished=true;
      clearTimeout(timeoutHandle);clearTimeout(hardTimer);
      activeRun?.children.delete(child);
      task.endedAt=now();
      if(err){task.status=activeRun?.aborted?'cancelled':'error';log(job,task,'error',err.message);reject(err);}
      else{task.status='done';task.result=truncate(lastText,8000);log(job,task,'done','작업 완료');resolve(lastText);}
    };
    child.on('error',e=>finish(new Error('Codex 실행 실패: '+e.message+' · Codex 설치와 로그인을 확인해.')));
    child.stdin.on('error',()=>{});
    child.stdin.end(prompt,'utf8');
    function onEvent(event){
      if(event.type==='thread.started'&&event.thread_id)task.threadId=event.thread_id;
      if(event.type==='turn.failed'){turnFailed=true;log(job,task,'error',event.error?.message||'Codex 턴 오류');}
      if(event.type==='error'){log(job,task,'error',event.message||JSON.stringify(event));}
      const item=event.item;
      if(item&&(event.type==='item.started'||event.type==='item.completed'||event.type==='item.updated')){
        const t=item.type||'activity';
        if(t==='agent_message'&&item.text){lastText=item.text;if(event.type==='item.completed')log(job,task,'message',truncate(item.text,420));}
        else if(t==='command_execution'){
          if(event.type==='item.started')log(job,task,'command',item.command||'명령 실행');
          if(event.type==='item.completed')log(job,task,item.exit_code===0?'command':'error',`명령 종료 (${item.exit_code??'?'}) · ${truncate(item.aggregated_output,180)}`);
        }else if(t==='file_change'&&event.type==='item.completed')log(job,task,'file','파일 변경: '+(item.changes?.map(c=>c.path).join(', ')||'완료'));
        else if(event.type==='item.completed'&&t!=='reasoning')log(job,task,'activity',t.replaceAll('_',' '));
      }
      if(event.type==='turn.completed'){turnCompleted=true;
        if(event.usage){task.usage=event.usage;publish();}
        // On Windows, the CLI can linger after turn.completed. Allow a brief grace period.
        timeoutHandle=setTimeout(()=>{if(!finished){cancelChild(child);finish(turnFailed?new Error('Codex 작업 실패'):null);}},5000);
      }
    }
    function consume(chunk){
      stdout+=chunk.toString();let idx;
      while((idx=stdout.indexOf('\n'))!==-1){
        const line=stdout.slice(0,idx).trim();stdout=stdout.slice(idx+1);
        if(line){try{onEvent(JSON.parse(line));}catch{log(job,task,'activity',truncate(line,160));}}
      }
      if(stdout.length>5_000_000)stdout=stdout.slice(-1000);
    }
    child.stdout.on('data',consume);
    child.stderr.on('data',c=>{stderr+=c.toString();if(stderr.length>20000)stderr=stderr.slice(-20000);});
    child.on('close',code=>{
      if(stdout.trim()){try{onEvent(JSON.parse(stdout.trim()));}catch{}}
      if(activeRun?.aborted)return finish(new Error('사용자가 작업을 중단했어.'));
      if(code!==0||turnFailed||!turnCompleted) return finish(new Error(truncate(stderr.trim()||`Codex 실행 오류 (종료 코드 ${code})`,400)));
      finish();
    });
  });
}
const plannerPrompt = (input) => `너는 대규모 소프트웨어 개발팀의 엔지니어링 디렉터야.\n아래 개발 요청을 수행 가능한 작업으로 분해해. 직접 파일을 수정하지 마.\n코드 수정은 다른 담당자들이 진행한다. 2~7개의 실질적인 작업을 제안하고 의존성을 정확히 연결해.\nUnity 게임 개발 요청이면 유니티/C# 역할을 우선적으로 활용해. 검증이 필요하면 qa/review를 마지막에 배치해.\n가능한 역할: arch (설계), unity (Unity/C#), frontend (웹 UI), backend (API/DB), qa (테스트), review (최종 리뷰).\n없는 기술이나 역할을 억지로 포함하지 마. 단순한 요청이면 작업 수를 줄여.\n오직 다음 JSON 하나만 출력해. 코드 펜스나 설명 금지.\n{"summary":"구현 목표","tasks":[{"id":"t1","agent":"arch","title":"작업 제목","instructions":"구체적인 작업 지침과 완료 조건","dependsOn":[]},{"id":"t2","agent":"unity","title":"구현 작업","instructions":"실행 가능한 작업 지침","dependsOn":["t1"]}]}\n사용자 요청:\n${input}`;
const rolePrompt=(role,description,job)=>`너는 개발 조직의 ${role.name} (${role.title}) 담당 Codex 에이전트야. ${role.expertise}\n현재 프로젝트 루트가 작업 폴더다. 기존 코드를 충분히 확인한 후 필요한 파일을 실제로 변경해.\n다른 동료들이 진행한 변경 사항은 유지하고 관련 없는 파일은 수정하지 마. 위험한 삭제, 리셋, force push, 자격증명 노출은 하지 마.\n요청한 일을 가능한 범위에서 끝까지 구현하고 가능한 테스트를 실행해. 테스트나 Unity Editor가 실행되지 않으면 솔직하게 보고해.\n마지막에는 변경 사항, 실행한 검증, 남은 문제를 간결한 한국어로 보고해.\n전체 상위 요청: ${job.prompt}\n너에게 배정된 업무: ${description}`;
function parsePlan(text,prompt){
  let parsed;
  try{parsed=JSON.parse(text.trim());}catch{
    const block=text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if(block){try{parsed=JSON.parse(block[1]);}catch{}}
    if(!parsed){const left=text.indexOf('{'),right=text.lastIndexOf('}');if(left>=0&&right>left)try{parsed=JSON.parse(text.slice(left,right+1));}catch{}}
  }
  if(!parsed?.tasks?.length)throw new Error('팀장 계획을 JSON으로 읽지 못했어. 개인 작업으로 다시 시도해.');
  const tasks=parsed.tasks.slice(0,8).map((t,i)=>({
    id:'t'+(i+1),originalId:String(t.id||'t'+(i+1)),agentId:roleIds.has(t.agent)&&t.agent!=='lead'?t.agent:'arch',
    title:truncate(t.title||'개발 작업',90),description:truncate(t.instructions||prompt,2500),
    deps:Array.isArray(t.dependsOn)?t.dependsOn.map(String):[],status:'queued',logs:[],createdAt:now()
  }));
  const idMap=new Map(tasks.map(t=>[t.originalId,t.id]));
  for(const [index,t] of tasks.entries()){
    t.deps=[...new Set(t.deps.map(d=>idMap.get(d)).filter(d=>d&&d!==t.id&&Number(d.slice(1))<=index))];
    delete t.originalId;
  }
  return {summary:truncate(parsed.summary||prompt,500),tasks};
}
function makeJob(body){
  if(!state.projectPath||!fs.existsSync(state.projectPath))throw new Error('먼저 프로젝트 폴더를 설정해.');
  const prompt=String(body.prompt||'').trim();
  if(!prompt||prompt.length>10000)throw new Error('개발 지시를 1~10,000자로 입력해.');
  const mode=body.mode==='direct'?'direct':'team';
  const agentId=roleIds.has(body.agentId)?body.agentId:'unity';
  const unsafe=body.allowUnsafe===true;
  const askOnly=body.askOnly===true;
  const routing=validateRouting(body.routing??state.routing);
  const job={routing,id:randomUUID().slice(0,12),prompt,mode,status:mode==='team'?'planning':'running',projectPath:state.projectPath,summary:'',createdAt:now(),tasks:[],logs:[],unsafe,askOnly,review:null};
  if(mode==='direct')job.tasks=[{id:'t1',agentId,title:truncate(prompt,85),description:prompt,deps:[],status:'queued',logs:[],createdAt:now()}];
  else job.tasks=[{id:'plan',agentId:'lead',title:'개발 업무 분석 · 작업 계획',description:prompt,deps:[],status:'queued',logs:[],createdAt:now()}];
  state.jobs.unshift(job);state.jobs=state.jobs.slice(0,40);state.selectedJobId=job.id;
  publish();return job;
}
async function runJob(job){
  activeRun={jobId:job.id,aborted:false,children:new Set()};
  let guard=null;
  try{
    if(!job.unsafe&&!job.askOnly){
      guard=await startProtectedJob(job.projectPath,job.id);
      job.guard=guard;job.executionPath=guard.worktree;
      log(job,null,'status','Git 격리 작업 공간 생성 완료 · 원본은 변경되지 않아.');
    }else if(job.askOnly){log(job,null,'status','읽기 전용 상담 모드 · 파일 수정 없음');}
    else{log(job,null,'status','주의: Git 보호 없는 직접 수정 모드');}
    if(job.mode==='team'){
      const planTask=job.tasks[0];
      const planned=chooseTier({title:'업무 계획',description:job.prompt,agentId:'lead'},job.routing);
      planTask.modelReason=planned.reason;
      const raw=await executeCodex(job,planTask,plannerPrompt(job.prompt),true,planned.tier);
      if(activeRun.aborted)throw new Error('중단됨');
      const parsed=parsePlan(raw,job.prompt);
      job.summary=parsed.summary;
      job.tasks.push(...parsed.tasks);
      job.status='running';log(job,null,'status',`${parsed.tasks.length}개 업무 분배 완료`);
    }
    while(true){
      if(activeRun.aborted)throw new Error('중단됨');
      const waiting=job.tasks.filter(t=>t.status==='queued');
      if(!waiting.length)break;
      let task=waiting.find(t=>t.deps.every(dep=>job.tasks.find(o=>o.id===dep)?.status==='done'));
      if(!task){
        for(const t of waiting){t.status='blocked';log(job,t,'error','선행 작업이 완료되지 않았어.');}
        throw new Error('업무 의존성 때문에 진행할 수 없어.');
      }
      const role=roles.find(r=>r.id===task.agentId);
      const prompt=job.askOnly?`너는 ${role.name} 담당자야. 아래 요청에 설명과 조언으로 답해. 파일 수정과 명령 실행은 하지 마.\n요청: ${task.description}`:rolePrompt(role,task.description,job);
      const choice=chooseTier(task,job.routing);task.modelReason=choice.reason;
      let tier=choice.tier;
      for(let attempt=0;;attempt++){
        try{await executeCodex(job,task,prompt,job.askOnly,tier);break;}
        catch(err){
          if(activeRun.aborted||!job.routing.autoEscalate||attempt>=job.routing.maxEscalations||tier==='powerful'||!isRetryableModelFailure(err))throw err;
          const next=nextTier(tier);log(job,task,'model',`실패 원인 검토 후 모델 상향 ${tier} → ${next} (재시도 ${attempt+1})`);tier=next;
        }
      }
    }
    if(guard){job.review=await reviewProtectedJob(guard);job.status='review';log(job,null,'status','작업 완료 · 변경 파일을 검토하고 승인하거나 폐기해.');}
    else{job.status='done';log(job,null,'done','모든 작업 완료 · 직접 수정 모드');}
    job.finishedAt=now();
  }catch(e){
    job.status=activeRun?.aborted?'cancelled':'error';job.finishedAt=now();
    for(const t of job.tasks)if(t.status==='queued')t.status=job.status==='cancelled'?'cancelled':'blocked';
    log(job,null,'error',truncate(e.message,300));
  }finally{
    if(guard&&job.status!=='review'){try{await cleanupProtectedJob(guard)}catch(e){console.error('worktree cleanup',e.message)}delete job.guard;delete job.executionPath;}
    activeRun=null;
    if(job.chatAgentId){const thread=state.conversations[job.chatAgentId]??=[];const result=job.tasks.find(t=>t.status==='done')?.result||job.logs.at(-1)?.text||job.status;thread.push({at:now(),who:'agent',text:truncate(result,3500),jobId:job.id});if(thread.length>40)thread.splice(0,thread.length-40)}
    publish();
  }
}
// Retry only transient/model-capacity failures; avoid repeating dangerous code edits after arbitrary failures.
function isRetryableModelFailure(error){return /rate.limit|429|overload|capacity|model.*unavailable|timeout|timed out|시간 초과/i.test(String(error?.message||''));}
function stopJob(){
  if(!activeRun)return false;
  activeRun.aborted=true;
  for(const child of activeRun.children)cancelChild(child);
  publish();return true;
}
function sendJson(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});res.end(JSON.stringify(obj));}
function readBody(req){return new Promise((resolve,reject)=>{
  let data='';req.on('data',c=>{data+=c;if(data.length>20000){reject(new Error('요청이 너무 커.'));req.destroy();}});
  req.on('end',()=>{try{resolve(data?JSON.parse(data):{});}catch{reject(new Error('JSON 형식 오류'));}});req.on('error',reject);
});}
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
const server=http.createServer(async(req,res)=>{
  const host = String(req.headers.host || '');
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) return sendJson(res,403,{error:'로컬 접속만 허용돼.'});
  if(req.method==='POST'){
    const origin=req.headers.origin;
    if(origin && origin!==`http://${host}`) return sendJson(res,403,{error:'외부 사이트에서의 요청은 허용되지 않아.'});
    if(!origin && req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site'])) return sendJson(res,403,{error:'외부 요청 차단'});
    if(!String(req.headers['content-type']||'').startsWith('application/json'))return sendJson(res,415,{error:'JSON 요청만 허용'});
  }
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/api/events'&&req.method==='GET'){
    res.writeHead(200,{'Content-Type':'text/event-stream','X-Frame-Options':'DENY','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);clients.add(res);
    const timer=setInterval(()=>{try{res.write(': heartbeat\n\n');}catch{}},20000);
    req.on('close',()=>{clients.delete(res);clearInterval(timer);});return;
  }
  if(url.pathname.startsWith('/api/')){
    if(req.method==='GET'&&url.pathname==='/api/state')return sendJson(res,200,publicState());
    if(req.method==='GET'&&url.pathname==='/api/status')return sendJson(res,200,{...(await inspectCodex()),projectPath:state.projectPath,git:state.projectPath?await gitAvailable(state.projectPath):false});
    if(req.method==='GET'&&url.pathname==='/api/review-diff'){
      try{const j=state.jobs.find(x=>x.id===url.searchParams.get('jobId'));if(!j?.guard||j.status!=='review')throw new Error('검토 대상이 없어.');return sendJson(res,200,await previewProtectedJob(j.guard));}
      catch(e){return sendJson(res,400,{error:e.message})}
    }
    if(req.method==='GET'&&url.pathname==='/api/git-status'){try{return sendJson(res,200,{git:state.projectPath?await gitAvailable(state.projectPath):false,...(state.projectPath&&await gitAvailable(state.projectPath)?await gitSummary(state.projectPath):{})})}catch(e){return sendJson(res,400,{error:e.message})}}
    if(req.method!=='POST')return sendJson(res,405,{error:'허용되지 않는 요청'});
    try{
      const body=await readBody(req);
      if(url.pathname==='/api/routing'){
        if(activeRun)throw new Error('작업 중에는 모델 설정을 변경할 수 없어.');
        state.routing=validateRouting(body);publish();return sendJson(res,200,{ok:true,routing:state.routing});
      }
      if(url.pathname==='/api/project'){
        if(activeRun)throw new Error('작업 중에는 프로젝트 폴더를 바꿀 수 없어.');
        const input=String(body.path||'').trim().replace(/^"|"$/g,'');
        if(!input)throw new Error('작업할 폴더 경로를 입력해.');
        const p=path.resolve(input);
        if(!fs.statSync(p).isDirectory())throw new Error('폴더가 아니야.');
        state.projectPath=p;publish();return sendJson(res,200,{ok:true,path:p});
      }
      if(url.pathname==='/api/review'){
        if(activeRun)throw new Error('실행 중에는 승인할 수 없어.');
        const job=state.jobs.find(j=>j.id===body.jobId);
        if(!job||job.status!=='review'||!job.guard)throw new Error('검토할 작업이 없어.');
        if(body.action==='approve'){
          const result=await approveProtectedJob(job.guard);job.status='done';job.approval=result;
          log(job,null,'done',result.applied?'원본 프로젝트에 승인된 변경을 반영했어.':'변경 사항이 없어.');
        }else if(body.action==='reject'){await cleanupProtectedJob(job.guard);job.status='rejected';log(job,null,'status','변경을 폐기했어. 원본 프로젝트는 그대로야.');}
        else throw new Error('approve 또는 reject만 허용돼.');
        delete job.guard;delete job.executionPath;publish();return sendJson(res,200,{ok:true,status:job.status});
      }
      if(url.pathname==='/api/agent-chat'){
        const role=roles.find(r=>r.id===body.agentId);if(!role)throw new Error('알 수 없는 에이전트야.');
        const message=String(body.message||'').trim();if(!message||message.length>5000)throw new Error('메시지는 1~5000자로 입력해.');
        if(activeRun||state.jobs.some(j=>j.status==='planning'||j.status==='running'))throw new Error('현재 작업이 끝난 후 대화할 수 있어.');
        const thread=state.conversations[role.id]??=[];thread.push({at:now(),who:'user',text:message});if(thread.length>40)thread.splice(0,thread.length-40);
        const context=thread.slice(-7).map(m=>`${m.who==='user'?'사용자':'에이전트'}: ${truncate(m.text,800)}`).join('\n');
        const job=makeJob({prompt:`[이전 대화 맥락]\n${context}\n\n[현재 요청]\n${message}`,mode:'direct',agentId:role.id,allowUnsafe:body.allowUnsafe===true,askOnly:body.askOnly!==false});
        job.chatAgentId=role.id;setImmediate(()=>runJob(job).catch(console.error));publish();return sendJson(res,201,{ok:true,jobId:job.id});
      }
      if(url.pathname==='/api/jobs'){
        if(activeRun||state.jobs.some(j=>j.status==='planning'||j.status==='running'))throw new Error('현재 작업이 끝나거나 중단된 뒤 시작할 수 있어.');
        const job=makeJob(body);
        setImmediate(()=>{runJob(job).catch(console.error);});
        return sendJson(res,201,{ok:true,jobId:job.id});
      }
      if(url.pathname==='/api/cancel')return sendJson(res,200,{ok:stopJob()});
      if(url.pathname==='/api/select'){
        const job=state.jobs.find(j=>j.id===body.jobId);
        if(!job)throw new Error('작업을 찾지 못했어.');
        state.selectedJobId=job.id;publish();return sendJson(res,200,{ok:true});
      }
      return sendJson(res,404,{error:'없는 경로야.'});
    }catch(e){return sendJson(res,400,{error:e.message||'요청 실패'});}
  }
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();}
  const file=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).slice(1);
  const full=path.resolve(PUBLIC,file);
  if(!full.startsWith(PUBLIC+path.sep)&&full!==path.join(PUBLIC,'index.html')){res.writeHead(403);return res.end();}
  fs.readFile(full,(err,data)=>{
    if(err){res.writeHead(404);return res.end('Not found');}
    res.writeHead(200,{'Content-Type':(mime[path.extname(full)]||'application/octet-stream')+'; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'"});
    if(req.method==='HEAD')res.end();else res.end(data);
  });
});
if(process.env.MESH_TEST!=='1'){
  server.listen(PORT,'127.0.0.1',()=>{
    console.log(`\n  MESH / Codex Studio · http://127.0.0.1:${PORT}\n  프로젝트 폴더를 설정하고 바로 시작해.\n`);
  });
}
export {server,parsePlan,plannerPrompt,roles,envForCodex};
