'use strict';

async function toggleVideo(allowDesktop = false, theme = 'dark') {
  const documents = [document];
  const containers = [document];
  let best;
  let unavailable = false;
  let budget = 12000;

  // Stay within the active origin. Find visible videos, including open shadow
  // roots and same-origin embeds. No page state is saved or transmitted.
  try {
    if (globalThis.ViewCloseDesktop?.()) return 'closed';
    if (globalThis.ViewOpenEnhanced && window.documentPictureInPicture?.window) {
      window.documentPictureInPicture.window.close();
      return 'closed';
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return 'closed';
    }
    for (let i = 0; i < containers.length; i++) {
      const root = containers[i];
      for (const video of root.querySelectorAll('video')) {
        const doc = video.ownerDocument;
        const view = doc.defaultView;
        const r = video.getBoundingClientRect();
        const width = Math.min(r.right, view.innerWidth) - Math.max(r.left, 0);
        const height = Math.min(r.bottom, view.innerHeight) - Math.max(r.top, 0);
        if (width < 32 || height < 24 || !video.videoWidth) continue;
        const style = view.getComputedStyle(video);
        if (style.visibility !== 'visible' ||
            style.display === 'none' || Number(style.opacity) === 0) continue;
        if (video.disablePictureInPicture || !doc.pictureInPictureEnabled ||
            typeof video.requestPictureInPicture !== 'function') {
          unavailable = true;
          continue;
        }
        const playing = !video.paused && !video.ended;
        const area = width * height;
        if (!best || (playing && !best.playing) || (playing === best.playing && area > best.area)) {
          best = {video, playing, area};
        }
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let el; budget > 0 && containers.length < 48 && (el = walker.nextNode()); budget--) {
        if (el.shadowRoot) containers.push(el.shadowRoot);
        if (el.localName !== 'iframe' || containers.length >= 48) continue;
        const r = el.getBoundingClientRect();
        const view = el.ownerDocument.defaultView;
        if (r.width < 32 || r.height < 24 || r.bottom <= 0 || r.right <= 0 ||
            r.top >= view.innerHeight || r.left >= view.innerWidth) continue;
        const frame = el.contentDocument;
        if (frame && !documents.includes(frame)) {
          documents.push(frame);
          containers.push(frame);
        }
      }
    }

    const current = documents.find(doc => doc.pictureInPictureElement);
    if (current) {
      await current.exitPictureInPicture();
      return 'closed';
    }
    if (!best) return unavailable ? 'blocked' : 'missing';
    const triedDesktop=allowDesktop && globalThis.ViewOpenDesktop && best.video.ownerDocument===document;
    if(triedDesktop && await globalThis.ViewOpenDesktop(best.video))return 'desktop';
    if (globalThis.ViewOpenEnhanced && await globalThis.ViewOpenEnhanced(best.video, theme)) return triedDesktop ? 'desktop-fallback' : 'enhanced';
    await best.video.requestPictureInPicture();
    return triedDesktop ? 'desktop-fallback' : 'opened';
  } catch (error) {
    return error && error.name === 'NotAllowedError' ? 'gesture' : 'blocked';
  }
}

const errors = {
  'desktop-fallback': ['~', 'View · Windows-компонент недоступен. Открыл обычное окно браузера.'],
  missing: ['?', 'View · не вижу видео. Запусти ролик и попробуй снова. Для встроенного плеера открой его на сайте-источнике.'],
  blocked: ['!', 'View · плеер или браузер не разрешает режим «картинка в картинке».'],
  gesture: ['!', 'View · нажми значок расширения в браузере или попробуй штатную кнопку «Картинка в картинке».'],
  page: ['!', 'View · открой обычную веб-страницу с видео.']
};


