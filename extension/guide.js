'use strict';

const endpoint = 'https://api.github.com/repos/uvi0n/View/releases/latest';
const current = chrome.runtime.getManifest().version;
const check = document.querySelector('#update-check');
const status = document.querySelector('#update-status');
document.querySelector('#installed-version').textContent = current;

const shortcutWrap = document.querySelector('#video-shortcut-wrap');
const shortcutKey = document.querySelector('#video-shortcut');
const shortcutHelp = document.querySelector('#shortcut-help');

async function showShortcut() {
  let mac = false;
  try {
    mac = (await chrome.runtime.getPlatformInfo()).os === 'mac';
    shortcutKey.textContent = mac ? 'Option + Shift + P' : 'Alt + Shift + P';
    const action = (await chrome.commands.getAll()).find(command => command.name === '_execute_action');
    if (!action) return; // Older Chromium builds omit the action command.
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

void showShortcut();


function parseVersion(value) {
  if (typeof value !== 'string' || !/^v?[0-9]{1,5}(?:\.[0-9]{1,5}){2}$/.test(value)) return null;
  return value.replace(/^v/, '').split('.').map(Number);
}

check.addEventListener('click', async () => {
  check.disabled = true;
  status.textContent = 'Проверяю GitHub…';
  try {
    const response = await fetch(endpoint, {credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4500)});
    if (!response.ok) throw Error('HTTP ' + response.status);
    const release = await response.json();
    const available = parseVersion(release.tag_name);
    const installed = parseVersion(current);
    if (!available || !installed || release.draft || release.prerelease) throw Error('Invalid release');
    const order = available.map((n, i) => n - installed[i]).find(n => n !== 0) || 0;
    status.textContent = order > 0
      ? 'Доступна версия ' + available.join('.') + '. Скачай архив ниже.'
      : 'Новой версии нет.';
  } catch {
    status.textContent = 'Не удалось проверить версию. Можно открыть релизы вручную.';
  } finally {
    check.disabled = false;
  }
});
