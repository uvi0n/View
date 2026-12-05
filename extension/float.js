'use strict';

async function toggleVideo() {
  const documents = [document];
  const containers = [document];
  const candidates = [];
  let unavailable = false;

  // Stay within the active origin. Find visible videos, including open shadow
  // roots and same-origin embeds. No page state is saved or transmitted.
  for (let i = 0; i < containers.length; i++) {
    const root = containers[i];
    for (const video of root.querySelectorAll('video')) {
      const doc = video.ownerDocument;
      const view = doc.defaultView;
      const r = video.getBoundingClientRect();
      const style = view.getComputedStyle(video);
      const width = Math.min(r.right, view.innerWidth) - Math.max(r.left, 0);
      const height = Math.min(r.bottom, view.innerHeight) - Math.max(r.top, 0);
      if (width < 32 || height < 24 || style.visibility !== 'visible' ||
          style.display === 'none' || Number(style.opacity) === 0 || !video.videoWidth) continue;
      if (video.disablePictureInPicture || !doc.pictureInPictureEnabled ||
          typeof video.requestPictureInPicture !== 'function') {
        unavailable = true;
        continue;
      }
      candidates.push({video, playing: !video.paused && !video.ended, area: width * height});
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let n = 0, el; n < 12000 && containers.length < 48 && (el = walker.nextNode()); n++) {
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

  try {
    const current = documents.find(doc => doc.pictureInPictureElement);
    if (current) {
      await current.exitPictureInPicture();
      return 'closed';
    }
    candidates.sort((a, b) => Number(b.playing) - Number(a.playing) || b.area - a.area);
    if (!candidates.length) return unavailable ? 'blocked' : 'missing';
    await candidates[0].video.requestPictureInPicture();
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
    const [main] = await chrome.scripting.executeScript({target:{tabId}, func:toggleVideo});
    outcome = main && main.result;
  } catch {
    outcome = 'page';
  }
  const [badge, title] = errors[outcome] || ['', 'View · включить или закрыть видео'];
  await Promise.allSettled([
    chrome.action.setBadgeText({tabId, text:badge}),
    chrome.action.setTitle({tabId, title})
  ]);
});
