import test from 'node:test';
import assert from 'node:assert/strict';
import {createState, EMPTY, resetPositions} from '../game/state.mjs';
import {step} from '../game/match.mjs';
import {passReceiver, shotAim} from '../game/assisted.mjs';
import {createPractice} from '../modes/practice.mjs';
import {distance, Q} from '../simulation/math.mjs';
import {Recorder, stateHash, validateReplay, verifyReplay} from '../replay/replay.mjs';

const play = (s, i={}, ticks=1) => {
  for(let n=0;n<ticks;n++)step(s,[i,EMPTY]);
};
const pitch = (options={}) => createPractice(0,{assisted:true,...options}).state;

test('sideways and backward kickoffs keep possession, including after changing ends',()=>{
  for(const indoor of [false,true])for(const team of [0,1])for(const i of [{x:1},{x:-1},{y:1}]){
    const s=createState({indoor,assisted:true,humans:[true,true]});
    s.half=team+1;resetPositions(s,team);
    play(s,{},90);
    const id=s.selected[team];
    for(let n=0;n<20;n++)step(s,team?[EMPTY,i]:[i,EMPTY]);
    assert.equal(s.ball.owner,id);
    assert.ok(distance(s.players[id],s.ball)<16*Q);
  }
});

test('a held kickoff charges from the whistle, and releases once',()=>{
  const s=createState({assisted:true});
  play(s,{fire:true},105);
  assert.equal(s.players[s.selected[0]].charge,15);
  play(s,{},5);
  assert.equal(s.stats.shots[0],1);
});

test('short braking distance, residual velocity settles, rain still matters',()=>{
  const brake=(assisted,weather)=>{
    const s=pitch({assisted,weather}),p=s.players[s.selected[0]];
    play(s,{x:1},30);
    const x=p.x;
    play(s,{},60);
    if(assisted)assert.equal(p.vx,0);
    return (p.x-x)/Q;
  };
  const dry=brake(true,'clear'),wet=brake(true,'rain');
  assert.ok(dry<1.5 && wet>dry && wet<4);
  assert.ok(dry<brake(false,'clear')/3 && wet<brake(false,'rain')/3);
});

test('reverse on the next dry tick, keep possession through cuts and cap diagonal pace',()=>{
  const s=pitch(),p=s.players[s.selected[0]];
  play(s,{x:1},20);
  const speed=p.vx;
  play(s,{x:-1});assert.ok(p.vx<0);
  for(const i of [{x:1},{y:-1},{y:1},{x:-1},{x:1,y:1}]){
    play(s,i,12);assert.equal(s.ball.owner,p.id);
  }
  assert.ok(Math.abs(Math.hypot(p.vx,p.vy)-speed)<9);
  play(s,{x:1,assist:true},16);
  assert.ok(Math.abs(2*p.vx-speed)<8);
  play(s,{x:.25},16);
  assert.ok(Math.abs(4*p.vx-speed)<12);
});

test('chase closes on a loose ball, steering overrides it, no automatic kick',()=>{
  const s=pitch(),p=s.players[s.selected[0]];
  Object.assign(s.ball,{owner:-1,x:p.x+100*Q,y:p.y-28*Q,kind:'loose'});
  play(s,{assist:true,x:-1},3);assert.ok(p.vx<0);
  play(s,{assist:true},55);
  assert.equal(s.ball.owner,p.id);
  assert.equal(p.vx,0);
  assert.equal(s.stats.tackles[0]+s.stats.shots[0]+s.stats.passes[0],0);
});

test('a manual selection survives a second of auto selection and manual-only stays put',()=>{
  for(const auto of [true,false]){
    const s=pitch();s.config.auto=auto;
    const carrier=s.ball.owner;
    play(s,{switch:true});
    const next=s.selected[0];assert.notEqual(next,carrier);
    play(s,{},59);assert.equal(s.selected[0],next);
    play(s);assert.equal(s.selected[0],auto?carrier:next);
  }
});

test('the indicated pass reaches the chosen side without movement adding spin',()=>{
  for(const x of [-1,1]){
    const s=pitch(),p=s.players[s.selected[0]];
    for(const side of [-1,1])Object.assign(s.players[side+2],{x:p.x+side*140*Q,y:p.y});
    const target=passReceiver(s,p,x,0);
    assert.equal(target.id,x+2);
    play(s,{pass:true,x});assert.equal(s.ball.receiver,target.id);assert.equal(s.ball.spin,0);
    play(s,{assist:true});assert.equal(s.selected[0],target.id);
    play(s,{assist:true},35);assert.equal(s.ball.owner,target.id);
    assert.equal(s.stats.completedPasses[0],1);
  }
});

test('assisted charge chooses either corner or centre and follows the change of ends',()=>{
  for(const half of [1,2])for(const x of [-1,.125,1]){
    const s=createPractice(2,{assisted:true}).state,p=s.players[s.selected[0]];
    s.half=half;
    if(half===2){p.y=s.h-p.y;s.ball.y=p.y+12*Q;}
    const input={assist:true,x};
    const aim=shotAim(s,p,input);
    assert.equal(aim.x,s.w/2+(x===.125?0:x*46*Q));
    assert.equal(aim.y,half===1?0:s.h);
    play(s,{fire:true,assist:true},30);play(s,input);
    assert.equal(s.ball.spin,0);assert.equal(s.stats.shots[0],1);
    if(half===1){play(s,{},35);assert.equal(s.score[0],1);}
    else assert.ok(s.ball.vy>0);
  }
});

test('v6 quantised stick inputs, assist, manual choice and cancellation replay exactly',()=>{
  const s=createState({assisted:true,humans:[true,true]}),r=new Recorder(s);
  for(let t=0;t<920;t++){
    const inputs=[{x:.33,y:-.8,fire:t%80<24,assist:t%60<30,cancel:t===100},
      {x:-.23,y:.6,switch:t===103,assist:t%2===0}];
    step(s,inputs);r.record(s,inputs);
  }
  const data=JSON.parse(JSON.stringify(r.export(s)));
  assert.equal(data.version,6);assert.equal(data.checkpoints.length,3);
  assert.equal(data.frames[0][0][0],21/64);assert.ok(data.frames[0][0][2]&32);
  assert.equal(stateHash(verifyReplay(data)),stateHash(s));
  assert.throws(()=>validateReplay({...data,version:5}));
  for(const frame of [[.1,0,0,0],[0,0,64,0],[0,0,0,.5],['0',0,0,0]]){
    const bad=structuredClone(data);bad.frames[0][0]=frame;
    assert.throws(()=>validateReplay(bad),/Invalid input/);
  }
  data.frames[100][0][2]^=32;
  assert.throws(()=>verifyReplay(data),/diverged|hash/);
});

test('CPU matches and GOALPOSTS retain their v5 state and replay contract',()=>{
  for(const options of [{humans:[false,false]},{mode:'goalposts'}]){
    const s=createState(options);
    assert.deepEqual(createState({...options,assisted:true}),s);
    const r=new Recorder(s);step(s);r.record(s,[EMPTY,EMPTY]);
    const old=r.export(s);assert.equal(old.version,5);
    for(const frame of [[.5,0,0,0],[0,0,32,0]]){
      old.frames[0][0]=frame;assert.throws(()=>validateReplay(old));
    }
  }
});
