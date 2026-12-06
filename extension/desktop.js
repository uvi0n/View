'use strict';

(() => {
  if (globalThis.ViewOpenDesktop) return;
  let active;
  const hostSignal = (item) => item && typeof item.candidate === 'string' &&
    item.candidate.length <= 2048 && /^candidate:[^\r\n]*\btyp host\b/.test(item.candidate) &&
    (item.sdpMid == null || typeof item.sdpMid === 'string' && item.sdpMid.length <= 64) &&
    (item.sdpMLineIndex == null || Number.isInteger(item.sdpMLineIndex) && item.sdpMLineIndex >= 0 && item.sdpMLineIndex <= 16);
  const localSdp = (sdp) => typeof sdp === 'string' && sdp.length <= 65536 && sdp.trim().split(/\r?\n/).every(line => !line.startsWith('a=candidate:') || /\btyp host\b/.test(line));

  globalThis.ViewCloseDesktop = () => {
    if (!active) return false;
    active.stop();
    return true;
  };

  globalThis.ViewOpenDesktop = async function (video) {
    if (active || video.ownerDocument !== document || video.disablePictureInPicture || video.mediaKeys ||
        typeof video.captureStream !== 'function' || typeof RTCPeerConnection !== 'function') return false;
    let stream, track, pc, port;
    try {
      stream=video.captureStream();
      track=stream.getVideoTracks().find(t=>t.readyState==='live');
      stream.getTracks().filter(t=>t!==track).forEach(t=>t.stop());
      if (!track) return false;
      port=chrome.runtime.connect({name:'view-desktop-v1'});
      pc=new RTCPeerConnection({iceServers:[], iceTransportPolicy:'all', bundlePolicy:'max-bundle', rtcpMuxPolicy:'require'});
    } catch {
      stream?.getTracks().forEach(t=>t.stop());
      try {port?.disconnect();} catch {}
      return false;
    }

    const life=new AbortController();
    const opts={signal:life.signal};
    let hidden=false, opacity, priority, stopped=false, opened=false, initialCandidateCount=0;
    let settle, stateText, captionText, captions, observer, timeout, lost;
    const init=new Promise(resolve=>{settle=resolve;});
    const pending=[], localCandidates=[];
    let offerSent=false;
    const send=(packet)=>{if(!stopped)try{port.postMessage(packet);}catch{stop();}};
    const style=video.style;

    let previewTimer, previewCanvas, previewStopped=false, previewSent=false;
    const previewStarted=performance.now();
    let previewMediaTime=-1;
    function stopPreview(){
      previewStopped=true;
      clearTimeout(previewTimer);
      if(previewCanvas){previewCanvas.width=0;previewCanvas.height=0;previewCanvas=null;}
    }
    function previewFrame(){
      if(stopped||opened||previewStopped||performance.now()-previewStarted>=3500){stopPreview();return;}
      if(video.mediaKeys||!video.isConnected){stopPreview();return;}
      if(video.readyState>=2&&video.currentTime!==previewMediaTime&&video.videoWidth>0&&video.videoHeight>0){
        try{
          if(!previewCanvas)previewCanvas=document.createElement('canvas');
          const scale=Math.min(1,640/video.videoWidth,360/video.videoHeight);
          const width=Math.max(1,Math.round(video.videoWidth*scale));
          const height=Math.max(1,Math.round(video.videoHeight*scale));
          if(previewCanvas.width!==width)previewCanvas.width=width;
          if(previewCanvas.height!==height)previewCanvas.height=height;
          const ctx=previewCanvas.getContext('2d',{alpha:false});
          if(!ctx){stopPreview();return;}
          ctx.drawImage(video,0,0,width,height);
          // Drawing cross-origin/protected sources may taint the buffer. Do
          // not retry, alter the origin, or change the full transport path.
          const prefix='data:image/jpeg;base64,';
          let data=previewCanvas.toDataURL('image/jpeg',0.61);
          if(data.length-prefix.length>120000)data=previewCanvas.toDataURL('image/jpeg',0.44);
          if(data.startsWith(prefix)&&data.length>prefix.length&&data.length-prefix.length<=120000){
            previewSent=true;
            send({kind:'preview',jpeg:data.slice(prefix.length),width:video.videoWidth,height:video.videoHeight});
            previewMediaTime=video.currentTime;
          }
        }catch{stopPreview();return;}
      }
      if(!stopped&&!previewStopped)previewTimer=setTimeout(previewFrame,110);
    }
    async function preferDetail(sender){
      if(!sender?.getParameters||!sender?.setParameters)return;
      const fps=Math.max(24,Math.min(60,track.getSettings?.().frameRate||30));
      const bits=Math.max(900000,Math.min(42000000,Math.round(video.videoWidth*video.videoHeight*fps*0.18)));
      for(const full of [true,false]){
        if(stopped)return;
        try{
          const parameters=sender.getParameters();
          if(!parameters.encodings?.length)return;
          parameters.encodings[0].maxBitrate=bits;
          if(full){
            parameters.encodings[0].scaleResolutionDownBy=1;
            parameters.degradationPreference='maintain-resolution';
          }
          await sender.setParameters(parameters);
          return;
        }catch{}
      }
    }


    function stop() {
      if(stopped)return;
      stopped=true;
      clearTimeout(timeout);
      clearTimeout(lost);
      stopPreview();
      observer?.disconnect();
      life.abort();
      // The original element is also the playback clock (including seeks from
      // View). Restore only visibility; assigning currentTime would stall or
      // jump in live streams and requires a fresh decode.
      if(hidden && style.getPropertyValue('opacity')==='0' && style.getPropertyPriority('opacity')==='important'){
        if(opacity)style.setProperty('opacity',opacity,priority);
        else style.removeProperty('opacity');
      }
      pc.close();
      stream.getTracks().forEach(t=>t.stop());
      try {port.postMessage({kind:'close'});} catch {}
      try {port.disconnect();} catch {}
      if(active?.stop===stop) active=null;
      settle(false);
    }
    active={stop};
    timeout=setTimeout(stop,9500);
    function visibleFrame(full){
      if(stopped)return;
      if(full){
        if(opened)return;
        opened=true;
        clearTimeout(timeout);
        clearTimeout(lost);
        stopPreview();
      }else if(!previewSent||opened||hidden)return;
      if(!video.isConnected){stop();return;}
      if(!hidden){
        opacity=style.getPropertyValue('opacity');
        priority=style.getPropertyPriority('opacity');
        style.setProperty('opacity','0','important');
        hidden=true;
        // A visible native preview gives immediate feedback, but the
        // full WebRTC first-frame deadline still applies independently.
        settle(true);
      }
      report();
    }

    function seekBounds(){
      if(video.seekable?.length) return [video.seekable.start(0),video.seekable.end(video.seekable.length-1)];
      if(Number.isFinite(video.duration)&&video.duration>0) return [0,video.duration];
      return null;
    }
    function setTime(next){
      const b=seekBounds();
      if(b&&Number.isFinite(next))try{video.currentTime=Math.max(b[0],Math.min(next,b[1]));}catch{}
    }
    function report(){
      const b=seekBounds();
      const state={kind:'state',paused:video.paused||video.ended,muted:video.muted,volume:video.volume,
        currentTime:Number.isFinite(video.currentTime)?video.currentTime:0,
        duration:Number.isFinite(video.duration)?video.duration:null,
        seekStart:b?.[0]??null,seekEnd:b?.[1]??null};
      const next=JSON.stringify(state);
      if(next!==stateText){stateText=next;send(state);}
    }
    const captionOut=document.createElement('span');
    function reportCaptions(){
      if(!captions)return;
      const frame={kind:'captions',text:(captionOut.textContent||'').slice(0,1000),enabled:captions.enabled,available:captions.available};
      const next=JSON.stringify(frame);
      if(next!==captionText){captionText=next;send(frame);}
    }
    captions=globalThis.ViewCaptions?.({video,output:captionOut,signal:life.signal,onState:()=>queueMicrotask(reportCaptions)});
    observer=new MutationObserver(reportCaptions);
    observer.observe(captionOut,{childList:true,characterData:true,subtree:true});

    async function receive(message) {
      if(stopped||!message||typeof message.kind!=='string')return;
      switch(message.kind){
        case 'hostReady': return;
        case 'closed': stop();return;
        case 'previewReady': visibleFrame(false);return;
        case 'displaying': visibleFrame(true);return;
        case 'answer':
          if(!localSdp(message.sdp)||pc.signalingState!=='have-local-offer'){stop();return;}
          try{
            await pc.setRemoteDescription({type:'answer',sdp:message.sdp});
            for(const item of pending.splice(0))await pc.addIceCandidate(item);
          }catch{stop();}
          return;
        case 'candidate':
          if(!hostSignal(message.candidate)||++initialCandidateCount>32)return;
          if(!pc.remoteDescription)pending.push(message.candidate);
          else try{await pc.addIceCandidate(message.candidate);}catch{}
          return;
        case 'control':
          if(!hidden)return;
          switch(message.action){
            case 'toggle': if(video.paused||video.ended)void video.play().catch(()=>{});else video.pause();break;
            case 'mute': video.muted=!video.muted;break;
            case 'volume': if(Number.isFinite(message.value)&&message.value>=0&&message.value<=1){video.volume=message.value;if(message.value>0)video.muted=false;}break;
            case 'jump': if(message.value===-10||message.value===10)setTime(video.currentTime+message.value);break;
            case 'seek': if(typeof message.value==='number')setTime(message.value);break;
            case 'cc': captions?.toggle();reportCaptions();break;
          }
      }
    }
    port.onMessage.addListener(receive);
    port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;stop();});
    pc.addEventListener('icecandidate',event=>{
      const item=event.candidate?.toJSON();
      if(hostSignal(item)){
        if(offerSent)send({kind:'candidate',candidate:item});
        else if(localCandidates.length<32)localCandidates.push(item);
      }
    },opts);
    pc.addEventListener('connectionstatechange',()=>{
      clearTimeout(lost);
      if(pc.connectionState==='failed'||pc.connectionState==='closed'){stop();return;}
      if(pc.connectionState==='disconnected') lost=setTimeout(stop,1800);
      if(pc.connectionState==='connected'&&video.paused&&!opened&&seekBounds()){
        // Re-decode the same frame so a paused source can supply its first frame.
        try{video.currentTime=video.currentTime;}catch{}
      }
    },opts);
    track.addEventListener('ended',stop,opts);
    video.addEventListener('emptied',stop,opts);
    video.addEventListener('encrypted',stop,opts);
    window.addEventListener('pagehide',stop,opts);
    for(const ev of ['play','pause','ended','timeupdate','durationchange','loadedmetadata','volumechange','seeked','progress']){
      video.addEventListener(ev,report,opts);
    }
    try{
      try{track.contentHint='detail';}catch{}
      const sender=pc.addTrack(track,new MediaStream([track]));
      previewFrame();
      const offer=await pc.createOffer({offerToReceiveAudio:false,offerToReceiveVideo:false});
      await pc.setLocalDescription(offer);
      void preferDetail(sender);
      if(!localSdp(offer.sdp))throw Error('Unexpected nonlocal video route');
      send({kind:'offer',sdp:offer.sdp,width:video.videoWidth,height:video.videoHeight});
      offerSent=true;
      for(const item of localCandidates.splice(0))send({kind:'candidate',candidate:item});
      report();reportCaptions();
    }catch{stop();}
    return init;
  };
})();
