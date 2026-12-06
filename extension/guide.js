'use strict';

const themeName='view.appearance.v1';
const themeChoice=document.querySelector('#theme-choice');
const themeStatus=document.querySelector('#theme-status');
let appliedTheme='dark';
function applyTheme(value){
  appliedTheme=value==='light'?'light':'dark';
  document.documentElement.dataset.theme=appliedTheme;
  const item=themeChoice?.querySelector('input[value="'+appliedTheme+'"]');
  if(item)item.checked=true;
}
if(themeChoice && chrome.storage?.local){
  themeChoice.disabled=true;
  void chrome.storage.local.get(themeName).then(data=>applyTheme(data[themeName])).catch(()=>{}).finally(()=>{themeChoice.disabled=false;});
  chrome.storage.onChanged.addListener((changes,scope)=>{
    if(scope==='local'&&Object.prototype.hasOwnProperty.call(changes,themeName))applyTheme(changes[themeName].newValue);
  });
  themeChoice.addEventListener('change',async event=>{
    const value=event.target?.value;
    if(value!=='dark'&&value!=='light')return;
    const previous=appliedTheme;
    themeChoice.disabled=true;
    themeStatus.hidden=true;
    try{await chrome.storage.local.set({[themeName]:value});applyTheme(value);}
    catch{applyTheme(previous);themeStatus.textContent='Не удалось сохранить тему.';themeStatus.hidden=false;}
    finally{themeChoice.disabled=false;}
  });
}

const endpoint = 'https://api.github.com/repos/uvi0n/View/releases/latest';
const downloadBase = 'https://github.com/uvi0n/View/releases/';
const current = chrome.runtime.getManifest().version;
const check = document.querySelector('#update-check');
const status = document.querySelector('#update-status');
const download = document.querySelector('#update-download');
const cacheKey = 'view.release-check.v1';
const retryOnErrorMs = 30 * 60 * 1000;
const intervalMs = 6 * 60 * 60 * 1000;
document.querySelector('#installed-version').textContent = current;

const shortcutWrap = document.querySelector('#video-shortcut-wrap');
const shortcutKey = document.querySelector('#video-shortcut');
const shortcutHelp = document.querySelector('#shortcut-help');
const shortcutAddress = document.querySelector('#shortcut-address');
const shortcutButton = document.querySelector('#shortcut-settings');

function shortcutUrl(nav = navigator) {
  const scheme = nav.brave ? 'brave' : /\bEdg\//.test(nav.userAgent) ? 'edge' : 'chrome';
  return scheme + '://extensions/shortcuts';
}

async function showShortcut() {
  let mac = false;
  try {
    mac = (await chrome.runtime.getPlatformInfo()).os === 'mac';
    shortcutWrap.hidden = false;
    shortcutHelp.hidden = true;
    shortcutKey.textContent = mac ? 'Option + Shift + P' : 'Alt + Shift + P';
    const action = (await chrome.commands.getAll()).find(command => command.name === '_execute_action');
    if (!action) return;
    if (!action.shortcut) {
      shortcutWrap.hidden = true;
      shortcutHelp.hidden = false;
      return;
    }
    shortcutKey.textContent = action.shortcut.split('+').map(part => mac && part === 'Alt' ? 'Option' : part).join(' + ');
  } catch {
    // The toolbar is always available, even if shortcut inspection is blocked.
  }
}

shortcutAddress.textContent = shortcutUrl();
shortcutButton.addEventListener('click', async () => {
  try {
    await chrome.tabs.create({url: shortcutUrl()});
  } catch {
    // Leave the exact browser-specific address visible and select it for copying.
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(shortcutAddress);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
});
void showShortcut();
window.addEventListener('focus', showShortcut);

function parseVersion(value) {
  if (typeof value !== 'string' || !/^v?[0-9]{1,5}(?:\.[0-9]{1,5}){2}$/.test(value)) return null;
  const parts = value.replace(/^v/, '').split('.').map(Number);
  return parts.every(n => n <= 65535) ? parts : null;
}

function readCache() {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey));
    if (!data || data.installed !== current || !Number.isSafeInteger(data.checked)) return null;
    const age = Date.now() - data.checked;
    if (age < 0 || age > (data.tag === null ? retryOnErrorMs : intervalMs)) return null;
    if (data.tag !== null && (typeof data.tag !== 'string' || !data.tag.startsWith('v') || !parseVersion(data.tag))) return null;
    return data;
  } catch {
    return null;
  }
}

function cache(tag) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify({installed: current, checked: Date.now(), tag}));
  } catch {
    // Normal operation if storage is unavailable or full.
  }
}

function showRelease(tag) {
  download.href = downloadBase + 'latest/download/View-Chrome-Edge.zip';
  const available = parseVersion(tag);
  const installed = parseVersion(current);
  if (!available || !installed) {
    status.textContent = 'Не удалось проверить версию. Можно открыть релизы вручную.';
    return;
  }
  const order = available.map((n, i) => n - installed[i]).find(n => n !== 0) || 0;
  if (order > 0) {
    status.textContent = 'Доступна версия ' + available.join('.') + '. Скачай архив ниже.';
    download.href = downloadBase + 'download/' + tag + '/View-Chrome-Edge.zip';
  } else {
    status.textContent = 'Новой версии нет.';
  }
}

let generation = 0;
let activeCheck;
async function checkRelease(manual = false) {
  if (!manual) {
    const saved = readCache();
    if (saved) {
      showRelease(saved.tag);
      return;
    }
  }
  const id = ++generation;
  activeCheck?.abort();
  const controller = new AbortController();
  activeCheck = controller;
  const timeout = setTimeout(() => controller.abort(), 4500);
  if (manual) check.disabled = true;
  status.textContent = 'Проверяю GitHub…';
  let tag = null;
  try {
    const response = await fetch(endpoint, {credentials: 'omit', redirect: 'error', signal: controller.signal});
    if (!response.ok) throw Error('HTTP ' + response.status);
    const release = await response.json();
    if (!parseVersion(release.tag_name) || !release.tag_name.startsWith('v') || release.draft || release.prerelease) throw Error('Invalid release');
    tag = release.tag_name;
  } catch {
    // A previous check must not overwrite a newer response or reenable the button.
  } finally {
    clearTimeout(timeout);
    if (id === generation) {
      activeCheck = undefined;
      cache(tag);
      showRelease(tag);
      check.disabled = false;
    }
  }
}

check.addEventListener('click', () => void checkRelease(true));
void checkRelease();