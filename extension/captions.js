'use strict';

globalThis.ViewCaptions = function ViewCaptions({video, output, signal, player, onState}) {
  const view = video.ownerDocument.defaultView;
  // A supplied player is captured before adoption of the media element by PiP.
  player = player || video.closest('#movie_player');
  const sourceBoxSelector = '#ytp-caption-window-container, .ytp-caption-window-container';
  const segmentSelector = '.ytp-caption-segment';
  const branchSelector = sourceBoxSelector + ', .caption-window, ' + segmentSelector;
  const list = video.textTracks;
  let attached = new Set();
  let selectedTrack;
  let sourceBox;
  let captionsOn = false;
  let temporarilyEnabledButton;
  let observeCaptions = false;
  let queued = false;
  let stopped = false;
  let lastText = '';
  let lastHidden;
  let lastState;
  const options = {signal};
  function captionButton() {
    return player?.querySelector('button.ytp-subtitles-button[aria-pressed]:not([disabled]):not([aria-disabled="true"])');
  }
  function isCaptionTrack(track) {
    return track.kind === 'captions' || track.kind === 'subtitles';
  }
  function activeTrack() {
    const tracks = Array.from(list || []).filter(isCaptionTrack);
    return tracks.find(track => track.mode === 'showing') ||
      tracks.find(track => track === selectedTrack && track.mode === 'hidden') ||
      tracks.find(track => track.mode === 'hidden');
  }
  function render(text) {
    const hidden = !text;
    if (text !== lastText) {
      output.textContent = text;
      lastText = text;
    }
    if (lastHidden !== hidden) {
      output.hidden = hidden;
      lastHidden = hidden;
    }
    const state = [isEnabled(), isAvailable(), !hidden];
    const key = state.join(':');
    if (lastState !== key) {
      lastState = key;
      onState?.(...state);
    }
  }
  function plain(value) {
    return String(value || '').slice(0, 1000).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  }
  function cueText(cue) {
    try {
      // WebVTT markup is parsed into an inert fragment; never insert it.
      if (typeof cue.getCueAsHTML === 'function') return plain(cue.getCueAsHTML().textContent);
    } catch {}
    return plain(cue.text);
  }
  function siteText() {
    if (!player) return '';
    // A decorative caption node may be retained after the player disables CC.
    if (captionButton()?.getAttribute('aria-pressed') === 'false') return '';
    const out = [];
    const scope = sourceBox || player;
    const windows = scope.querySelectorAll('.caption-window');
    const groups = windows.length ? Array.from(windows).slice(0, 5) : [scope];
    for (const group of groups) {
      const row = Array.from(group.querySelectorAll(segmentSelector))
        .slice(0, 20).map(node => node.textContent).join(' ');
      if (row.trim()) out.push(plain(row));
    }
    return out.join('\n');
  }
  function isEnabled() {
    const button = captionButton();
    return !stopped && captionsOn && (button
      ? button.getAttribute('aria-pressed') === 'true'
      : !!activeTrack() || !!sourceBox?.querySelector(segmentSelector) || !!lastText);
  }
  function isAvailable() {
    return !stopped && (!!captionButton() || !!sourceBox?.querySelector(segmentSelector) ||
      Array.from(list || []).some(isCaptionTrack) || !!lastText);
  }
  function refresh() {
    if (stopped || signal?.aborted || !captionsOn) { render(''); return; }
    const cues = Array.from(activeTrack()?.activeCues || []).slice(0, 8);
    render((siteText() || cues.map(cueText).filter(Boolean).join('\n')).slice(0, 1000));
  }
  function schedule() {
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(() => { queued = false; if (!stopped) refresh(); });
  }
  function wireTracks() {
    const tracks = new Set(captionsOn ? Array.from(list || []).filter(isCaptionTrack) : []);
    for (const track of attached) {
      if (!tracks.has(track)) track.removeEventListener('cuechange', schedule);
    }
    for (const track of tracks) {
      if (!attached.has(track)) track.addEventListener('cuechange', schedule, options);
    }
    attached = tracks;
    schedule();
  }
  function isCaptionBranch(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !!el && (el.matches(branchSelector) || !!el.querySelector?.(branchSelector));
  }
  const observer = player && new view.MutationObserver(records => {
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (record.type === 'attributes') {
        if (target?.matches('button.ytp-subtitles-button') || target?.closest(branchSelector)) {schedule(); break;}
      } else if (target?.closest(branchSelector) ||
        Array.from(record.addedNodes).some(isCaptionBranch) ||
        Array.from(record.removedNodes).some(isCaptionBranch)) {
        sourceBox = player.querySelector(sourceBoxSelector);
        schedule(); break;
      }
    }
  });
  function setWatching(enabled) {
    if (observeCaptions !== enabled) {
      observeCaptions = enabled;
      if (enabled && player) observer.observe(player, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['aria-pressed', 'aria-hidden', 'aria-disabled', 'disabled']
      });
      else observer?.disconnect();
    }
    sourceBox = enabled ? player?.querySelector(sourceBoxSelector) : undefined;
    wireTracks();
  }
  function releaseTemporaryTrack() {
    const button = temporarilyEnabledButton;
    temporarilyEnabledButton = undefined;
    if (button && button === captionButton() && button.getAttribute('aria-pressed') === 'true') button.click();
    if (selectedTrack?.mode === 'hidden') selectedTrack.mode = 'disabled';
    selectedTrack = undefined;
  }
  function keepSourceChoice(event) {
    if (!event.isTrusted || !temporarilyEnabledButton) return;
    if ((event.type === 'keydown' && !event.altKey && !event.ctrlKey && !event.metaKey && event.key?.toLowerCase() === 'c') ||
        (event.type === 'click' && event.target?.closest?.('.ytp-subtitles-button, .ytp-settings-button, .ytp-panel-menu'))) {
      // The user explicitly changed the source player. It is no longer ours to restore.
      temporarilyEnabledButton = undefined;
    }
  }
  function toggle() {
    if (stopped) return false;
    captionsOn = !captionsOn;
    if (captionsOn) {
      const button = captionButton();
      const availableTrack = Array.from(list || []).find(isCaptionTrack);
      if (button?.getAttribute('aria-pressed') === 'false') {
        // Never change page settings on initial open. A click inside View may
        // temporarily select the source player's current subtitle language.
        temporarilyEnabledButton = button;
        button.click();
      } else if (!activeTrack() && availableTrack?.mode === 'disabled') {
        availableTrack.mode = 'hidden';
        selectedTrack = availableTrack;
      }
    } else releaseTemporaryTrack();
    setWatching(captionsOn);
    refresh();
    return captionsOn;
  }
  function dispose() {
    stopped = true;
    captionsOn = false;
    setWatching(false);
    releaseTemporaryTrack();
    render('');
  }
  // With the abort scope the helper survives no longer than its PiP window.
  if (!signal?.aborted) {
    const sourceDoc = video.ownerDocument;
    player?.addEventListener('click', keepSourceChoice, {capture: true, signal});
    if (player) sourceDoc.addEventListener('keydown', keepSourceChoice, {capture: true, signal});
    for (const type of ['addtrack', 'removetrack', 'change']) list?.addEventListener(type, wireTracks, options);
    for (const type of ['seeked', 'loadedmetadata', 'emptied']) video.addEventListener(type, schedule, options);
    signal?.addEventListener('abort', dispose, {once: true});
  } else stopped = true;
  refresh();
  return {
    toggle,
    refresh,
    get enabled() { return isEnabled(); },
    get available() { return isAvailable(); }
  };
};
