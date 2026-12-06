'use strict';

async function toggleVideo() {
  const documents = [document];
  const containers = [document];
  let best;
  let unavailable = false;
  let budget = 12000;

  // Stay within the active origin. Find visible videos, including open shadow
  // roots and same-origin embeds. No page state is saved or transmitted.
  try {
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
    if (globalThis.ViewOpenEnhanced && await globalThis.ViewOpenEnhanced(best.video)) return 'enhanced';
    await best.video.requestPictureInPicture();
    return 'opened';
  } catch (error) {
    return error && error.name === 'NotAllowedError' ? 'gesture' : 'blocked';
  }
}

const errors = {
  missing: ['?', 'View · не вижу видео. Запусти ролик и попробуй снова. Для встроенного плеера открой его на сайте-источнике.'],
  blocked: ['!', 'View · плеер или браузер не разрешает режим «картинка в картинке».'],
  gesture: ['!', 'View · нажми значок расширения в браузере или попробуй штатную кнопку «Картинка в картинке».'],
  page: ['!', 'View · открой обычную веб-страницу с видео.']
};

chrome.action.onClicked.addListener(async tab => {
  const tabId = tab.id;
  if (!Number.isInteger(tabId)) return;
  let outcome;
  try {
    await chrome.scripting.executeScript({target:{tabId}, files:['captions.js','enhanced.js']});
    const [main] = await chrome.scripting.executeScript({target:{tabId}, func:toggleVideo});
    outcome = main && main.result;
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
