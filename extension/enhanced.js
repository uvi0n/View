'use strict';

var viewPinHost;
function removeViewPin() { viewPinHost?.remove(); viewPinHost=null; }
function pinIcon(doc,pinned) {
  const ns='http://www.w3.org/2000/svg';
  const svg=doc.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('width','19');svg.setAttribute('height','19');svg.setAttribute('aria-hidden','true');
  const p=doc.createElementNS(ns,'path');p.setAttribute('fill','none');
  p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.65');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');
  p.setAttribute('d',pinned?'M8 5h8l-1 6 3 3v2H6v-2l3-3-1-6m4 11v4M3 3l18 18':'M8 5h8l-1 6 3 3v2H6v-2l3-3-1-6m4 11v4');
  svg.append(p);return svg;
}
function showViewPin(video) {
  removeViewPin();
  if(!video.isConnected)return;
  const host=document.createElement('div'); viewPinHost=host;
  for(const [k,v] of Object.entries({position:'fixed',right:'18px',bottom:'18px','z-index':'2147483647'}))host.style.setProperty(k,v,'important');
  const root=host.attachShadow({mode:'closed'});
  const button=document.createElement('button');button.type='button';
  button.title='Закрепить видео поверх окон';button.setAttribute('aria-label',button.title);
  button.style.cssText='all:initial; cursor:pointer; display:grid; place-items:center; box-sizing:border-box; width:42px;height:42px; border:1px solid #536583; border-radius:12px; color:#e7eeff; background:#1b2435; box-shadow:0 3px 16px #0008;';
  button.append(pinIcon(document,false));root.append(button);document.documentElement.append(host);
  button.addEventListener('keydown',e=>{if(e.key==='Escape')removeViewPin();});
  video.addEventListener('emptied',()=>{if(viewPinHost===host)removeViewPin();},{once:true});
  button.addEventListener('click',async ()=>{
    if(await globalThis.ViewOpenEnhanced(video))return;
    if(video.isConnected&&!video.disablePictureInPicture&&video.ownerDocument.pictureInPictureEnabled) {
      try {await video.requestPictureInPicture(); removeViewPin();} catch {}
    }
  });
}

