'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.join(__dirname,'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
const script = fs.readFileSync(path.join(root,manifest.background.service_worker),'utf8');
assert.deepEqual(manifest.permissions,['activeTab','scripting','nativeMessaging','storage']);
assert.deepEqual(manifest.commands._execute_action.suggested_key,{default:'Alt+Shift+P',mac:'Option+Shift+P'});
assert.equal(manifest.host_permissions,undefined);
assert.deepEqual(manifest.options_ui,{page:'guide.html',open_in_tab:true});
for (const [size,filename] of Object.entries(manifest.icons)) {
  const b = fs.readFileSync(path.join(root,filename));
  assert.equal(b.readUInt32BE(16),+size);
  assert.equal(b.readUInt32BE(20),+size);
}
const rect = (w,h) => ({left:0,top:0,right:w,bottom:h,width:w,height:h});
let top, actual, handler, badge, restricted;
function doc() {
  const d = {
    videos:[], children:[], pictureInPictureEnabled:true, pictureInPictureElement:null,
    defaultView:{innerWidth:1000,innerHeight:900,getComputedStyle:v=>v.style},
    querySelectorAll:()=>d.videos,
    createTreeWalker:r=>{let i=0;return {nextNode:()=>r.children[i++]};},
    async exitPictureInPicture(){ actual='closed'; this.pictureInPictureElement=null; }
  };
  return d;
}
function video(d,name,w,h,playing,extra={}) {
  const v={ownerDocument:d, paused:!playing,videoWidth:w,
   getBoundingClientRect:()=>rect(w,h),style:{visibility:'visible',display:'block',opacity:1},
   async requestPictureInPicture(){actual=name;d.pictureInPictureElement=v;},...extra};
  d.videos.push(v);
  return v;
}
const chrome={
  action:{onClicked:{addListener:fn=>handler=fn},setBadgeText:async x=>badge=x.text,setTitle:async ()=>{},setBadgeBackgroundColor:async ()=>{}},
  scripting:{async executeScript({target,func,files}){
    assert.deepEqual(Object.keys(target),['tabId']);
    if(restricted) throw Error();
    if(files){assert.equal(files.join(','),'captions.js,enhanced.js');return [];}
    return [{result:await vm.runInNewContext('('+func.toString()+')()', {document:top,NodeFilter:{SHOW_ELEMENT:1}})}];
  }}
};
vm.runInNewContext(script,{chrome});
(async()=>{
  top=doc(); await handler({id:1}); assert.equal(badge,'?');
  video(top,'paused',960,540,false);
  video(top,'sidebar',280,160,true);
  video(top,'main',780,440,true);
  video(top,'blocked',1000,900,true,{disablePictureInPicture:true});
  video(top,'hidden',1000,900,true,{style:{visibility:'hidden'}});
  await handler({id:1}); assert.equal(actual,'main'); assert.equal(badge,'');
  top.createTreeWalker=()=>{throw Error('closing should skip traversal')};
  await handler({id:1}); assert.equal(actual,'closed');
  top=doc(); video(top,'blocked',1000,900,true,{disablePictureInPicture:true});
  await handler({id:1}); assert.equal(badge,'!');
  const frame=doc();
  top.children.push({localName:'iframe',ownerDocument:top,getBoundingClientRect:()=>rect(840,600),contentDocument:frame});
  video(frame,'embedded',820,530,true);
  await handler({id:1}); assert.equal(actual,'embedded');
  await handler({id:1}); assert.equal(actual,'closed');
  restricted=true; await handler({id:1}); assert.equal(badge,'!');
  console.log('View manifest, four PNG sizes, action, open/close, ranking, access limits, same-origin frame and error paths: passed');

  // An explicit native close restores only the port's originating tab.
  // Startup/transport errors close without changing the selected tab.
  function event(){ const handlers=new Set(); return {addListener:fn=>handlers.add(fn),removeListener:fn=>handlers.delete(fn),emit:(...args)=>handlers.forEach(fn=>fn(...args))}; }
  function port(){ return {onMessage:event(),onDisconnect:event(),postMessage(){},disconnect(){}}; }
  const host=port(), connected=event(), activations=[], appearance=[], changed=event();
  host.postMessage=data=>{if(data.kind==='appearance')appearance.push(data.theme);};
  const nativeChrome={
    runtime:{id:'view-test',onConnect:connected,connectNative:()=>host},
    tabs:{update:async(id,options)=>activations.push([id,options.active])},
    storage:{local:{get:async()=>({}),setAccessLevel:async x=>assert.equal(x.accessLevel,'TRUSTED_CONTEXTS')},onChanged:changed},
    action:{...chrome.action,onClicked:event()}
  };
  vm.runInNewContext(script+'\ndesktopLaunch.set(42,{used:false});',{chrome:nativeChrome});
  const page=Object.assign(port(),{name:'view-desktop-v1',sender:{tab:{id:42},frameId:0,id:'view-test'}});
  connected.emit(page);
  await Promise.resolve();
  assert.deepEqual(appearance,['dark']);
  changed.emit({'view.appearance.v1':{newValue:'light'}},'local');
  changed.emit({'view.appearance.v1':{newValue:'bad-theme'}},'local');
  page.onMessage.emit({kind:'appearance',theme:'light'});
  assert.deepEqual(appearance,['dark','light','dark']);
  host.onMessage.emit({kind:'closed'});
  page.onMessage.emit({kind:'closed',returnToTab:true,tabId:99});
  assert.deepEqual(activations,[]);
  host.onMessage.emit({kind:'closed',returnToTab:true,tabId:99});
  assert.deepEqual(activations,[[42,true]]);
  page.onDisconnect.emit();
  changed.emit({'view.appearance.v1':{newValue:'light'}},'local');
  assert.deepEqual(appearance,['dark','light','dark']);
  console.log('Theme default/change/validation/cleanup, and only explicit native return selects the originating tab: passed');

})().catch(e=>{console.error(e);process.exitCode=1;});
