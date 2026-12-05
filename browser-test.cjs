'use strict';
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.join(__dirname,'extension');
const script=fs.readFileSync(path.join(root,'float.js'),'utf8');
const chrome=process.env.ProgramFiles+'\\Google\\Chrome\\Application\\chrome.exe';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'View-browser-test-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-pipe','--enable-unsafe-extension-debugging','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true});
const pending=new Map();let id=0, buf=Buffer.alloc(0);
proc.stdio[4].on('data',d=>{
  buf=Buffer.concat([buf,d]);
  let at;
  while((at=buf.indexOf(0))>=0){
    const j=JSON.parse(buf.subarray(0,at));buf=buf.subarray(at+1);
    const cb=pending.get(j.id);
    if(cb){pending.delete(j.id);j.error?cb.reject(Error(j.error.message)):cb.resolve(j.result);}
  }
});
function send(method,params={},sessionId){
  return new Promise((resolve,reject)=>{
    const seq=++id;
    const watch=setTimeout(()=>{pending.delete(seq);reject(Error('Timeout: '+method));},6000);
    pending.set(seq,{resolve:v=>{clearTimeout(watch);resolve(v);},reject:e=>{clearTimeout(watch);reject(e);}});
    proc.stdio[3].write(JSON.stringify({id:seq,method,params,sessionId})+'\0');
  });
}
proc.stdio[3].on('error',()=>{});
(async()=>{
  console.log((await send('Browser.getVersion')).product);
  const loaded=await send('Extensions.loadUnpacked',{path:root});
  const all=await send('Extensions.getExtensions');
  assert.ok(all.extensions.some(e=>e.id===loaded.id&&e.name==='View'&&e.enabled));
  console.log('Exact MV3 extension loaded in isolated Chrome');
  const {targetId} = await send('Target.createTarget',{url:'about:blank'});
  const {sessionId} = await send('Target.attachToTarget',{targetId,flatten:true});
  async function ev(expression,userGesture=false){
    const response=await send('Runtime.evaluate',{expression,userGesture,awaitPromise:true,returnByValue:true},sessionId);
    if(response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }
  await ev(script.split('const errors =')[0]+'; (async()=>{const c=document.createElement("canvas");c.width=640;c.height=360;const ctx=c.getContext("2d");setInterval(()=>{ctx.fillStyle="steelblue";ctx.fillRect(0,0,640,360)},40);const v=document.createElement("video");v.width=640;v.height=360;v.muted=true;v.srcObject=c.captureStream(25);document.body.append(v);await v.play();return true;})()');
  assert.equal(await ev('toggleVideo()',true),'opened');
  assert.equal(await ev('Boolean(document.pictureInPictureElement)'),true);
  assert.equal(await ev('toggleVideo()',true),'closed');
  assert.equal(await ev('Boolean(document.pictureInPictureElement)'),false);
  console.log('Native picture-in-picture opened and closed in Chrome successfully');
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
  try{await Promise.race([send('Browser.close'),new Promise(r=>setTimeout(r,500))]);}catch{}
  proc.kill();
  proc.stdio[3].destroy();proc.stdio[4].destroy();
});
