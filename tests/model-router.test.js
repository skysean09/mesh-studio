import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseTier, validateRouting, nextTier, modelArgs} from '../model-router.js';

test('단순 업무는 Fast, 보안·설계 업무는 Powerful로 분류',()=>{
 assert.equal(chooseTier({title:'문구 오타 수정',agentId:'frontend'}).tier,'fast');
 assert.equal(chooseTier({title:'인증과 데이터베이스 아키텍처 설계',agentId:'arch'}).tier,'powerful');
});
test('전략에 따라 동일 작업 모델 등급이 달라짐',()=>{
 const task={title:'버그 원인 분석',agentId:'backend'};
 assert.equal(chooseTier(task,{strategy:'economy'}).tier,'fast');
 assert.equal(chooseTier(task,{strategy:'balanced'}).tier,'balanced');
 assert.equal(chooseTier(task,{strategy:'quality'}).tier,'powerful');
});
test('사용자 수동 지정이 자동 정책보다 우선',()=>{
 assert.deepEqual(chooseTier({title:'인증 데이터베이스 설계'}, {manualTier:'fast'}),{tier:'fast',reason:'사용자 수동 지정'});
});
test('모델 이름 안전성 검증 및 등급별 CLI 인수',()=>{
 const cfg=validateRouting({models:{fast:'codex-mini',balanced:'codex-main',powerful:'codex-max'}});
 assert.deepEqual(modelArgs('fast',cfg),['--model','codex-mini']);
 assert.deepEqual(modelArgs('balanced',cfg),['--model','codex-main']);
 assert.deepEqual(modelArgs('powerful',cfg),['--model','codex-max']);
 assert.deepEqual(modelArgs('fast',validateRouting()),[]);
 assert.throws(()=>validateRouting({models:{fast:'x && rm -rf /'}}),/허용되지 않는/);
 assert.throws(()=>validateRouting({strategy:'random'}),/지원하지 않는/);
});
test('상향은 Powerful 이후 더 높아지지 않음',()=>{
 assert.equal(nextTier('fast'),'balanced');
 assert.equal(nextTier('balanced'),'powerful');
 assert.equal(nextTier('powerful'),'powerful');
});
