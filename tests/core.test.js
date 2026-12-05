import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MESH_TEST='1';
const {parsePlan,plannerPrompt,roles,envForCodex,server}=await import('../server.js');

test('기본 개발 역할이 정의된다',()=>{
  assert.equal(roles.length,7);
  assert.ok(roles.some(r=>r.id==='unity'));
  assert.ok(plannerPrompt('인벤토리 구현').includes('인벤토리 구현'));
});
test('계획 JSON을 의존성 있는 업무 노드로 바꾼다',()=>{
  const plan=parsePlan(JSON.stringify({summary:'Unity 개발',tasks:[
    {id:'design',agent:'arch',title:'설계',instructions:'데이터 설계',dependsOn:[]},
    {id:'make',agent:'unity',title:'개발',instructions:'C# 작성',dependsOn:['design']},
    {id:'test',agent:'qa',title:'검증',instructions:'테스트 실행',dependsOn:['make']}
  ]}),'인벤토리 구현');
  assert.equal(plan.tasks.length,3);
  assert.deepEqual(plan.tasks[1].deps,['t1']);
  assert.deepEqual(plan.tasks[2].deps,['t2']);
});
test('알 수 없는 역할과 앞으로의 의존성을 안전하게 처리한다',()=>{
  const plan=parsePlan('```json\n'+JSON.stringify({summary:'테스트',tasks:[
    {id:'a',agent:'nonexistent',title:'작업 1',instructions:'설명',dependsOn:['b']},
    {id:'b',agent:'unity',title:'작업 2',instructions:'설명2',dependsOn:['a']}
  ]})+'\n```','test');
  assert.equal(plan.tasks[0].agentId,'arch');
  assert.deepEqual(plan.tasks[0].deps,[]);
  assert.deepEqual(plan.tasks[1].deps,['t1']);
});
test('API 키 환경변수를 Codex 자식 프로세스로 넘기지 않는다',()=>{
  process.env.OPENAI_API_KEY='DO_NOT_USE';process.env.CODEX_API_KEY='DO_NOT_USE';
  assert.equal(envForCodex().OPENAI_API_KEY,undefined);
  assert.equal(envForCodex().CODEX_API_KEY,undefined);
  delete process.env.OPENAI_API_KEY;delete process.env.CODEX_API_KEY;
});
test('로컬 서버 상태 조회와 Origin 제한',async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  try{
    const r=await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(r.status,200);
    const body=await r.json();assert.equal(body.roles.length,7);
    const bad=await fetch(`http://127.0.0.1:${port}/api/project`,{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://outside.example'},body:'{}'});
    assert.equal(bad.status,403);
    const home=await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(home.status,200);
    assert.match(await home.text(),/Development/);
  }finally{await new Promise(resolve=>server.close(resolve))}
});
