import assert from 'node:assert/strict';
import test from 'node:test';
import { addGate, exitLevels } from '../strategy/rules/ladder/conditions.mjs';
import { ladderRuleSet as rule } from '../strategy/rules/ladder/ladder-rule-set.mjs';
import { ladderFlow } from '../strategy/rules/ladder/workflow.mjs';
import { flowDiagram } from '../public/views/decision-flow.mjs';

function fixture() {
  return {
    config:{rules:{...rule.defaults.rules,betaAddDeadline:16},risk:{...rule.defaults.risk,betaExtension:'sessionHigh',betaExit:'trail',betaTailCapATR:0}},
    portfolio:{shares:100,priceSum:1400,cost:1400,lastBuyDay:4,cycle:{firstDay:0,net:0}},
    state:{cycle:{stage:2,tailSince:null,peakClose:14,peakAtArm:0,atrAtArm:0}},
    clock:{dayIndex:16,barCount:8,barIndex:4},market:{atr:.4,lastKnown:14.91,day:{b:[{h:14.93}]},feature:{}},fee:()=>0
  };
}

test('首仓当日为零，间隔16日含边界；取消期限后仍需档位和间隔',()=>{
  const c=fixture();
  assert.equal(addGate(c),null);
  c.clock.dayIndex++;
  assert.equal(addGate(c),'已过补仓期限');
  c.config.rules.betaAddUnlimited=true;
  assert.equal(addGate(c),null);
  c.portfolio.lastBuyDay=16;
  assert.equal(addGate(c),'未满足补仓间隔');
  c.state.cycle.stage=3;
  assert.equal(addGate(c),'已用完补仓档位');
});

test('达标但未收在日内高点时进入待卖出，下一窗整仓市价退出',()=>{
  const c=fixture();
  rule.onTrigger({price:14.91,dayIndex:16,atr:.4},c);
  assert.equal(c.state.cycle.exitReason,'target_exit');
  assert.equal(rule.describeState(c,[]).node,'exitPending');
  assert.deepEqual(rule.planExit(c).sell.intent,{type:'market',qty:100,reason:'target_exit'});
});

test('高点达标后保护首次目标，波动放大不下移，除权息调整',()=>{
  const c=fixture(), target=exitLevels(c).target;
  rule.onTrigger({price:14.93,dayIndex:16,atr:.4},c);
  assert.equal(c.state.cycle.protectedPrice,target);
  rule.onBarClose({price:16},c);
  const old=exitLevels(c).trail;
  assert.ok(old>target);
  c.market.atr=2;
  assert.equal(exitLevels(c).trail,old);
  rule.onCorporateAction({dividend:.1,splitRatio:2},c);
  assert.equal(c.state.cycle.protectedPrice,(old-.1)/2);
});

test('流程投影只使用当时的事件，变化的未来高点不影响当前流程',()=>{
 const c=fixture();
 const after={node:'holding',reason:'x',plan:'<test>',shares:100,next:[]};
 const row={start:'2026-01-05 09:30',time:'2026-01-05 10:00:00',after,levels:{},notes:[],firstEvent:0,endEvent:1,shares:0,high:14};
 const next={...row,time:'2026-01-05 10:30:00',shares:100,firstEvent:1,endEvent:1};
 const facts={decisionTrace:{stateGraph:rule.stateGraph,windows:[row,next]},events:[{type:'filled',price:14}]};
 const project=()=>ladderFlow({facts,config:c.config,sessions:[{date:'2026-01-05'}]}).rows;
 const first=project()[row.time];
 next.high=90;
 assert.deepEqual(project()[row.time],first);
 assert.equal(project()[next.time].branches[0].steps[1].value,'0 / 16 日');
 assert.match(flowDiagram(first).graph,/入场路径/);
 assert.doesNotMatch(flowDiagram(first).graph,/<test>/);
});
