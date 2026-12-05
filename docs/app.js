const $ = (sel) => document.querySelector(sel);
const els = {
  projectName:$('#projectName'),projectPathLabel:$('#projectPathLabel'),projectModal:$('#projectModal'),projectInput:$('#projectInput'),
  agentList:$('#agentList'),directAgent:$('#directAgent'),directAgentBox:$('#directAgentBox'),prompt:$('#prompt'),runMode:$('#runMode'),
  runJob:$('#runJob'),cancelJob:$('#cancelJob'),runningCount:$('#runningCount'),finishedCount:$('#finishedCount'),
  activityLog:$('#activityLog'),logCount:$('#logCount'),graphCaption:$('#graphCaption'),graphViewport:$('#graphViewport'),
  graphContent:$('#graphContent'),graphEdges:$('#graphEdges'),graphNodes:$('#graphNodes'),inspectorBody:$('#inspectorBody'),
  jobList:$('#jobList'),historyCount:$('#historyCount'),zoomLabel:$('#zoomLabel'),connectionLabel:$('#connectionLabel')
};
let state={roles:[],jobs:[],projectPath:'',busy:false,selectedJobId:null};
let nodeSelected='';
let currentGraphKey='', graphNodes=[],graphLinks=[],pointMap=new Map(),currentGraphWidth=1400,currentGraphHeight=500;
let view={x:0,y:0,s:1},pointerStart=null,toastTimer=null;
const escapeHtml=(value)=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const clean=(s,n=140)=>String(s??'').slice(0,n);
const dateTime=(str)=>{try{return new Date(str).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})}catch{return '--:--:--'}};
const shortStatus={queued:'대기',planning:'계획 중',running:'실행 중',done:'완료',error:'실패',blocked:'보류',cancelled:'중단',interrupted:'중단',review:'승인 대기',rejected:'폐기'};
const role=(id)=>state.roles.find(r=>r.id===id)||state.roles[0];
const activeJob=()=>state.jobs.find(j=>j.id===state.selectedJobId)||state.jobs[0]||null;
const taskForRole=(id)=>activeJob()?.tasks?.filter(t=>t.agentId===id).at(-1)||null;
const nodeStatus=(id)=>{
  const tasks=activeJob()?.tasks?.filter(t=>t.agentId===id)||[];
  return tasks.find(t=>t.status==='running')?.status || tasks.find(t=>t.status==='error')?.status || tasks.at(-1)?.status || 'queued';
};
function toast(message){const t=$('#toast');t.textContent=message;t.classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.add('hidden'),4400)}
async function api(route,payload){
  const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  let data;try{data=await r.json()}catch{throw Error('서버 응답을 읽을 수 없어.')}
  if(!r.ok)throw Error(data.error||'요청 실패');return data;
}
function renderHeader(){
  const name=state.projectPath?state.projectPath.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1):'프로젝트 없음';
  els.projectName.textContent=name;els.projectPathLabel.textContent=state.projectPath||'먼저 작업 폴더를 선택해.';
  const job=activeJob();
  els.runningCount.textContent=String(job?.tasks?.filter(t=>t.status==='running').length||0).padStart(2,'0');
  els.finishedCount.textContent=String(job?.tasks?.filter(t=>t.status==='done').length||0).padStart(2,'0');
  els.runJob.disabled=state.busy;
  els.cancelJob.classList.toggle('hidden',!state.busy);
}
function renderAgents(){
  els.agentList.innerHTML=state.roles.map(r=>`<button class="agent-item ${nodeSelected==='role:'+r.id?'is-selected':''}" data-role="${escapeHtml(r.id)}" style="--agent:${r.tint}"><span class="agent-icon">${escapeHtml(r.short.slice(0,2))}</span><span class="agent-details"><b>${escapeHtml(r.name)}</b><small>${escapeHtml(r.title)}</small></span><i class="agent-state ${nodeStatus(r.id)}"></i></button>`).join('');
  els.agentList.querySelectorAll('[data-role]').forEach(btn=>btn.addEventListener('click',()=>{nodeSelected='role:'+btn.dataset.role;renderAgents();renderInspector();renderChat();highlightNodes()}));
}
function renderHistory(){
  els.historyCount.textContent=String(state.jobs.length).padStart(2,'0');
  els.jobList.innerHTML=state.jobs.length?state.jobs.map(job=>`<button class="job-item ${activeJob()?.id===job.id?'selected':''}" data-job="${escapeHtml(job.id)}"><div class="job-item-top"><b>${job.mode==='team'?'TEAM TASK':'DIRECT TASK'}</b><span>${shortStatus[job.status]||job.status} · ${dateTime(job.createdAt).slice(0,5)}</span></div><div class="job-item-title">${escapeHtml(job.prompt)}</div></button>`).join(''):'<div class="history-empty">진행한 작업이 없어.</div>';
  els.jobList.querySelectorAll('[data-job]').forEach(b=>b.addEventListener('click',async()=>{
    const id=b.dataset.job;$('#reviewDiff').classList.add('hidden');nodeSelected='';state.selectedJobId=id;renderAll(true);
    try{await api('select',{jobId:id})}catch(e){toast(e.message)}
  }));
}
function renderLogs(){
  const job=activeJob(),logs=job?.logs||[];
  els.logCount.textContent=logs.length+' EVENTS';
  const output=logs.slice(-38).map(l=>`<div class="log-line ${escapeHtml(l.kind)}"><span class="log-time">${dateTime(l.at)}</span><span class="log-agent">${escapeHtml(role(l.agentId)?.short||'SYSTEM')}</span><span class="log-body">${escapeHtml(l.text)}</span></div>`).join('');
  const element=els.activityLog;
  const keepBottom=element.scrollTop+element.clientHeight>=element.scrollHeight-20;
  element.innerHTML=output||'<div class="empty-console">아직 실행 기록이 없어. 아래에서 첫 개발 지시를 내려봐.</div>';
  if(keepBottom)element.scrollTop=element.scrollHeight;
}
function renderInspector(){
  if(!nodeSelected){els.inspectorBody.innerHTML='<div class="empty-inspector"><div class="empty-graphic">⌘</div><b>노드를 선택해 봐</b><p>에이전트의 담당 업무와 실행 기록, 연결 관계를 확인할 수 있어.</p></div>';return;}
  const isTask=nodeSelected.startsWith('task:');
  const selectedTask=isTask?activeJob()?.tasks?.find(t=>t.id===nodeSelected.slice(5)):null;
  const agentId=selectedTask?.agentId || (nodeSelected.startsWith('role:')?nodeSelected.slice(5):null);
  const r=role(agentId);if(!r)return;
  const t=selectedTask||taskForRole(agentId);
  const status=selectedTask?.status||nodeStatus(agentId);
  const entries=t?.logs?.slice(-9).reverse()||[];
  els.inspectorBody.innerHTML=`<div class="inspect-kicker">${isTask?'TASK INSPECTOR':'AGENT INSPECTOR'} / ${escapeHtml(r.group.toUpperCase())}</div><div class="inspect-icon" style="--agent:${r.tint}">${escapeHtml(r.short.slice(0,2))}</div><h2 class="inspect-title">${escapeHtml(r.name)}</h2><div class="inspect-subtitle">${escapeHtml(r.title)}</div><div class="inspect-status"><span>현재 상태</span><span>${shortStatus[status]||'대기'}</span></div><div class="inspect-divider"></div><div class="inspect-heading">RESPONSIBILITY</div><div class="inspect-desc">${escapeHtml(t?.description||r.description)}</div>${t?`<div class="inspect-divider"></div><div class="inspect-heading">ASSIGNED TASK</div><div class="inspect-desc">${escapeHtml(t.title)}</div>`:''}${t?.selectedTier?`<div class="inspect-divider"></div><div class="inspect-heading">MODEL ROUTING</div><div class="inspect-desc">${escapeHtml(t.selectedTier.toUpperCase())} · ${escapeHtml(t.selectedModel||'기본 모델')}<br>${escapeHtml(t.modelReason||'')}</div>`:''}${t?.result?`<div class="inspect-divider"></div><div class="inspect-heading">CODEX RESULT</div><div class="inspect-desc">${escapeHtml(t.result)}</div>`:''}<div class="inspect-divider"></div><div class="inspect-heading">RECENT ACTIVITY</div><div class="inspect-logs">${entries.length?entries.map(l=>`<div class="inspect-log"><small>${dateTime(l.at)} · ${escapeHtml(l.kind)}</small>${escapeHtml(l.text)}</div>`).join(''):'<div class="inspect-desc">기록 없음</div>'}</div>${!state.busy?`<button class="inspect-action" id="assignAgent">이 에이전트에게 직접 작업 지시 ↗</button>`:''}`;
  $('#assignAgent')?.addEventListener('click',()=>{els.runMode.value='direct';els.directAgentBox.classList.remove('hidden');els.directAgent.value=r.id;els.prompt.focus();toast(r.name+'에게 지시하도록 설정했어.')});
}
// Graph geometry is deterministic. Each card is a node and dependencies are drawn as directed links.
function makeOrgGraph(){
  const coords={lead:[45,135],arch:[270,135],unity:[500,0],frontend:[500,135],backend:[500,270],qa:[730,135],review:[955,135]};
  const nodes=state.roles.map(r=>({key:'role:'+r.id,agentId:r.id,x:coords[r.id]?.[0]||360,y:coords[r.id]?.[1]||460,label:r.name,description:r.description,status:'queued',index:-1}));
  const edges=[['lead','arch'],['arch','unity'],['arch','frontend'],['arch','backend'],['unity','qa'],['frontend','qa'],['backend','qa'],['qa','review']].map(([a,b])=>['role:'+a,'role:'+b]);
  return {nodes,edges};
}
function makeJobGraph(job){
  const items=job.tasks||[];
  const level=new Map();
  const levels=[];
  items.forEach((t,i)=>{
    const deps=t.deps||[];
    const n= t.id==='plan'?0:Math.max(1,...deps.map(d=>(level.get(d)??0)+1));
    level.set(t.id,n);if(!levels[n])levels[n]=[];levels[n].push(t);
  });
  const nodes=[],edges=[];
  for(let l=0;l<levels.length;l++){
    const line=levels[l]||[];
    const maxHeight=Math.max(0,(line.length-1)*154);
    for(let i=0;i<line.length;i++){
      const task=line[i];
      nodes.push({key:'task:'+task.id,agentId:task.agentId,x:65+l*285,y:65+i*154+(310-maxHeight)/2,label:task.title,description:task.lastActivity||task.description,status:task.status,index:i});
      if(task.id==='plan')continue;
      const ds=(task.deps?.length?task.deps:(job.mode==='team'?['plan']:[]));
      for(const d of ds)edges.push(['task:'+d,'task:'+task.id]);
    }
  }
  if(job.mode==='direct'&&items.length===1){nodes[0].x=75;nodes[0].y=220;}
  return {nodes,edges};
}
function graphSignature(){const job=activeJob();return (job?.id||'org')+':' +(job?.tasks||[]).map(t=>`${t.id}/${t.deps?.join(',')}`).join(';');}
function rebuildGraph(reset=false){
  const signature=graphSignature();if(signature===currentGraphKey&&!reset){updateGraphStatuses();return;}
  currentGraphKey=signature;
  const job=activeJob();({nodes:graphNodes,edges:graphLinks}=(job?makeJobGraph(job):makeOrgGraph()));
  if(!graphNodes.length){({nodes:graphNodes,edges:graphLinks}=makeOrgGraph());}
  currentGraphWidth=Math.max(700,...graphNodes.map(n=>n.x+235));
  currentGraphHeight=Math.max(365,...graphNodes.map(n=>n.y+135));
  pointMap=new Map(graphNodes.map(n=>[n.key,n]));
  els.graphContent.style.width=currentGraphWidth+'px';els.graphContent.style.height=currentGraphHeight+'px';
  els.graphEdges.setAttribute('width',currentGraphWidth);els.graphEdges.setAttribute('height',currentGraphHeight);
  els.graphNodes.innerHTML=graphNodes.map(n=>nodeHtml(n)).join('');
  els.graphCaption.textContent=job?`TASK FLOW / ${graphNodes.length} NODES`:`ORG CHART / ${graphNodes.length} AGENTS`;
  drawEdges();
  els.graphNodes.querySelectorAll('.node').forEach(button=>button.addEventListener('click',e=>{e.stopPropagation();nodeSelected=button.dataset.node;renderInspector();renderAgents();renderChat();highlightNodes()}));
  requestAnimationFrame(fitGraph);
}
function nodeHtml(n){
  const r=role(n.agentId),status=n.status;
  return `<button class="node ${status} ${nodeSelected===n.key?'selected':''}" data-node="${escapeHtml(n.key)}" style="left:${n.x}px;top:${n.y}px;--node-accent:${r.tint}"><i class="port in"></i><i class="port out"></i><div class="node-top"><span class="node-code">${escapeHtml(r.short)}</span><span class="node-status">${shortStatus[status]||'대기'}</span></div><div class="node-title">${escapeHtml(n.label)}</div><div class="node-description">${escapeHtml(clean(n.description,90))}</div><div class="node-progress"><span style="width:${status==='done'?100:status==='running'?52:0}%"></span></div></button>`;
}
function highlightNodes(){els.graphNodes.querySelectorAll('.node').forEach(el=>el.classList.toggle('selected',el.dataset.node===nodeSelected))}
function updateGraphStatuses(){
  const job=activeJob();
  graphNodes.forEach(n=>{
    if(n.key.startsWith('task:')){
      const t=job?.tasks?.find(task=>task.id===n.key.slice(5));if(t){n.status=t.status;n.description=t.lastActivity||t.description;}
    }else n.status=nodeStatus(n.agentId);
    const element=[...els.graphNodes.children].find(e=>e.dataset.node===n.key);
    if(element){element.className=`node ${n.status} ${nodeSelected===n.key?'selected':''}`;element.querySelector('.node-status').textContent=shortStatus[n.status]||'대기';element.querySelector('.node-description').textContent=clean(n.description,90);element.querySelector('.node-progress span').style.width=(n.status==='done'?100:n.status==='running'?52:0)+'%';}
  });
  drawEdges();
}
function drawEdges(){
  els.graphEdges.innerHTML=graphLinks.map(([start,end])=>{
    const s=pointMap.get(start),e=pointMap.get(end);if(!s||!e)return '';
    const x1=s.x+215,y1=s.y+55,x2=e.x,y2=e.y+55;
    const dx=Math.max(45,(x2-x1)*.52);
    const stateClass=e.status==='running'?'running':e.status==='done'?'done':e.status==='error'?'error':'';
    return `<path class="edge ${stateClass}" d="M ${x1} ${y1} C ${x1+dx} ${y1}, ${x2-dx} ${y2}, ${x2} ${y2}"/><path d="M ${x2-7} ${y2-4} L ${x2} ${y2} L ${x2-7} ${y2+4}" fill="none" stroke="${e.status==='running'?'#70d9b7':'#58657a'}" stroke-width="1.6"/>`;
  }).join('');
}
function applyView(){els.graphContent.style.transform=`translate(${view.x}px,${view.y}px) scale(${view.s})`;els.zoomLabel.textContent=Math.round(view.s*100)+'%';}
function fitGraph(){
  const w=els.graphViewport.clientWidth,h=els.graphViewport.clientHeight;
  if(!w||!h)return;
  const pad=33;
  view.s=Math.min(1.1,Math.max(.23,Math.min((w-pad*2)/currentGraphWidth,(h-pad*2)/currentGraphHeight)));
  view.x=(w-currentGraphWidth*view.s)/2;view.y=(h-currentGraphHeight*view.s)/2;
  applyView();
}
function zoomAt(amount,clientX,clientY){
  const area=els.graphViewport.getBoundingClientRect();const a=clientX-area.left,b=clientY-area.top;
  const prev=view.s,next=Math.min(1.6,Math.max(.2,view.s*amount));
  view.x=a-(a-view.x)*(next/prev);view.y=b-(b-view.y)*(next/prev);view.s=next;applyView();
}
function renderReview(){
 const j=activeJob(), panel=$('#reviewPane');
 panel.classList.toggle('hidden',j?.status!=='review');
 if(j?.status!=='review')return;
 $('#reviewBranch').textContent=j.review?.branch||'';
 $('#reviewFiles').textContent=(j.review?.files||[]).join('\n')||'변경된 파일 없음';
}
function renderChat(){
 const agent=nodeSelected.startsWith('role:')?nodeSelected.slice(5):nodeSelected.startsWith('task:')?activeJob()?.tasks?.find(t=>t.id===nodeSelected.slice(5))?.agentId:null;
 const messages=state.conversations?.[agent]||[];
 $('#chatTranscript').innerHTML=agent?(messages.length?messages.slice(-8).map(m=>`<div class="chat-msg ${m.who==='user'?'user':'agent'}"><small>${m.who==='user'?'나':escapeHtml(role(agent).name)}</small><div>${escapeHtml(m.text)}</div></div>`).join(''):'대화 기록이 없어.'): '에이전트 노드를 먼저 선택해.';
 $('#chatSend').disabled=!agent||state.busy;
}
function renderAll(reset=false){renderHeader();renderAgents();renderHistory();renderLogs();renderInspector();renderReview();renderChat();rebuildGraph(reset)}
function openProjectModal(){els.projectInput.value=state.projectPath||'';els.projectModal.classList.remove('hidden');els.projectInput.focus()}
function closeProjectModal(){els.projectModal.classList.add('hidden')}
async function loadStatus(){
  try{const s=await (await fetch('/api/status')).json();$('#engineDot').classList.toggle('online',!!s.ready);$('#engineStatus').textContent=s.ready?'Codex 계정 연결됨':'Codex 로그인 필요';$('#engineDetail').textContent=clean(s.detail||'',75);}
  catch{$('#engineStatus').textContent='연결 확인 실패';$('#engineDetail').textContent='서버가 실행 중인지 확인해.';}
}
async function submitJob(){
  if(state.busy)return toast('진행 중인 작업을 먼저 끝내거나 중단해.');
  if(!state.projectPath)return openProjectModal();
  const prompt=els.prompt.value.trim();if(!prompt)return toast('개발 지시를 입력해.');
  const mode=els.runMode.value;
  const routing=readRoutingForm();
  try{
    const allowUnsafe=$('#allowUnsafe').checked;
    if(allowUnsafe&&!confirm('Git 보호 없이 프로젝트 원본을 직접 수정할 거야. 백업을 확인했어?'))return;
    const response=await api('jobs',{prompt,mode,agentId:els.directAgent.value,allowUnsafe,routing});
    els.prompt.value='';nodeSelected='';toast(mode==='team'?'팀 작업을 시작했어.':'단일 Codex 작업을 시작했어.');
    const s=await(await fetch('/api/state')).json();state=s;state.selectedJobId=response.jobId;renderAll(true);
  }catch(e){toast('실행 실패: '+e.message)}
}
function readRoutingForm(){return {strategy:$('#routingStrategy').value,manualTier:$('#routingTier').value,models:{fast:$('#modelFast').value.trim(),balanced:$('#modelBalanced').value.trim(),powerful:$('#modelPowerful').value.trim()},autoEscalate:$('#autoEscalate').checked,maxEscalations:Number($('#maxEscalations').value)};}
function syncRoutingForm(){const r=state.routing;if(!r)return;$('#routingStrategy').value=r.strategy;$('#routingTier').value=r.manualTier;$('#modelFast').value=r.models.fast;$('#modelBalanced').value=r.models.balanced;$('#modelPowerful').value=r.models.powerful;$('#autoEscalate').checked=r.autoEscalate;$('#maxEscalations').value=String(r.maxEscalations);}
function bind(){
  $('#routingSettingsToggle').addEventListener('click',()=>$('#routingPanel').classList.toggle('hidden'));
  $('#saveRouting').addEventListener('click',async()=>{try{const result=await api('routing',readRoutingForm());state.routing=result.routing;toast('모델 설정 저장 완료');$('#routingPanel').classList.add('hidden')}catch(e){toast(e.message)}});

  $('#projectChange').addEventListener('click',openProjectModal);$('#projectCancel').addEventListener('click',closeProjectModal);
  els.projectModal.addEventListener('click',e=>{if(e.target===els.projectModal)closeProjectModal()});
  $('#projectSave').addEventListener('click',async()=>{try{await api('project',{path:els.projectInput.value.trim()});closeProjectModal();const s=await(await fetch('/api/state')).json();state=s;renderAll();toast('프로젝트 폴더가 연결됐어.')}catch(e){toast(e.message)}});
  els.projectInput.addEventListener('keydown',e=>{if(e.key==='Enter')$('#projectSave').click()});
  $('#engineRefresh').addEventListener('click',loadStatus);
  els.runMode.addEventListener('change',()=>{els.directAgentBox.classList.toggle('hidden',els.runMode.value!=='direct');$('#modeHint').textContent=els.runMode.value==='direct'?'선택한 에이전트 한 명이 직접 작업해. 사용량을 아낄 수 있어.':'총괄 에이전트가 업무를 분해하고 순서대로 실행해.'});
  els.runJob.addEventListener('click',submitJob);
  els.prompt.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();submitJob()}});
  els.cancelJob.addEventListener('click',async()=>{if(!confirm('진행 중인 Codex 작업을 중단할까? 보호 모드라면 원본 프로젝트는 그대로 유지돼.'))return;try{await api('cancel',{});toast('중단 요청을 보냈어.')}catch(e){toast(e.message)}});
  $('#previewChanges').addEventListener('click',async()=>{
    const job=activeJob();if(!job)return;
    try{const response=await fetch('/api/review-diff?jobId='+encodeURIComponent(job.id));const result=await response.json();if(!response.ok)throw Error(result.error);
      $('#reviewDiff').textContent=(result.diff||'(표시할 텍스트 변경 없음)')+(result.truncated?'\n[미리보기가 60KB에서 잘렸어]':'')+(result.omittedUntracked?.length?'\n[생략된 대형/바이너리 새 파일]\n'+result.omittedUntracked.join('\n'):'');
      $('#reviewDiff').classList.remove('hidden');
    }catch(e){toast(e.message)}
  });
  $('#approveChanges').addEventListener('click',async()=>{
    const j=activeJob();if(!j||!confirm('변경 파일을 검토했어? 원본 Git 브랜치에 반영할까?'))return;
    try{await api('review',{jobId:j.id,action:'approve'});toast('변경을 원본에 반영했어.')}catch(e){toast(e.message)}
  });
  $('#rejectChanges').addEventListener('click',async()=>{
    const j=activeJob();if(!j||!confirm('작업 브랜치의 모든 변경을 폐기할까?'))return;
    try{await api('review',{jobId:j.id,action:'reject'});toast('작업 변경을 폐기했어.')}catch(e){toast(e.message)}
  });
  $('#chatSend').addEventListener('click',async()=>{
    const agent=nodeSelected.startsWith('role:')?nodeSelected.slice(5):nodeSelected.startsWith('task:')?activeJob()?.tasks?.find(t=>t.id===nodeSelected.slice(5))?.agentId:null;
    const message=$('#chatMessage').value.trim();if(!agent||!message)return toast('담당자를 선택하고 메시지를 입력해.');
    if(state.busy)return toast('진행 중인 작업이 끝나야 해.');
    const askOnly=$('#chatAskOnly').checked;const allowUnsafe=!askOnly&&$('#allowUnsafe').checked;if(allowUnsafe&&!confirm('Git 보호 없는 직접 수정이야. 계속할까?'))return;
    try{await api('agent-chat',{agentId:agent,message,allowUnsafe,askOnly});$('#chatMessage').value='';toast('에이전트에게 작업을 전송했어.')}catch(e){toast(e.message)}
  });
  $('#clearLog').addEventListener('click',()=>{nodeSelected='';renderInspector();renderAgents();renderChat();highlightNodes()});
  $('#fitGraph').addEventListener('click',fitGraph);$('#resetView').addEventListener('click',fitGraph);
  $('#zoomIn').addEventListener('click',()=>{const b=els.graphViewport.getBoundingClientRect();zoomAt(1.25,b.left+b.width/2,b.top+b.height/2)});
  $('#zoomOut').addEventListener('click',()=>{const b=els.graphViewport.getBoundingClientRect();zoomAt(.8,b.left+b.width/2,b.top+b.height/2)});
  els.graphViewport.addEventListener('wheel',e=>{e.preventDefault();zoomAt(e.deltaY<0?1.1:.9,e.clientX,e.clientY)},{passive:false});
  els.graphViewport.addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;pointerStart={id:e.pointerId,x:e.clientX,y:e.clientY,bx:view.x,by:view.y};els.graphViewport.setPointerCapture(e.pointerId);els.graphViewport.classList.add('dragging')});
  els.graphViewport.addEventListener('pointermove',e=>{if(!pointerStart||pointerStart.id!==e.pointerId)return;view.x=pointerStart.bx+e.clientX-pointerStart.x;view.y=pointerStart.by+e.clientY-pointerStart.y;applyView()});
  for(const type of ['pointerup','pointercancel'])els.graphViewport.addEventListener(type,()=>{pointerStart=null;els.graphViewport.classList.remove('dragging')});
  window.addEventListener('resize',()=>fitGraph());
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeProjectModal()});
}
async function init(){
  try{state=await(await fetch('/api/state')).json()}catch(e){toast('로컬 서버에 연결할 수 없어. start.bat을 실행해.')}
  els.directAgent.innerHTML=(state.roles||[]).map(r=>`<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('');
  els.directAgent.value='unity';syncRoutingForm();bind();renderAll(true);loadStatus();
  if(!state.projectPath)setTimeout(openProjectModal,400);
  const stream=new EventSource('/api/events');
  stream.addEventListener('state',e=>{try{const next=JSON.parse(e.data);const wasBusy=state.busy;state=next;renderAll();if(wasBusy&&!state.busy)loadStatus()}catch(err){console.error(err)}});
  stream.addEventListener('open',()=>els.connectionLabel.classList.remove('offline'));
  stream.addEventListener('error',()=>els.connectionLabel.classList.add('offline'));
}
init();
