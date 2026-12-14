import {connectedPads,padInput,readPadProfiles} from './gamepads.mjs';
import { EMPTY } from '../game/state.mjs';
export const DEFAULT_MAPS = [
  { up:'KeyW',down:'KeyS',left:'KeyA',right:'KeyD',fire:'Space',pass:'KeyF',chip:'KeyR',switch:'Tab',curveLeft:'KeyQ',curveRight:'KeyE',assist:'ShiftLeft' },
  { up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',fire:'Enter',pass:'ShiftRight',chip:'ControlRight',switch:'Backslash',curveLeft:'BracketLeft',curveRight:'BracketRight',assist:'Slash' }
];
export const keyLabel = code => ({Space:'Space',Tab:'Tab',Enter:'Enter',ShiftLeft:'L Shift',Slash:'/',ShiftRight:'R Shift',ControlRight:'R Ctrl',Backslash:'\\',BracketLeft:'[',BracketRight:']',ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'}[code]||code.replace('Key','').replace('Digit',''));
// Upgrade existing remaps without taking a key away from either player.
export function readMaps(saved) {
  const defaults=structuredClone(DEFAULT_MAPS);
  if(!Array.isArray(saved)||saved.length!==2)return defaults;
  const used=new Set(['Escape','KeyP','Unidentified']);
  const maps=[{},{}];
  for(const [t,layout] of defaults.entries())for(const action of Object.keys(layout)){
    const code=saved[t]?.[action];
    if(action==='assist'&&code===undefined)continue;
    if(typeof code!=='string'||!/^[A-Za-z0-9]+$/.test(code)||used.has(code))return defaults;
    maps[t][action]=code;used.add(code);
  }
  for(const [t,map] of maps.entries())if(!map.assist){
    const keys=[defaults[t].assist,...Array.from('ZXCVBNMASDFGHJKLQWERTYUIO',k=>'Key'+k)];
    map.assist=keys.find(k=>!used.has(k));used.add(map.assist);
  }
  return maps;
}
export class Controls {
  constructor(onPause, maps = DEFAULT_MAPS) {
    this.assisted=false;this.releaseAim=[];this.keys=new Set();this.taps=new Set();this.maps=structuredClone(maps);this.active=false;this.gameplayEnabled=true;this.onPause=onPause;this.capture=null;this.padProfiles=readPadProfiles(null);this.blockPadActions=false;this.menuPrevious={};
    window.addEventListener('keydown',e=>{
      if(this.capture){e.preventDefault();const cb=this.capture;this.capture=null;cb(e.code);return;}
      if(!this.active)return;
      if(e.code==='Escape'||e.code==='KeyP'){e.preventDefault();if(!e.repeat)onPause();return;}
      if(!this.gameplayEnabled)return;
      if(this.maps.some(m=>Object.values(m).includes(e.code))){e.preventDefault();this.keys.add(e.code);if(!e.repeat&&this.maps.some(m=>['fire','pass','chip','switch'].some(a=>m[a]===e.code)))this.taps.add(e.code);}
    });
    window.addEventListener('keyup',e=>{
      if(!this.keys.delete(e.code)||!this.assisted)return;
      // Preserve the direction and modifier at kick release even if those
      // keys also come up before the next simulation sample.
      const team=this.maps.findIndex(m=>m.fire===e.code);
      if(team!==-1)this.releaseAim[team]=new Set(this.keys);
    });
    window.addEventListener('blur',()=>{this.clear();if(this.active)onPause(true);});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){this.clear();if(this.active)onPause(true);}});
    window.addEventListener('gamepaddisconnected',()=>{this.clear();if(this.active)onPause(true);});
    this.padPause=false;this.cancelPending=false;
  }
  clear(){this.keys.clear();this.taps.clear();this.releaseAim=[];}
  setGameplayEnabled(enabled){if(!enabled)this.cancelPending=true;this.gameplayEnabled=enabled;this.clear();}
  sample(){
    const wasPlaying=this.active&&this.gameplayEnabled;
    const pads=connectedPads(),padInputs=this.padProfiles.map((profile,t)=>padInput(pads[t],profile,this.assisted));
    const pause=padInputs.some(p=>p.pause);if(pause&&!this.padPause&&this.active)this.onPause();this.padPause=pause;
    if(!wasPlaying||!this.active||!this.gameplayEnabled)return [{...EMPTY},{...EMPTY}];
    if(this.blockPadActions&&!padInputs.some(p=>p.fire||p.pass||p.chip||p.switch||p.curve))this.blockPadActions=false;
    const result=this.maps.map((m,t)=>{
      const down=a=>this.keys.has(m[a])||this.taps.has(m[a]),pad=padInputs[t],p=this.blockPadActions?{}:pad;
      const release=this.releaseAim[t];
      if(release&&!this.taps.has(m.fire))this.releaseAim[t]=null;
      const aim=a=>release?release.has(m[a]):down(a);
      const x=+aim('right')-aim('left'),y=+aim('down')-aim('up');
      const keyboard=this.assisted&&(aim('right')||aim('left')||aim('up')||aim('down'));
      return { ...EMPTY,cancel:this.cancelPending,x:keyboard?x:x||pad.x,y:keyboard?y:y||pad.y,
        assist:this.assisted&&(aim('assist')||!!p.assist),
        fire:down('fire')||!!p.fire,pass:down('pass')||!!p.pass,chip:down('chip')||!!p.chip,switch:down('switch')||!!p.switch,curve:(+aim('curveRight')-aim('curveLeft'))||(p.curve||0) };
    });
    this.taps.clear();this.cancelPending=false;return result;
  }
  menuAction(enabled){
    const p=padInput(connectedPads()[0],this.padProfiles[0]),old=this.menuPrevious;this.menuPrevious=p;
    if(this.blockPadActions){if(p.fire||p.chip||p.pass||p.switch||p.curve)return null;this.blockPadActions=false;}
    if(!enabled)return null;
    if(p.fire&&!old.fire){this.blockPadActions=true;return 'confirm';}
    if(p.chip&&!old.chip){this.blockPadActions=true;return 'back';}
    if(p.y!==old.y&&p.y)return p.y<0?'up':'down';
    if(p.x!==old.x&&p.x)return p.x<0?'left':'right';
    return null;
  }
  remap(player,action,code){
    if(['Escape','KeyP','Unidentified'].includes(code))throw new Error('That key is reserved.');
    if(this.maps.some((m,t)=>Object.entries(m).some(([a,c])=>c===code&&(t!==player||a!==action))))throw new Error('That key is already assigned.');
    this.maps[player][action]=code;
  }
}
