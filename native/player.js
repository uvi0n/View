'use strict';
(() => {
  const bridge = window.chrome?.webview;
  if (!bridge) return;
  const by = id => document.getElementById(id);
  const viewer = by('viewer');
  const video = by('video');
  const seek = by('seek');
  const volume = by('volume');
  let pc, offerSeen = false, delivered = false;
  let queued = [];
  let lastFit = '';
  let draggingSeek = false, previousSeek;
  let state = {paused:true, muted:false, volume:1};
  const send = (kind, fields) => bridge.postMessage({kind, ...fields});
  const control = (action, value) => (value === undefined ? send('control', {action}) : send('control', {action,value}));
  const n = x => typeof x === 'number' && Number.isFinite(x);
  const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
  const paint = (input, fraction) => input.style.setProperty('--pct', String(clamp(fraction,0,1)*100)+'%');
  function button(id, title, icon, pressed) {
    const node=by(id);
    node.title=title;
    node.setAttribute('aria-label',title);
    if (icon) node.querySelector('use').setAttribute('href','#i-'+icon);
    if (typeof pressed==='boolean') node.setAttribute('aria-pressed',String(pressed));
  }
  function timeText(value) {
    if (!n(value)) return '–:––';
    const s = Math.max(0, Math.floor(value));
    const sec = String(s%60).padStart(2,'0');
    return s>=3600 ? Math.floor(s/3600)+':'+String(Math.floor(s/60)%60).padStart(2,'0')+':'+sec : Math.floor(s/60)+':'+sec;
  }
  function showState(data) {
    state = {...state,...data};
    const pause = state.paused!==false;
    button('play', pause?'Воспроизвести':'Пауза', pause?'play':'pause');
    by('surface').setAttribute('aria-label',pause?'Воспроизвести':'Пауза');
    const lvl = n(state.volume) ? clamp(state.volume,0,1) : 1;
    const silent=Boolean(state.muted)||lvl===0;
    button('mute',state.muted?'Включить звук':'Выключить звук',silent?'mute':'volume',Boolean(state.muted));
    if(document.activeElement!==volume) volume.value=String(lvl);
    paint(volume,Number(volume.value));
    const lo=n(state.seekStart)?Math.max(0,state.seekStart):0;
    const end=n(state.seekEnd)?state.seekEnd:state.duration;
    const canSeek=n(end)&&end>lo;
    seek.disabled=by('back').disabled=by('next').disabled=!canSeek;
    if(canSeek){
      seek.min=String(lo); seek.max=String(end);
      if(!draggingSeek)seek.value=String(clamp(n(state.currentTime)?state.currentTime:lo,lo,end));
      paint(seek,(Number(seek.value)-lo)/(end-lo));
      seek.setAttribute('aria-valuetext',timeText(Number(seek.value)));
    }else{
      paint(seek,0);
      seek.removeAttribute('aria-valuetext');
    }
    const times={time:timeText(state.currentTime),'end-time':n(state.duration)&&state.duration>0?timeText(state.duration):''};
    for(const [id,value] of Object.entries(times))if(by(id).textContent!==value)by(id).textContent=value;
  }
  function showCaptions(data) {
    const enabled = data.enabled===true;
    const available=data.available===true || enabled;
    by('cc').disabled=!available;
    button('cc',available?'Показать или скрыть субтитры':'Субтитры недоступны','cc',enabled);
    const line=enabled&&typeof data.text==='string'?data.text.slice(0,1000):'';
    const text=by('caption-text');
    if(text.textContent!==line)text.textContent=line;
    by('captions').hidden=!line;
  }
  function fit() {
    const width=video.videoWidth,height=video.videoHeight;
    if(!width||!height)return;
    const key=width+':'+height;
    if(key!==lastFit){lastFit=key;send('fit',{width,height});}
  }
  function waitForFrame() {
    if(typeof video.requestVideoFrameCallback==='function')video.requestVideoFrameCallback(firstFrame);
    else video.addEventListener('loadeddata',firstFrame,{once:true});
  }
  function firstFrame() {
    // rVFC announces a frame submitted to the compositor, not a fully painted
    // WebView. Keep the native preview up through an intervening render pass.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if(delivered || !video.srcObject)return;
      if(video.readyState<2 || !video.videoWidth){waitForFrame();return;}
      delivered=true;
      fit();
      const {videoWidth:width, videoHeight:height}=video;
      const validSize=[width,height].every(x=>Number.isInteger(x)&&x>0&&x<=8192);
      send('displaying',validSize?{width,height}:undefined);
    }));
  }
  const add=async candidate=>{
    if(!pc || !candidate || typeof candidate.candidate!=='string' || candidate.candidate.length>2048)return;
    if(queued.length>=64 && !pc.remoteDescription)return;
    const clean={candidate:candidate.candidate,sdpMid:typeof candidate.sdpMid==='string'?candidate.sdpMid.slice(0,128):null,sdpMLineIndex:Number.isInteger(candidate.sdpMLineIndex)?candidate.sdpMLineIndex:null};
    if(!pc.remoteDescription)queued.push(clean);
    else await pc.addIceCandidate(clean).catch(()=>{});
  };
  async function starts(message){
    if(offerSeen || typeof message.sdp!=='string' || message.sdp.length<4 || message.sdp.length>128000)return;
    offerSeen=true;
    const peer=pc=new RTCPeerConnection({iceServers:[],bundlePolicy:'max-bundle'});
    let answered=false;
    const local=[];
    peer.onicecandidate=({candidate})=>{
      if(!candidate)return;
      const item=candidate.toJSON();
      if(answered)send('candidate',{candidate:item});
      else if(local.length<64)local.push(item);
    };
    peer.ontrack=({track})=>{
      if (track.kind!=='video' || video.srcObject) return;
      video.srcObject=new MediaStream([track]);
      waitForFrame();
      void video.play().catch(()=>{});
    };
    try{
      await peer.setRemoteDescription({type:'offer',sdp:message.sdp});
      for(const item of queued)await peer.addIceCandidate(item).catch(()=>{});
      queued=[];
      await peer.setLocalDescription(await peer.createAnswer());
      send('answer',{sdp:peer.localDescription.sdp});
      answered=true;
      for(const candidate of local)send('candidate',{candidate});
    }catch{peer.close();send('close');}
  }
  function receive({data}) {
    if (typeof data==='string'){try{data=JSON.parse(data);}catch{return;}}
    if(!data||typeof data!=='object')return;
    if(data.kind==='offer')void starts(data);
    else if(data.kind==='candidate'){
      if(!pc&&queued.length<64&&data.candidate&&typeof data.candidate.candidate==='string'&&data.candidate.candidate.length<=2048)queued.push(data.candidate);
      else void add(data.candidate);
    }
    else if(data.kind==='appearance' && (data.theme==='light'||data.theme==='dark'))document.documentElement.dataset.theme=data.theme;
    else if(data.kind==='state')showState(data);
    else if(data.kind==='captions')showCaptions(data);
    else if(data.kind==='pinned'){
      const pinned=data.value===true;
      button('pin',pinned?'Открепить: обычное окно':'Закрепить поверх окон',pinned?'pinned':'pin',pinned);
    }
  }
  viewer.addEventListener('pointerenter',()=>{viewer.dataset.pointer='';delete document.body.dataset.keys;});
  viewer.addEventListener('pointerleave',()=>delete viewer.dataset.pointer);
  viewer.addEventListener('pointerdown',()=>delete document.body.dataset.keys);
  window.addEventListener('blur',()=>delete viewer.dataset.pointer);
  // A tap is still playback. Only a deliberate pointer movement on the
  // video surface hands a drag to Windows; controls and resize edges are siblings.
  const surface=by('surface');
  const dragThreshold=6;
  let dragStart=null, swallowPointerClick=false;
  surface.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary)return;
    if(e.pointerType&&e.pointerType!=='mouse'){swallowPointerClick=false;return;}
    swallowPointerClick=false;
    dragStart={id:e.pointerId,x:e.clientX,y:e.clientY};
    try{surface.setPointerCapture(e.pointerId);}catch{}
  });
  const endDrag=e=>{if(dragStart?.id===e.pointerId)dragStart=null;};
  for(const name of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(name,endDrag);
  surface.addEventListener('pointermove',e=>{
    if(dragStart?.id!==e.pointerId)return;
    if((e.buttons&1)===0){endDrag(e);return;}
    const dx=e.clientX-dragStart.x,dy=e.clientY-dragStart.y;
    if(dx*dx+dy*dy<dragThreshold*dragThreshold)return;
    dragStart=null;
    swallowPointerClick=true;
    e.preventDefault();
    // WebView finishes its pointer capture before the host starts a native move.
    try{surface.releasePointerCapture(e.pointerId);}catch{}
    send('drag');
  });
  surface.addEventListener('click',e=>{
    if(e.detail>0&&swallowPointerClick){
      swallowPointerClick=false;
      e.preventDefault();
      return;
    }
    control('toggle');
  });
  by('play').addEventListener('click',()=>control('toggle'));
  by('back').addEventListener('click',()=>control('jump',-10));
  by('next').addEventListener('click',()=>control('jump',10));
  by('mute').addEventListener('click',()=>control('mute'));
  by('cc').addEventListener('click',()=>control('cc'));
  by('pin').addEventListener('click',()=>send('pin'));
  by('return').addEventListener('click',()=>send('return'));
  by('close').addEventListener('click',()=>send('close'));
  for(const handle of viewer.querySelectorAll('.resize'))handle.addEventListener('pointerdown',e=>{
    if(e.button===0){e.preventDefault();send('resize',{edge:handle.dataset.edge});}
  });
  const scrub = value => {
    if (value !== previousSeek) { previousSeek=value; control('seek',value); }
  };
  volume.addEventListener('input',()=>{const v=Number(volume.value);paint(volume,v);control('volume',v);});
  volume.addEventListener('blur',()=>showState({}));
  seek.addEventListener('pointerdown',()=>{draggingSeek=true;previousSeek=undefined;});
  for(const name of ['pointerup','pointercancel','lostpointercapture','blur'])seek.addEventListener(name,()=>{draggingSeek=false;});
  seek.addEventListener('input',()=>{
    const v=Number(seek.value);
    paint(seek,(v-Number(seek.min))/Math.max(.01,Number(seek.max)-Number(seek.min)));
    seek.setAttribute('aria-valuetext',timeText(v));
    if(!draggingSeek)scrub(v);
  });
  seek.addEventListener('change',()=>{scrub(Number(seek.value));previousSeek=undefined;});
  document.addEventListener('keydown',e=>{
    if(e.key==='Tab')document.body.dataset.keys='';
    if(e.altKey||e.ctrlKey||e.metaKey||e.defaultPrevented||e.repeat)return;
    const key=e.key.toLowerCase();
    if(key==='escape'){e.preventDefault();send('return');return;}
    if(key==='p'){e.preventDefault();send('pin');return;}
    if(e.target?.matches('input'))return;
    if(key==='k')control('toggle');
    else if(key==='m')control('mute');
    else if(key==='arrowleft'&&!seek.disabled)control('jump',-10);
    else if(key==='arrowright'&&!seek.disabled)control('jump',10);
    else return;
    e.preventDefault();
  });
  video.addEventListener('resize',fit);
  window.addEventListener('pagehide',()=>{pc?.close();video.srcObject=null;},{once:true});
  bridge.addEventListener('message',receive);
  showState({});
  send('ready');
})();
