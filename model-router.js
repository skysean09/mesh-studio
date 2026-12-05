// Model names deliberately stay configurable: available Codex models vary by account/version.
export const DEFAULT_ROUTING = Object.freeze({ strategy:'balanced', autoEscalate:true, maxEscalations:1,
  manualTier:'auto', models:{fast:'',balanced:'',powerful:''} });
const TIERS=['fast','balanced','powerful'];
const STRATEGIES=['economy','balanced','quality'];
export function validateRouting(input={}){
  if(input==null||typeof input!=='object'||Array.isArray(input))throw Error('모델 설정 형식이 잘못됐어.');
  const strategy=input.strategy??DEFAULT_ROUTING.strategy;
  if(!STRATEGIES.includes(strategy))throw Error('지원하지 않는 모델 선택 전략');
  const manualTier=input.manualTier??DEFAULT_ROUTING.manualTier;
  if(!['auto',...TIERS].includes(manualTier))throw Error('잘못된 수동 모델 등급');
  const maxEscalations=input.maxEscalations??1;
  if(!Number.isInteger(maxEscalations)||maxEscalations<0||maxEscalations>2)throw Error('상향 횟수는 0~2만 가능해.');
  const models={};
  for(const tier of TIERS){
    const value=String(input.models?.[tier]??'').trim();
    if(value&&!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value))throw Error(tier+' 모델 이름에 허용되지 않는 문자가 있어.');
    models[tier]=value;
  }
  return {strategy,manualTier,autoEscalate:input.autoEscalate!==false,maxEscalations,models};
}
export function chooseTier(task,routing=DEFAULT_ROUTING){
  const cfg=validateRouting(routing);
  if(cfg.manualTier!=='auto')return {tier:cfg.manualTier,reason:'사용자 수동 지정'};
  const words=[task.title,task.description,task.agentId].filter(Boolean).join(' ').toLowerCase();
  let score=0;const reasons=[];
  if(/아키텍처|architect|설계|architecture|migration|마이그레이션|대규모|복잡|핵심|critical|복구|긴급|security|보안|인증|권한|결제|database|데이터베이스|db|배포/.test(words)){score+=3;reasons.push('고위험 또는 고난도 작업')}
  if(/버그|debug|디버그|원인|리팩터|refactor|성능|최적화|병렬|race|경합/.test(words)){score+=2;reasons.push('추론·검증 필요')}
  if(/여러|전반|전체|다수|모듈|파일들|cross-file|통합/.test(words)){score+=1;reasons.push('작업 범위 넓음')}
  if(['arch','review'].includes(task.agentId)){score+=2;reasons.push('설계·검토 담당')}
  if(/문구|오타|텍스트만|단순|readme|주석|포맷|색상|padding|간격/.test(words)&&score<3){score-=2;reasons.push('단순 수정')}
  if(cfg.strategy==='economy')score-=2;
  if(cfg.strategy==='quality')score+=2;
  const tier=score>=4?'powerful':score>=1?'balanced':'fast';
  return {tier,reason:(reasons.length?reasons.join(' · '):'일반 작업')+' · '+({economy:'절약',balanced:'균형',quality:'품질'}[cfg.strategy])+' 전략'};
}
export function nextTier(tier){return TIERS[Math.min(2,TIERS.indexOf(tier)+1)]}
export function modelArgs(tier,routing){const model=routing.models[tier];return model?['--model',model]:[]}