const desktopLaunch=new Map();
const themeKey='view.appearance.v1';
// Preferences belong to trusted extension pages, not injected content scripts.
void chrome.storage?.local?.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'}).catch(()=>{});
function sendAppearance(host,value){
  try{host.postMessage({kind:'appearance',theme:value==='light'?'light':'dark'});}catch{}
}
const toHost=new Set(['offer','candidate','state','captions','close','preview']);
const fromHost=new Set(['answer','candidate','control','displaying','closed','hostReady','previewReady']);
chrome.runtime?.onConnect?.addListener(page=>{
  const id=page.sender?.tab?.id;
  if(page.name!=='view-desktop-v1')return;
  const launch=desktopLaunch.get(id);
  if(!launch||launch.used||page.sender.frameId!==0||page.sender.id!==chrome.runtime.id){
    page.disconnect();
    return;
  }
  launch.used=true;
  let host;
  try {host=chrome.runtime.connectNative('io.uvi0n.view');}
  catch {page.disconnect();return;}
  let themeChanged=false;
  const onAppearance=(changes,scope)=>{
    if(scope==='local'&&Object.prototype.hasOwnProperty.call(changes,themeKey)){
      themeChanged=true;
      sendAppearance(host,changes[themeKey].newValue);
    }
  };
  chrome.storage?.onChanged?.addListener(onAppearance);
  if(chrome.storage?.local){
    void chrome.storage.local.get(themeKey).then(pref=>{
      if(!themeChanged)sendAppearance(host,pref[themeKey]);
    }).catch(()=>{});
  }
  function end() {
    chrome.storage?.onChanged?.removeListener(onAppearance);
    try {host.disconnect();} catch {}
    try {page.disconnect();} catch {}
  }
  function forward(sender, receiver, allowed) {
    sender.onMessage.addListener(packet=>{
      if(!packet||typeof packet!=='object'||!allowed.has(packet.kind))return;
      try{
        if(packet.kind==='preview'){
          if(typeof packet.jpeg!=='string'||packet.jpeg.length<12||packet.jpeg.length>120000||
             packet.jpeg.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(packet.jpeg)||
             !Number.isInteger(packet.width)||!Number.isInteger(packet.height)||
             packet.width<1||packet.height<1||packet.width>16384||packet.height>16384||
             Object.keys(packet).length!==4)return;
        }else if(JSON.stringify(packet).length>70000){end();return;}
        receiver.postMessage(packet);
        if(sender===host && packet.kind==='closed' && packet.returnToTab===true &&
           page.sender?.tab?.id===id){
          // The originating tab is bound to this native connection. Never use a
          // supplied tab ID or open a replacement tab. Media stays on its element.
          void chrome.tabs.update(id,{active:true}).catch(()=>{});
        }
      }catch{end();}
    });
  }
  forward(page,host,toHost);
  forward(host,page,fromHost);
  page.onDisconnect.addListener(end);
  host.onDisconnect.addListener(()=>{void chrome.runtime.lastError;end();});
});

chrome.action.onClicked.addListener(async tab => {
  const tabId = tab.id;
  if (!Number.isInteger(tabId)) return;
  let outcome;
  try {
    let windows=false;
    try{windows=(await chrome.runtime.getPlatformInfo()).os==='win'&&typeof chrome.runtime.connectNative==='function';}catch{}
    let theme='dark';
    try{if((await chrome.storage?.local?.get(themeKey))?.[themeKey]==='light')theme='light';}catch{}
    const gate={used:false};
    if(windows)desktopLaunch.set(tabId,gate);
    try{
      const files=['captions.js','enhanced.js'];
      if(windows)files.push('desktop.js');
      await chrome.scripting.executeScript({target:{tabId}, files});
      const [main]=await chrome.scripting.executeScript({target:{tabId},func:toggleVideo,args:[windows,theme]});
      outcome=main&&main.result;
    }finally{
      if(desktopLaunch.get(tabId)===gate)desktopLaunch.delete(tabId);
    }
  } catch {
    outcome = 'page';
  }
  const [badge, title] = errors[outcome] || ['', 'View · включить или закрыть видео'];
  await Promise.allSettled([
    chrome.action.setBadgeBackgroundColor({tabId, color: badge === '?' ? '#8b5100' : '#98354c'}),
    chrome.action.setBadgeText({tabId, text:badge}),
    chrome.action.setTitle({tabId, title})
  ]);
});
