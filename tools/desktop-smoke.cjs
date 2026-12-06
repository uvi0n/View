
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),http=require('node:http');
const {spawn,execFileSync}=require('node:child_process');
const args=process.argv.slice(2);
assert.equal(args.length,3,'Usage: desktop-smoke.cjs EXTENSION NATIVE_EXE FIXTURE_WEBM');
const [extension,exe,videoPath]=args.map(s=>path.resolve(s));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ViewDesktopSmoke-'));
const profile=path.join(root,'profile');
const ext=path.join(root,'extension'), name='io.uvi0n.view.qa'+process.pid;
fs.cpSync(extension,ext,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json')));
manifest.content_scripts=[{matches:['http://127.0.0.1/*'],js:['captions.js','desktop.js','qa.js'],run_at:'document_idle'}];
fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(manifest));
const worker=path.join(ext,manifest.background.service_worker);

const qaRelay="if(q?.kind==='qa-gate'){desktopLaunch.set(s.tab.id,{used:false});globalThis.nativeProbe=[];ack(true);}else if(q?.kind==='qa-metrics'){ack(globalThis.nativeProbe||[]);}";
let wiring=fs.readFileSync(worker,'utf8').replace("connectNative('io.uvi0n.view')","connectNative('"+name+"')");
assert.ok(wiring.includes('!allowed.has(packet.kind)'), 'Unknown relay implementation');
wiring=wiring.replace("if(!packet||typeof packet!=='object'||!allowed.has(packet.kind))return;",
 "if(!packet||typeof packet!=='object'||!allowed.has(packet.kind))return;if(globalThis.nativeProbe&&['previewReady','displaying'].includes(packet.kind))globalThis.nativeProbe.push({kind:packet.kind,time:Date.now(),width:packet.width,height:packet.height});");
fs.writeFileSync(worker,wiring+"\nchrome.runtime.onMessage.addListener((q,s,ack)=>{if(s.tab&&s.url.startsWith('http://127.0.0.1:')){"+qaRelay+"}});");

