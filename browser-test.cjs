'use strict';
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.env.VIEW_EXT_PATH||path.join(__dirname,'extension');
const script=fs.readFileSync(path.join(root,'float.js'),'utf8');
const chromeCandidates=process.platform==='darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    path.join(os.homedir(),'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]
  : process.platform==='win32'
    ? [path.join(process.env.ProgramFiles || 'C:/Program Files','Google','Chrome','Application','chrome.exe'),
      path.join(process.env.LOCALAPPDATA || os.homedir(),'Google','Chrome','Application','chrome.exe')]
    : ['/usr/bin/google-chrome','/usr/bin/chromium'];
const chrome=process.env.VIEW_CHROME_BIN || chromeCandidates.find(file=>fs.existsSync(file));
assert.ok(chrome,'Chrome not found; set VIEW_CHROME_BIN to your Chrome binary');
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

  if (process.env.VIEW_ENHANCED_FIXTURE) {
    const read=n=>fs.readFileSync(path.join(root,n),'utf8');
    const movie=fs.readFileSync(process.env.VIEW_ENHANCED_FIXTURE);
    const http=require('node:http');
    const server=http.createServer((req,res)=>{
      if(req.url==='/fixture.webm'){
        const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
        const start=m?Number(m[1]):0, end=m&&m[2]?Math.min(Number(m[2]),movie.length-1):movie.length-1;
        if(start>=movie.length||start>end){res.writeHead(416,{'Content-Range':'bytes */'+movie.length});res.end();return;}
        const headers={'Content-Type':'video/webm','Content-Length':end-start+1,'Accept-Ranges':'bytes'};
        if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+movie.length;
        res.writeHead(m?206:200,headers);res.end(movie.subarray(start,end+1));return;
      }
      if(req.url==='/fixture.vtt'){res.writeHead(200,{'Content-Type':'text/vtt'});res.end('WEBVTT\n\n00:00:00.000 --> 00:00:29.000\nCaptions test\n\n');return;}
      res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><meta charset=utf-8><title>View fixture</title><video style="width:640px;height:360px" muted playsinline src="/fixture.webm"><track kind="captions" label="English" srclang="en" src="/fixture.vtt" default></video>');
    });
    try {
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      await send('Page.enable',{},sessionId);
      await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port},sessionId);
      for(let i=0;i<80;i++){
        if(await ev('Boolean(document.querySelector("video")?.videoWidth)')) break;
        await new Promise(resolve=>setTimeout(resolve,75));
      }
      assert.equal(await ev('Boolean(document.querySelector("video")?.videoWidth)'),true);
      await ev('document.querySelector("video").play()',true);
      await ev(read('captions.js')+'\n'+read('enhanced.js')+'\n'+script.split('const errors =')[0]+';true');
      const opened=await ev('toggleVideo()',true);
      assert.equal(opened,'enhanced');
      const capture=await ev('(async()=>{let w=window.documentPictureInPicture.window,d=w.document;const v=d.querySelector("#view-image");for(let i=0;i<80&&!v.videoWidth;i++)await new Promise(r=>setTimeout(r,25));return {width:v.videoWidth,muted:v.muted,audio:v.srcObject.getAudioTracks().length,caption:d.querySelector("#view-captions").textContent,videoConnected:document.querySelector("video").isConnected};})()');
      assert.ok(capture.width>0);assert.equal(capture.muted,true);assert.equal(capture.audio,0);assert.equal(capture.caption,'');assert.equal(capture.videoConnected,true);
      const captions=await ev('(async()=>{const d=window.documentPictureInPicture.window.document;const c=d.querySelector("#view-cc");const box=d.querySelector("#view-captions");const from=document.querySelector("video").textTracks[0];const before={on:c.getAttribute("aria-pressed"),hidden:box.hidden,source:from.mode};c.click();await new Promise(r=>setTimeout(r,60));const after={text:box.textContent,hidden:box.hidden,source:from.mode};c.click();return {before,after,closed:box.hidden};})()');
      assert.deepEqual(captions,{before:{on:'false',hidden:true,source:'showing'},after:{text:'Captions test',hidden:false,source:'showing'},closed:true});
      assert.equal(await ev('window.documentPictureInPicture.window.document.querySelector("#view-picture").click();document.querySelector("video").paused'),true);
      const controls=await ev('(async()=>{const v=document.querySelector("video"),w=window.documentPictureInPicture.window,d=w.document;v.currentTime=12;await new Promise(r=>v.addEventListener("seeked",r,{once:true}));d.querySelector("#view-forward").click();await new Promise(r=>v.addEventListener("seeked",r,{once:true}));const seek=v.currentTime;d.querySelector("#view-back").click();await new Promise(r=>v.addEventListener("seeked",r,{once:true}));const back=v.currentTime;const volume=d.querySelector("#view-volume");volume.value=42;volume.dispatchEvent(new Event("input"));const mute=d.querySelector("#view-mute");mute.click();return {seek,back,volume:v.volume,muted:v.muted};})()');
      assert.deepEqual(controls,{seek:22,back:12,volume:0.42,muted:true});

      const hover=await ev('(async()=>{const w=window.documentPictureInPicture.window,d=w.document;const c=d.querySelector("#view-controls"),f=d.querySelector("#view-picture");const read=()=>({opacity:w.getComputedStyle(c).opacity,hit:w.getComputedStyle(c).pointerEvents,full:Math.abs(f.getBoundingClientRect().height-w.innerHeight)<1});d.body.dispatchEvent(new w.PointerEvent("pointerleave"));await new Promise(r=>setTimeout(r,200));const idle=read();d.body.dispatchEvent(new w.PointerEvent("pointerenter"));await new Promise(r=>setTimeout(r,200));const shown=read();d.body.dispatchEvent(new w.PointerEvent("pointerleave"));await new Promise(r=>setTimeout(r,200));return {idle,shown,left:read(),pin:!!d.querySelector("#view-pin")};})()');
      assert.deepEqual(hover,{idle:{opacity:'0',hit:'none',full:true},shown:{opacity:'1',hit:'auto',full:true},left:{opacity:'0',hit:'none',full:true},pin:false});
      assert.equal(await ev('toggleVideo()',true),'closed');
      console.log('View: video fills window; controls and hit area only on hover, no misleading pin button');
    } finally {server.closeAllConnections();server.close();}
  }

  const guide=await send('Target.createTarget',{url:'chrome-extension://'+loaded.id+'/guide.html'});
  const g=await send('Target.attachToTarget',{targetId:guide.targetId,flatten:true});
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:680,deviceScaleFactor:1,mobile:false},g.sessionId);
  let loadedGuide = false;
  for(let i=0;i<60;i++){
    const ready=await send('Runtime.evaluate',{expression:'Boolean(document.querySelector("#installed-version")) && document.readyState === "complete"',returnByValue:true},g.sessionId);
    if(ready.result.value){loadedGuide=true;break;}
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  if(!loadedGuide){
    const diagnose=await send('Runtime.evaluate',{expression:'({href:location.href,title:document.title,text:document.body?.textContent?.slice(0,150)})',returnByValue:true},g.sessionId);
    throw Error('View guide did not load: '+JSON.stringify(diagnose.result.value));
  }
  const check=await send('Runtime.evaluate',{expression:'document.fonts.ready.then(()=>({heading:document.querySelector("h1").textContent,faq:document.querySelectorAll("details").length,overflow:document.documentElement.scrollWidth>innerWidth,theme:getComputedStyle(document.documentElement).backgroundColor}))',returnByValue:true,awaitPromise:true},g.sessionId);
  assert.deepEqual(check.result.value,{heading:'Видео в окне',faq:3,overflow:false,theme:'rgb(14, 19, 33)'});
  console.log('View guide loaded from installed extension at 320px with dark CSS and no horizontal overflow');
  const shortcuts=await send('Runtime.evaluate',{expression:`(async()=> {
    const key = document.querySelector('#video-shortcut');
    const wrap = document.querySelector('#video-shortcut-wrap');
    const hint = document.querySelector('#shortcut-help');
    const actualGet = chrome.commands.getAll.bind(chrome.commands);
    const actualPlatform = chrome.runtime.getPlatformInfo.bind(chrome.runtime);
    await showShortcut();
    const [actual, platform] = await Promise.all([actualGet(), actualPlatform()]);
    const cmd = actual.find(c=>c.name === '_execute_action');
    const real = key.textContent;
    const validReal = cmd ? (cmd.shortcut ? !wrap.hidden && real.length > 0 : wrap.hidden && !hint.hidden) : real.length > 0;
    async function fake(os, commands) {
      wrap.hidden = false;
      hint.hidden = true;
      chrome.runtime.getPlatformInfo=async () => ({os});
      chrome.commands.getAll=async () => commands;
      await showShortcut();
      return {text:key.textContent,hidden:wrap.hidden,help:!hint.hidden};
    }
    const option = await fake('mac',[{name:'_execute_action',shortcut:'Alt+Shift+P'}]);
    const old = await fake('mac',[]);
    const conflict = await fake('mac',[{name:'_execute_action',shortcut:''}]);
    const custom = await fake('win',[{name:'_execute_action',shortcut:'Ctrl+Shift+X'}]);
    return {validReal, platform:platform.os, option, old, conflict, custom};
  })()`,returnByValue:true,awaitPromise:true},g.sessionId);
  assert.deepEqual(shortcuts.result.value,{
    validReal:true,platform:{darwin:'mac',win32:'win',linux:'linux'}[process.platform],
    option:{text:'Option + Shift + P',hidden:false,help:false},
    old:{text:'Option + Shift + P',hidden:false,help:false},
    conflict:{text:'Option + Shift + P',hidden:true,help:true},
    custom:{text:'Ctrl + Shift + X',hidden:false,help:false}
  });
  console.log('Shortcut guide: native browser command, Mac modifier, fallback, conflict and custom shortcut passed');

  const version=await send('Runtime.evaluate',{expression:'document.getElementById("installed-version").textContent',returnByValue:true},g.sessionId);
  assert.equal(version.result.value,'0.2.2');
  if (process.env.VIEW_TEST_LIVE === '1') {
    const live=await send('Runtime.evaluate',{expression:`(async()=> {
      const button = document.querySelector('#update-check');
      const status = document.querySelector('#update-status');
      button.click();
      for (let i=0; button.disabled && i<300; i++) await new Promise(r=>setTimeout(r,25));
      return status.textContent;
    })()`,returnByValue:true,awaitPromise:true},g.sessionId);
    assert.match(live.result.value,/^(Новой версии нет\.|Доступна версия )/);
    console.log('Live GitHub CORS update check from installed View guide: passed');
  }

  const simulated=await send('Runtime.evaluate',{expression:`(async()=> {
    const check = document.querySelector('#update-check');
    const status = document.querySelector('#update-status');
    let called = 0;
    const run = async (result) => {
      window.fetch = async (url, opts) => {
        if (url !== 'https://api.github.com/repos/uvi0n/View/releases/latest' || opts.credentials !== 'omit') throw Error('Wrong endpoint');
        called++;
        return result;
      };
      check.click();
      for (let i=0; check.disabled && i<100; i++) await new Promise(r=>setTimeout(r,10));
      return status.textContent;
    };
    return {
      newer: await run({ok:true,json:async()=>({tag_name:'v0.10.0'})}),
      older: await run({ok:true,json:async()=>({tag_name:'v0.1.1'})}),
      failure: await run({ok:false,status:403}),
      malformed: await run({ok:true,json:async()=>({tag_name:'<b>bad</b>'})}),
      called
    };
  })()`,returnByValue:true,awaitPromise:true},g.sessionId);
  assert.deepEqual(simulated.result.value,{
    newer:'Доступна версия 0.10.0. Скачай архив ниже.',
    older:'Новой версии нет.',
    failure:'Не удалось проверить версию. Можно открыть релизы вручную.',
    malformed:'Не удалось проверить версию. Можно открыть релизы вручную.',
    called:4
  });

  console.log('Update check: newer, older, network failure and malformed tags passed');
})().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  try{await Promise.race([send('Browser.close'),new Promise(r=>setTimeout(r,500))]);}catch{}
  proc.kill();
  proc.stdio[3].destroy();proc.stdio[4].destroy();
});
