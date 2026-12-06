'use strict';

globalThis.ViewOpenEnhanced = async function (video, theme='dark') {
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
    win = await request.requestWindow({width, height:Math.round(width*video.videoHeight/video.videoWidth)});
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    return false;
  }
  const life = new AbortController();
  const tracks = stream.getTracks();
  const imageTracks = stream.getVideoTracks();
  const output = new MediaStream(imageTracks);
  stream.getAudioTracks().forEach(track => track.stop());
  const doc = win.document;
  try {
    doc.documentElement.lang = 'ru';
    doc.documentElement.dataset.theme=theme==='light'?'light':'dark';
    doc.title = 'View';
    const style = doc.createElement('style');
    style.textContent = [
      ':root{color-scheme:dark;font:13px system-ui,sans-serif;background:#000;color:#fff;--accent:#c6adff;--hover:#fff2;--wash:linear-gradient(transparent,#101015ed 37%,#101015fa);--ctrl:#f7f5ff}',
      ':root[data-theme=light]{--accent:#8054cc;--hover:#2a214023;--wash:linear-gradient(transparent,#f8f6f9ee 37%,#faf8fcfa);--ctrl:#201b2b}',
      '*{box-sizing:border-box}body{margin:0;height:100dvh;position:relative;overflow:hidden}',
      '#view-picture{position:absolute;inset:0;min-height:0;background:#000;display:grid;place-items:center;cursor:pointer}',
      '#view-image{width:100%;height:100%;min-height:0;object-fit:contain;pointer-events:none}',
      '#view-captions{position:absolute;bottom:5%;left:4%;right:4%;text-align:center;pointer-events:none;white-space:pre-line;font-size:clamp(14px,4.4vw,27px);font-weight:550;line-height:1.55;text-shadow:0 2px 3px #000}',
      '#view-captions span{display:inline;padding:1px 5px;background:#000d;border-radius:4px;box-decoration-break:clone}',
      '#view-controls{position:absolute;inset:auto 0 0;padding:16px 9px 5px;display:grid;gap:1px;background:var(--wash);color:var(--ctrl);opacity:0;pointer-events:none;transition:opacity 130ms ease}',
      'body[data-view-pointer] #view-controls,body[data-view-keys] #view-controls:focus-within{opacity:1;pointer-events:auto}',
      'body[data-view-pointer] #view-captions,body[data-view-keys]:has(#view-controls:focus-within) #view-captions{bottom:min(73px,35%)}',
      '@media(prefers-reduced-motion:reduce){#view-controls{transition:none}}',
      '#view-buttons{display:flex;align-items:center;gap:4px;min-width:0}',
      'button{min-height:38px;min-width:34px;border:0;border-radius:8px;color:inherit;background:transparent;font:600 13px system-ui;cursor:pointer}',
      'button:hover,button[aria-pressed=true]{background:var(--hover)}button:focus-visible,input:focus-visible,#view-picture:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}',
      'button:disabled,input:disabled{opacity:.42;cursor:default}',
      '#view-volume{width:clamp(32px,20vw,110px);min-width:0;flex-shrink:1}#view-seek{width:100%}',
      'input[type=range]{margin:0;accent-color:var(--accent);cursor:pointer;min-height:17px}',
      '#view-sound-group{display:flex;align-items:center;margin-left:auto;min-width:0}',
      '#view-cc{font-size:12px}#view-time{white-space:nowrap;color:var(--ctrl);font-variant-numeric:tabular-nums}',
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
    const enter=()=>{doc.body.dataset.viewPointer='';delete doc.body.dataset.viewKeys;};
    const leave=()=>{delete doc.body.dataset.viewPointer;};
    on(doc.body,'pointerenter',enter);
    on(doc.body,'pointerleave',leave);
    on(doc.body,'pointerdown',()=>{delete doc.body.dataset.viewKeys;});
    doc.addEventListener('keydown',ev=>{if(ev.key==='Tab')doc.body.dataset.viewKeys='';},{capture:true,signal:life.signal});
    on(win,'blur',leave);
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