fs.writeFileSync(path.join(ext,'qa.js'), [
"const root=document.documentElement;const v=document.querySelector('video');",
"document.querySelector('#start').onclick=async()=>{try{await v.play();",
"if(!await chrome.runtime.sendMessage({kind:'qa-gate'}))throw Error('gate');",
"const ready=await globalThis.ViewOpenDesktop(v);root.dataset.metrics=JSON.stringify(await chrome.runtime.sendMessage({kind:'qa-metrics'}));root.dataset.result=String(ready);",
"}catch(e){root.dataset.result=e.message;}};",
"document.querySelector('#stop').onclick=()=>{root.dataset.stopped=String(globalThis.ViewCloseDesktop());};","document.querySelector('#metrics').onclick=async()=>{root.dataset.metrics=JSON.stringify(await chrome.runtime.sendMessage({kind:'qa-metrics'}));};",
"root.dataset.qa='ready';"
].join('\n'));
const brave=process.env.VIEW_BROWSER||'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const opts=['--headless=new','--remote-debugging-pipe','--enable-unsafe-extension-debugging','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,'about:blank'];
const proc=spawn(brave,opts,{stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true,env:{...process.env,VIEW_DESKTOP_QA_HIDDEN:'1'}});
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
const movie=fs.readFileSync(videoPath);
const server=http.createServer((req,res)=>{
 if(req.url==='/fixture.webm'){
  const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  const start=m?Number(m[1]):0, end=m&&m[2]?Math.min(Number(m[2]),movie.length-1):movie.length-1;
  if(start>=movie.length||start>end){res.writeHead(416,{'Content-Range':'bytes */'+movie.length});res.end();return;}
  const headers={'Content-Type':'video/webm','Content-Length':end-start+1,'Accept-Ranges':'bytes'};
  if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+movie.length;
  res.writeHead(m?206:200,headers);res.end(movie.subarray(start,end+1));return;
 }
 if(req.url==='/fixture.vtt'){res.writeHead(200,{'Content-Type':'text/vtt'});res.end('WEBVTT\n\n00:00:00.000 --> 00:00:29.000\nПроверка субтитров View\n\n');return;}
 res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><meta charset=utf-8><title>View fixture</title><button id="start">Start</button><button id="stop">Stop</button><button id="metrics">Metrics</button><video style="width:640px;height:360px;opacity:.91" muted playsinline src="/fixture.webm"><track kind="captions" label="Russian" srclang="ru" src="/fixture.vtt" default></video>');
});
const key='HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\'+name;
let registered=false;
function reg(args){return execFileSync('reg.exe',args,{windowsHide:true,stdio:'pipe'});}
(async()=>{
 const eid=(await send('Extensions.loadUnpacked',{path:ext})).id;
 assert.match(eid,/^[a-p]{32}$/);
 const mf=path.join(root,'native.json');
 fs.writeFileSync(mf,JSON.stringify({name,description:'View isolated end-to-end QA',path:exe,type:'stdio',allowed_origins:['chrome-extension://'+eid+'/']}));
 reg(['add',key,'/ve','/t','REG_SZ','/d',mf,'/f']);registered=true;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const {targetId}=await send('Target.createTarget',{url:'http://127.0.0.1:'+server.address().port});
 const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
 async function ev(expression,userGesture=false){
  const r=await send('Runtime.evaluate',{expression,userGesture,returnByValue:true},sessionId);
  if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
 }
 async function wait(fn,n=100){
  for(let i=0;i<n;i++){const got=await fn();if(got)return got;await new Promise(r=>setTimeout(r,75));}
 }
 assert.equal(await wait(()=>ev('document.documentElement?.dataset.qa==="ready"&&!!document.querySelector("video")?.videoWidth')),true);
 console.log('Isolated Brave, real unpacked extension, native-messaging manifest, localhost video loaded');
 const started=Date.now();
 await ev('document.querySelector("#start").click()',true);
 const ready=await wait(()=>ev('document.documentElement.dataset.result'),190);
 assert.equal(ready,'true','First real rendered frame did not arrive from native window: '+ready);
 const metrics=await wait(async()=>{
   await ev('document.querySelector("#metrics").click()');
   const m=JSON.parse(await ev('document.documentElement.dataset.metrics')||'[]');
   return m.some(x=>x.kind==='displaying')?m:null;
 },155);
 assert.ok(metrics,'Normal decoded frame never followed preview');
 const preview=metrics.find(m=>m.kind==='previewReady'), live=metrics.find(m=>m.kind==='displaying');
 console.log('Action to visible preview: '+(preview?preview.time-started+' ms':'none')+'; decoded frame: '+(live?live.time-started:Date.now()-started)+' ms; decoded resolution: '+(live?.width||'?')+'×'+(live?.height||'?'));
 if(process.env.VIEW_EXPECT_PREVIEW==='1') assert.ok(preview,'Native startup preview was not received');
 if(process.env.VIEW_EXPECT_WIDTH) assert.equal(live?.width,Number(process.env.VIEW_EXPECT_WIDTH),'Main stream downscaled source width');
 assert.equal(await ev('getComputedStyle(document.querySelector("video")).opacity'),'0');
 const t=await ev('document.querySelector("video").currentTime');
 await new Promise(r=>setTimeout(r,350));
 assert.ok((await ev('document.querySelector("video").currentTime'))>t,'Original playback stalled after hiding the duplicate');
 // Check that restoration does not seek, load again, or resume a paused source.
 const before=await ev('(()=>{const v=document.querySelector("video");v.pause();window.returnSeeks=0;v.addEventListener("seeking",()=>window.returnSeeks++);return v.currentTime})()');
 await ev('document.querySelector("#stop").click()',true);
 assert.equal(await wait(()=>ev('getComputedStyle(document.querySelector("video")).opacity==="0.91"')),true);
 assert.equal(await ev('document.querySelector("video").currentTime'),before);
 assert.equal(await ev('document.querySelector("video").paused'),true);
 assert.equal(await ev('window.returnSeeks'),0);
 console.log('Native first decoded frame received; source video hid, playback advanced, and original opacity restored on close.');
})().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
 if(registered){try{reg(['delete',key,'/f']);}catch{}}
 server.closeAllConnections();server.close();
 try{await Promise.race([send('Browser.close'),new Promise(r=>setTimeout(r,500))]);}catch{}
 proc.kill();proc.stdio[3].destroy();proc.stdio[4].destroy();
});