globalThis.ViewOpenEnhanced = async function (video) {
  const request = window.documentPictureInPicture;
  if (!request || video.ownerDocument !== document || video.mediaKeys || !video.videoWidth ||
      typeof video.captureStream !== 'function') return false;
  let stream, win;
  try {
    stream = video.captureStream();
    if (!stream.getVideoTracks().some(track => track.readyState === 'live')) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    const width = 460;
    win = await request.requestWindow({width, height:Math.round(width*video.videoHeight/video.videoWidth)+58});
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    return false;
  }
  removeViewPin();
  const life = new AbortController();
  const tracks = stream.getTracks();
  const imageTracks = stream.getVideoTracks();
  const output = new MediaStream(imageTracks);
  stream.getAudioTracks().forEach(track => track.stop());
  const doc = win.document;
  try {
    doc.documentElement.lang = 'ru';
    doc.title = 'View';
    const style = doc.createElement('style');
    style.textContent = [
      ':root{color-scheme:dark;font:13px system-ui,sans-serif;background:#10131a;color:#fff}',
      '*{box-sizing:border-box}body{margin:0;height:100dvh;display:grid;grid-template-rows:minmax(0,1fr) auto;overflow:hidden}',
      '#view-picture{position:relative;min-height:0;background:#000;display:grid;place-items:center;cursor:pointer}',
      '#view-image{width:100%;height:100%;min-height:0;object-fit:contain;pointer-events:none}',
      '#view-captions{position:absolute;bottom:5%;left:4%;right:4%;text-align:center;pointer-events:none;white-space:pre-line;font-size:clamp(14px,4.4vw,27px);font-weight:550;line-height:1.55;text-shadow:0 2px 3px #000}',
      '#view-captions span{display:inline;padding:1px 5px;background:#000d;border-radius:4px;box-decoration-break:clone}',
      '#view-controls{padding:3px 8px 7px;display:grid;gap:3px;background:#151a24}',
      '#view-buttons{display:flex;align-items:center;gap:4px;min-width:0}',
      'button{min-height:38px;min-width:34px;border:0;border-radius:8px;color:#fff;background:transparent;font:600 13px system-ui;cursor:pointer}',
      'button:hover,button[aria-pressed=true]{background:#293754}button:focus-visible,input:focus-visible,#view-picture:focus-visible{outline:2px solid #8aafff;outline-offset:-2px}',
      'button:disabled,input:disabled{opacity:.42;cursor:default}',
      '#view-volume{width:clamp(32px,20vw,110px);min-width:0;flex-shrink:1}#view-seek{width:100%}',
      'input[type=range]{margin:0;accent-color:#83aaff;cursor:pointer;min-height:17px}',
      '#view-sound-group{display:flex;align-items:center;margin-left:auto;min-width:0}',
      '#view-cc{font-size:12px}#view-time{white-space:nowrap;color:#c0c8d8;font-variant-numeric:tabular-nums}',
      '@media(max-width:365px){#view-time{display:none}}@media(max-width:251px){#view-buttons{gap:0}button{min-width:30px}#view-controls{padding-inline:3px}}'
    ].join('\n');
    doc.head.append(style);
    function put(parent, tag, id) {
      const item = doc.createElement(tag); if (id) item.id = id; parent.append(item); return item;
    }
    function label(node, text) { node.title=text; node.setAttribute('aria-label',text); }
    function on(node, event, handler) { node.addEventListener(event,handler,{signal:life.signal}); }
    function makeButton(parent, id, labelText, glyph, click) {
      const el=put(parent,'button',id); el.type='button'; el.textContent=glyph; label(el,labelText); on(el,'click',click); return el;
    }
    function range(parent,id,title,max,step) {
      const el=put(parent,'input',id); el.type='range'; el.min='0'; el.max=String(max); el.step=String(step); label(el,title); return el;
    }
    const frame=put(doc.body,'main','view-picture'); frame.tabIndex=0;
    frame.setAttribute('role','button'); label(frame,'Воспроизвести или поставить на паузу');
    const mirror=put(frame,'video','view-image'); mirror.muted=true; mirror.autoplay=true; mirror.playsInline=true;
    mirror.setAttribute('aria-hidden','true');
    const captionBox=put(frame,'div','view-captions'); const captions=put(captionBox,'span');
    captionBox.hidden=true;
    const controls=put(doc.body,'footer','view-controls');
    const seek=range(controls,'view-seek','Позиция видео',0,0.1);
    const buttons=put(controls,'div','view-buttons');
    const toggle=()=>{ if (video.paused || video.ended) void video.play().catch(()=>{}); else video.pause(); };
    on(frame,'click',toggle);
    const play=makeButton(buttons,'view-play','Воспроизвести','▶',toggle);
    const skipBack=makeButton(buttons,'view-back','Назад на 10 секунд','−10',()=>jump(-10));
    const skipForward=makeButton(buttons,'view-forward','Вперёд на 10 секунд','+10',()=>jump(10));
    const time=put(buttons,'span','view-time'); time.setAttribute('aria-hidden','true');
    const sound=put(buttons,'div','view-sound-group');
    const mute=makeButton(sound,'view-mute','Выключить звук','♪',()=>{video.muted=!video.muted;});
    const volume=range(sound,'view-volume','Громкость',100,1);
    const cc=makeButton(buttons,'view-cc','Субтитры','CC',()=>{
      if (captionsFeed) captionsFeed.toggle();
    });
    const back=makeButton(buttons,'view-tab','Вернуться к видео на вкладке','↗',()=>{
      win.close(); window.focus();
    });
    const pin=makeButton(buttons,'view-pin','Открепить: вернуть видео во вкладку','',()=>{
      showViewPin(video); win.close(); window.focus();
    });
    pin.append(pinIcon(doc,true));
    const captionsFeed=globalThis.ViewCaptions?.({video, output:captions, signal:life.signal, onState(visible,available,hasText){
      captionBox.hidden=!hasText;
      cc.setAttribute('aria-pressed',String(visible));
      label(cc,available?'Показать или скрыть субтитры':'Включить субтитры; язык и автоперевод на исходной вкладке');
    }});
    cc.disabled=!captionsFeed;
    function bounds() {
      const d=video.duration;
      if (Number.isFinite(d)&&d>0) return [0,d];
      const s=video.seekable; return s?.length ? [s.start(0),s.end(s.length-1)] : null;
    }
    function setTime(next) {
      const b=bounds(); if (!b||!Number.isFinite(next)) return;
      try{video.currentTime=Math.max(b[0],Math.min(b[1],next));}catch{}
    }
    function jump(delta){setTime(video.currentTime+delta);}
    function fmt(t){
      const seconds=Math.max(0,Math.floor(t)||0);
      return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    }
    function position(){
      const b=bounds();
      seek.disabled=skipBack.disabled=skipForward.disabled=!b;
      if(b){
        const min=String(b[0]),max=String(b[1]);
        if(seek.min!==min) seek.min=min;
        if(seek.max!==max) seek.max=max;
        if(doc.activeElement!==seek || !dragging){
          const value=String(video.currentTime);
          if(Math.abs(Number(seek.value)-video.currentTime)>.08) seek.value=value;
        }
      }
      const text=fmt(video.currentTime)+(Number.isFinite(video.duration)?' / '+fmt(video.duration):'');
      if(time.textContent!==text) time.textContent=text;
    }
    function playback(){
      const paused=video.paused||video.ended;
      play.textContent=paused?'▶':'Ⅱ'; label(play,paused?'Воспроизвести':'Пауза');
      frame.setAttribute('aria-label',play.title);
    }
    function loudness(){
      volume.value=String(Math.round(video.volume*100));
      mute.textContent=video.muted||video.volume===0?'🔇':'🔊'; label(mute,video.muted?'Включить звук':'Выключить звук');
      mute.setAttribute('aria-pressed',String(video.muted));
    }
    let dragging=false;
    on(seek,'pointerdown',()=>{dragging=true;});
    for(const ev of ['pointerup','pointercancel','blur']) on(seek,ev,()=>{dragging=false;});
    on(seek,'input',()=>setTime(seek.valueAsNumber));
    on(volume,'input',()=>{video.volume=volume.valueAsNumber/100;if(video.volume>0)video.muted=false;});
    for(const ev of ['play','pause','ended']) on(video,ev,playback);
    for(const ev of ['timeupdate','durationchange','loadedmetadata','progress']) on(video,ev,position);
    on(video,'volumechange',loudness);
    on(doc,'keydown',ev=>{
      if(ev.defaultPrevented||ev.altKey||ev.ctrlKey||ev.metaKey||ev.repeat||ev.target?.closest?.('button,input')) return;
      if(ev.key===' '||ev.key==='Enter'||ev.key.toLowerCase()==='k') toggle();
      else if(ev.key==='ArrowLeft') jump(-10);
      else if(ev.key==='ArrowRight') jump(10);
      else if(ev.key.toLowerCase()==='m') video.muted=!video.muted;
      else return;
      ev.preventDefault();
    });
    const cleanup=()=>{life.abort();mirror.srcObject=null;tracks.forEach(track=>track.stop());};
    win.addEventListener('pagehide',cleanup,{once:true});
    for (const track of imageTracks) on(track,'ended',()=>win.close());
    on(video,'emptied',()=>win.close());
    mirror.srcObject=output;
    void mirror.play().catch(()=>{if (!win.closed) win.close();});
    frame.focus();
    playback();position();loudness();
    return true;
  } catch {
    life.abort(); tracks.forEach(track=>track.stop()); win.close(); return false;
  }
};
