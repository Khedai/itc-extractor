// Optional Vicidial call recording — one recording belongs to the application
// currently on screen, exactly like a captured signature.
//
// This module deliberately knows nothing about Vicidial credentials: it asks our
// own backend for the consultant's recordings and fetches the chosen MP3 through
// a signed link on that backend. Everything here sits OUTSIDE #formPage, so none
// of the chrome can be captured in the PDF — only the short status line in the
// form footer ("Call recording: attached / not provided") is part of the report.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const CONFIG = window.ITC_CONFIG || {};
  const REMEMBER_KEY = 'khusela-recording-consultant-v1';
  let selected = null;   // { blob, filename, row }
  let previewUrl = null;
  let rows = [];
  let busy = false;
  // One in-list player at a time, so pressing Play on a second call stops the
  // first. The blob is cached on the row, so attaching after a preview does not
  // download the same MP3 twice.
  let listAudio = null;
  let listAudioUrl = null;
  let playingRow = null;
  let loadingRow = null;

  function base() {
    return String(CONFIG.signatureApiBase || '').replace(/\/+$/, '');
  }
  function enabled() { return !!base(); }

  function setStatus(text, kind) {
    const el = $('recordingStatus');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'recording-status' + (kind ? ' ' + kind : '');
  }

  // The footer line is inside the form, so it is captured in the PDF and printout.
  // It is deliberately plain text: an MP3 cannot be played from a PDF, but the
  // office can see at a glance whether voice evidence was supplied.
  function note() {
    const el = $('recordingPdfNote');
    if (el) el.textContent = selected ? ('attached — ' + selected.filename) : 'not provided';
  }

  function remember(v) { try { localStorage.setItem(REMEMBER_KEY, v); } catch (e) {} }
  function remembered() { try { return localStorage.getItem(REMEMBER_KEY) || ''; } catch (e) { return ''; } }

  function clear() {
    stopListAudio();
    releasePreview();
    selected = null;
    rows = [];
    const list = $('recordingList');
    if (list) { list.innerHTML = ''; list.hidden = false; }
    const box = $('recordingSelected');
    if (box) box.hidden = true;
    const findBtn = $('btnFindRecordings');
    if (findBtn) findBtn.hidden = false;
    note();
  }

  // Frees the object URL and stops playback. The <audio> element lives inside the
  // selected card, so it always has to be emptied before the card is hidden.
  function releasePreview() {
    const preview = $('recordingPreview');
    if (preview) {
      try { preview.pause(); } catch (e) {}
      preview.removeAttribute('src');
    }
    if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch (e) {} }
    previewUrl = null;
    listenLabel(false);
  }

  function listenLabel(playing) {
    const btn = $('btnListenRecording');
    if (btn) btn.textContent = playing ? '❚❚ Pause' : '▶ Listen';
  }

  function toggleListen() {
    const preview = $('recordingPreview');
    if (!preview || !preview.src) return;
    if (preview.paused) {
      const playing = preview.play();
      if (playing && playing.catch) playing.catch(() => {});
    } else {
      preview.pause();
    }
  }

  function setPlayLabel(row, text) {
    if (row && row._playBtn) row._playBtn.textContent = text;
  }

  // Stops whatever result is previewing and puts its button back to Play. Called
  // before another starts, and whenever a call is attached or the list is reset.
  function stopListAudio() {
    if (listAudio) {
      try { listAudio.pause(); } catch (e) {}
      listAudio.removeAttribute('src');
    }
    if (listAudioUrl) { try { URL.revokeObjectURL(listAudioUrl); } catch (e) {} }
    listAudioUrl = null;
    if (playingRow) setPlayLabel(playingRow, '▶ Play');
    playingRow = null;
  }

  // Preview one result without attaching it. Only one plays at a time; a second
  // Play stops the first. Clicking the row itself is still what attaches it.
  async function toggleRowPlay(row) {
    if (!row || !row.audioUrl) return;
    if (playingRow === row && listAudio && !listAudio.paused) {
      listAudio.pause();
      setPlayLabel(row, '▶ Play');
      playingRow = null;
      return;
    }
    stopListAudio();
    if (loadingRow) return;
    const btn = row._playBtn;
    try {
      if (!row._blob) {
        loadingRow = row;
        if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
        const res = await fetch(row.audioUrl);
        if (!res.ok) throw new Error('the office server could not fetch it (HTTP ' + res.status + ')');
        const blob = await res.blob();
        if (!blob.size) throw new Error('the recording was empty');
        row._blob = blob;
      }
      if (!listAudio) listAudio = new Audio();
      listAudioUrl = URL.createObjectURL(row._blob);
      listAudio.src = listAudioUrl;
      listAudio.onended = () => { setPlayLabel(row, '▶ Play'); playingRow = null; };
      await listAudio.play();
      playingRow = row;
      setPlayLabel(row, '❚❚ Pause');
    } catch (e) {
      setPlayLabel(row, '▶ Play');
      setStatus('Could not play that recording: ' + (e && e.message ? e.message : 'unknown error') + '. You can still attach it or submit without one.', 'err');
    } finally {
      loadingRow = null;
      if (btn) btn.disabled = false;
      if (playingRow !== row) setPlayLabel(row, '▶ Play');
    }
  }

  // Keep the rows, but go back to the list so another call can be chosen. The
  // previously attached file is released first, so only one ever remains.
  function change() {
    stopListAudio();
    releasePreview();
    selected = null;
    const box = $('recordingSelected');
    if (box) box.hidden = true;
    const list = $('recordingList');
    if (list) list.hidden = false;
    const findBtn = $('btnFindRecordings');
    if (findBtn) findBtn.hidden = false;
    note();
    setStatus('Choose another recording from the list, or press Find recordings to search again.');
  }

  function select(row, blob) {
    stopListAudio();
    releasePreview();
    selected = { blob: blob, filename: row.filename || 'call-recording.mp3', row: row };
    previewUrl = URL.createObjectURL(blob);
    const box = $('recordingSelected');
    if (box) box.hidden = false;
    const name = $('recordingSelectedName');
    if (name) name.textContent = selected.filename + (row.start_time ? '  (' + row.start_time + ')' : '');
    const preview = $('recordingPreview');
    if (preview) preview.src = previewUrl;
    // Choosing one closes the list, so the chosen call is the only thing left on
    // screen, with Listen / Change / Remove right beside it.
    const list = $('recordingList');
    if (list) list.hidden = true;
    const findBtn = $('btnFindRecordings');
    if (findBtn) findBtn.hidden = true;
    note();
    setStatus('Recording attached to this application. It will be sent with the PDF.', 'ok');
  }

  function render() {
    const list = $('recordingList');
    if (!list) return;
    list.innerHTML = '';
    rows.forEach((row) => {
      // The row is a container, not one big button: Play/Pause previews the call
      // in place, while clicking the text attaches it and closes the rest.
      const item = document.createElement('div');
      item.className = 'recording-item';

      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'rec-play';
      play.textContent = '▶ Play';
      play.setAttribute('aria-label', 'Play or pause ' + (row.filename || row.start_time || 'this recording'));
      play.addEventListener('click', (e) => { e.stopPropagation(); toggleRowPlay(row); });
      item.appendChild(play);

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'rec-pick';
      pick.setAttribute('aria-label', 'Attach this recording: ' + (row.filename || row.start_time || ''));
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = (row.start_time || 'time unknown') +
        '  ·  lead ' + (row.lead_id || '?') +
        (row.duration ? '  ·  ' + row.duration + 's' : '') +
        '\n' + (row.filename || '');
      meta.style.whiteSpace = 'pre-line';
      pick.appendChild(meta);

      const cue = document.createElement('span');
      cue.className = 'pick';
      cue.textContent = 'Attach this recording →';
      pick.appendChild(cue);

      pick.addEventListener('click', () => choose(row));
      item.appendChild(pick);

      row._playBtn = play;
      list.appendChild(item);
    });
  }

  async function choose(row) {
    if (busy || !row.audioUrl) return;
    busy = true;
    setStatus(row._blob ? 'Attaching the recording…' : 'Downloading the recording…');
    try {
      let blob = row._blob;
      if (!blob) {
        const res = await fetch(row.audioUrl);
        if (!res.ok) throw new Error('the office server could not fetch it (HTTP ' + res.status + ')');
        blob = await res.blob();
        if (!blob.size) throw new Error('the recording was empty');
        row._blob = blob;
      }
      select(row, blob);
    } catch (e) {
      setStatus('Could not load that recording: ' + (e && e.message ? e.message : 'unknown error') + '. You can still submit without one.', 'err');
    } finally {
      busy = false;
    }
  }

  async function find() {
    if (busy) return;
    clear();
    const agent = String(($('recConsultant') && $('recConsultant').value) || '').trim();
    const date = String(($('recDate') && $('recDate').value) || '');
    if (!agent) { setStatus('Enter your Vicidial login first.', 'err'); return; }
    if (!date) { setStatus('Choose the call date first.', 'err'); return; }
    remember(agent);

    busy = true;
    setStatus('Looking up ' + agent + '\'s recordings for ' + date + '…');
    try {
      const url = base() + '/api/recordings?agent=' + encodeURIComponent(agent) + '&date=' + encodeURIComponent(date);
      const res = await fetch(url);
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok) {
        const msg = (data && data.error) || '';
        // The server's catch-all text ("could not complete that request") tells a
        // consultant nothing useful, so swap it for something they can act on.
        const vague = !msg || /could not complete that request/i.test(msg);
        throw new Error(vague
          ? 'the recording service is busy or unavailable right now. Try again in a moment'
          : msg);
      }
      rows = (data && data.rows) || [];
      render();
      setStatus(rows.length
        ? rows.length + ' recording(s) found. Press Play to check one, or click it to attach it.'
        : 'No recordings found for that login and date. Check the login and date, or submit without one.',
        rows.length ? 'ok' : '');
    } catch (e) {
      setStatus('Could not look up recordings: ' + (e && e.message ? e.message : 'unknown error') + '. You can still submit without one.', 'err');
    } finally {
      busy = false;
    }
  }

  function init() {
    const panel = $('recordingPanel');
    if (!panel) return;
    if (!enabled()) {
      // No office backend configured: the whole feature is hidden and the form
      // behaves exactly as it always has.
      panel.hidden = true;
      note();
      return;
    }
    panel.hidden = false;

    const options = $('recConsultantOptions');
    const people = Array.isArray(CONFIG.vicidialConsultants) ? CONFIG.vicidialConsultants : [];
    if (options) {
      people.forEach((p) => {
        const login = typeof p === 'string' ? p : (p && p.login);
        if (!login) return;
        const opt = document.createElement('option');
        opt.value = String(login);
        opt.label = (p && p.label) ? String(p.label) : String(login);
        options.appendChild(opt);
      });
    }

    const input = $('recConsultant');
    if (input) input.value = remembered();
    const dateEl = $('recDate');
    if (dateEl && !dateEl.value) dateEl.value = new Date().toISOString().split('T')[0];

    const findBtn = $('btnFindRecordings');
    if (findBtn) findBtn.addEventListener('click', find);
    const changeBtn = $('btnChangeRecording');
    if (changeBtn) changeBtn.addEventListener('click', change);
    const listenBtn = $('btnListenRecording');
    if (listenBtn) listenBtn.addEventListener('click', toggleListen);
    const preview = $('recordingPreview');
    if (preview) {
      preview.addEventListener('play', () => listenLabel(true));
      preview.addEventListener('pause', () => listenLabel(false));
      preview.addEventListener('ended', () => listenLabel(false));
    }
    const clearBtn = $('btnClearRecording');
    if (clearBtn) clearBtn.addEventListener('click', () => { clear(); setStatus('Recording removed. The email will say no call recording was attached.'); });
    if (input) input.addEventListener('change', remember);
    note();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // The attachment passed to js/email.js. null means "no recording", and the
  // office email will say so explicitly.
  window.ITCRecording = {
    init, find, change, clear, note, enabled,
    hasRecording: () => !!selected,
    getAttachment: () => selected ? { blob: selected.blob, filename: selected.filename } : null,
  };
})();
