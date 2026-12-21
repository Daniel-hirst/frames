/* Frames: UI and routing. */
(function () {
  'use strict';

  const DRAFT_KEY = 'frames.draft';
  const TOKEN_KEY = 'frames.token';
  const REPO_KEY = 'frames.repo';

  // Logger mode = a GitHub token is saved on this device. ?mode=readonly previews Damon's view.
  const token = () => localStorage.getItem(TOKEN_KEY) || '';
  const repo = () => localStorage.getItem(REPO_KEY) || guessRepo();
  const isLogger = !!token() && new URLSearchParams(location.search).get('mode') !== 'readonly';

  // On GitHub Pages the repo is in the URL: owner.github.io/repo/ -> owner/repo
  function guessRepo() {
    const owner = location.hostname.match(/^([^.]+)\.github\.io$/);
    const name = location.pathname.split('/')[1];
    return owner && name ? owner[1] + '/' + name : '';
  }
  const MAX_BREAK = 147;
  const MAX_SCORE = 147;   // foul points can push a frame higher in theory, never in practice here
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let data = { players: [{ id: 'dan', name: 'Dan' }, { id: 'damon', name: 'Damon' }], sessions: [] };
  let draft = null;
  let statsRange = 'all';
  const expanded = new Set();
  let charts = [];
  let current = null;

  const SCREENS = {
    session:  { eyebrow: () => 'Session', title: () => (draft.editingId ? 'Edit session' : 'New session') },
    stats:    { eyebrow: () => ({ all: 'All time', year: thisYear(), last10: 'Last 10 sessions' }[statsRange]), title: () => 'Stats' },
    charts:   { eyebrow: () => 'All time', title: () => 'Charts' },
    history:  { eyebrow: () => plural(data.sessions.length, 'session'), title: () => 'History' },
    settings: { eyebrow: () => (isLogger ? 'Only you see this' : 'Set up saving'), title: () => 'Settings' }
  };

  /* ---------- helpers ---------- */

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const ids = () => data.players.map((p) => p.id);
  const nameOf = (i) => data.players[i].name;
  const indexOf = (id) => ids().indexOf(id);

  function parseDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  // Built by hand: toLocaleDateString gives "Sat, 26 Sept" in some browsers.
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function shortDate(iso) {
    const d = parseDate(iso);
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3);
  }
  const longDate = (iso) => shortDate(iso) + ' ' + iso.slice(0, 4);
  const monthName = (iso) => MONTHS[parseDate(iso).getMonth()] + ' ' + iso.slice(0, 4);

  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  const thisYear = () => today().slice(0, 4);

  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }

  // Error toasts stay longer and can carry an action button (Retry).
  let toastTimer;
  function toast(msg, isError, action) {
    clearTimeout(toastTimer);
    $('#toast-text').text(msg);
    $('#toast-action').prop('hidden', !action).text(action ? action.label : '').off('click')
      .on('click', () => { $('#toast').removeClass('show'); action.fn(); });
    $('#toast').toggleClass('error', !!isError).addClass('show');
    toastTimer = setTimeout(() => $('#toast').removeClass('show'), isError ? 9000 : action || msg.length > 60 ? 6000 : 2500);
  }

  // Bootstrap modal in place of window.confirm. Resolves true on OK.
  // altLabel adds a third button under the other two; choosing it resolves 'alt'.
  function confirmDialog(title, body, okLabel, altLabel) {
    return new Promise((resolve) => {
      const el = document.getElementById('confirm-modal');
      const modal = bootstrap.Modal.getOrCreateInstance(el);
      let ok = false;
      $('#confirm-title').text(title);
      $('#confirm-body').text(body);
      $('#confirm-ok').text(okLabel).off('click').on('click', () => { ok = true; modal.hide(); });
      $('#confirm-alt').prop('hidden', !altLabel).text(altLabel || '').off('click').on('click', () => { ok = 'alt'; modal.hide(); });
      $(el).one('hidden.bs.modal', () => resolve(ok));
      modal.show();
    });
  }

  function emptyState() {
    return isLogger
      ? '<div class="card-f empty">No sessions yet. Log your first night on the <a href="#session">Session tab</a>.</div>'
      : '<div class="card-f empty">Nothing logged yet.</div>';
  }

  // "Dan: highest break 41" for each record a session broke. `set` is Stats.recordsSet(...).
  const RECORD_TEXT = {
    highestBreak: (r) => 'highest break ' + r.value,
    lowestScore: (r) => 'lowest frame score ' + r.value,
    lowestWin: (r) => 'lowest winning score ' + r.value,
    highestScore: (r) => 'highest frame score ' + r.value,
    biggestWin: (r) => 'biggest frame win +' + r.value,
    bestNight: (r) => 'best night ' + r.won + '–' + r.lost,
    longestStreak: (r) => 'longest win streak ' + r.value
  };
  const recordLines = (set, sessionId) =>
    (set[sessionId] || []).map((r) => nameOf(indexOf(r.player)) + ': ' + RECORD_TEXT[r.key](r.record));

  // 754 -> "12:34"; an hour or more -> "1:02:03".
  function clock(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    const pad2 = (x) => String(x).padStart(2, '0');
    return h ? h + ':' + pad2(m) + ':' + pad2(s) : m + ':' + pad2(s);
  }

  function frameRow(f, n, tag) {
    const w = indexOf(f.winner);
    const [a, b] = ids();
    const breaks = (f.breaks[a] || 0) + ' · ' + (f.breaks[b] || 0) +
      (f.duration ? ' · <i class="bi bi-stopwatch" aria-label="frame time"></i> ' + clock(f.duration) : '');
    // Frames logged before scores were recorded have no `score`; show their breaks instead.
    const right = f.score
      ? '<span class="frame-score">' + f.score[a] + ' – ' + f.score[b] + '</span><span class="frame-sub">breaks ' + breaks + '</span>'
      : '<span class="frame-sub">breaks ' + breaks + '</span>';
    return '<' + tag + ' class="frame-row" data-index="' + (n - 1) + '"' + (tag === 'button' ? ' type="button"' : '') + '>' +
      '<span class="frame-no">F' + n + '</span>' +
      '<span class="frame-who"><span class="dot p' + w + '"></span>' + esc(nameOf(w)) + ' won</span>' +
      '<span class="frame-right">' + right + '</span>' +
      '</' + tag + '>';
  }

  /* ---------- data ---------- */

  // Logger: read through the API so a fresh save shows at once; fall back to the published data.json.
  // Read-only: the published data.json (GitHub Pages can lag a minute or two). On failure keep what we had.
  // quiet: a background refresh. No toast or banner if it fails, since what's on screen is still fine.
  let lastLoad = 0;
  async function loadData(quiet) {
    lastLoad = Date.now();
    if (isLogger) {
      try {
        data = (await GitHub.load(repo(), token())).data;
        $('#load-error').prop('hidden', true);
        return;
      } catch (e) {
        if (!quiet) toast('Couldn’t read from GitHub: ' + e.message + ' Showing the published copy.', true);
      }
    }
    try {
      const res = await fetch('data.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      data = await res.json();
      $('#load-error').prop('hidden', true);
    } catch (e) {
      if (!quiet) $('#load-error').prop('hidden', false);
    }
  }

  // A home-screen app is often resumed, not relaunched: fetch the latest when it comes back.
  // Only `data` is replaced; the draft lives apart from it and is never touched.
  async function refreshOnReturn() {
    if (document.visibilityState !== 'visible') return;
    // Left open since another day with nothing entered: move to today, unless the date was picked by hand.
    if (!hasDraft() && !draft.datePicked && draft.date !== today()) { draft.date = today(); renderSession(); }
    if (saving || Date.now() - lastLoad < 30000) return;
    const before = JSON.stringify(data);
    await loadData(true);
    if (!saving && JSON.stringify(data) !== before) refreshAll();
  }

  function applyNames() {
    $('[data-name]').each(function () { $(this).text(nameOf(Number(this.dataset.name))); });
    $('.step-btn').each(function () {
      $(this).attr('aria-label', (this.dataset.d < 0 ? 'Lower ' : 'Raise ') + nameOf(Number(this.dataset.p)) + '’s best break');
    });
  }

  function refreshAll() {
    applyNames();
    renderSession();
    renderData();
  }

  // "Session 2026-10-17: Dan 3-2 Damon", using the names in the data being committed.
  function commitMessage(prefix, s, d) {
    const [a, b] = d.players;
    return prefix + ' ' + s.date + ': ' + a.name + ' ' + Stats.sessionScore(s, a.id) + '-' + Stats.sessionScore(s, b.id) + ' ' + b.name;
  }

  /* ---------- draft ---------- */

  function newDraft() {
    return { editingId: null, date: today(), frames: [], form: blankForm() };
  }
  function blankForm() {
    // pad: who is at the table and the break being tapped in. `base` is that player's best break before it started.
    // undo: snapshots of scores, breaks and pad before each pad tap. startedAt: when the frame timer was started.
    return { scores: ['', ''], breaks: [0, 0], editIndex: null, pad: { who: 0, trail: [], base: 0 }, undo: [], startedAt: null };
  }
  // A frame in progress (a score, a break, the timer, a pad tap) counts as a draft too, so a reload mid-frame loses nothing.
  const formStarted = (f) => !!f && !!f.scores && (f.scores[0] !== '' || f.scores[1] !== '' || f.breaks[0] > 0 || f.breaks[1] > 0 ||
    !!f.startedAt || !!(f.undo && f.undo.length));
  const isDraft = (d) => d.frames.length > 0 || !!d.editingId || formStarted(d.form);
  const hasDraft = () => isDraft(draft);

  // Editing an earlier frame parks the frame in progress in `form.parked`; leaving the edit puts it back.
  function setForm(form) {
    draft.form = form;
    if (document.activeElement) document.activeElement.blur();   // a focused box isn't re-rendered, so it would show the old form's value
  }
  const closeForm = () => setForm(draft.form.parked || blankForm());

  function loadDraft() {
    const d = readJSON(DRAFT_KEY);
    draft = d && isDraft(d) ? d : newDraft();
    draft.form = Object.assign(blankForm(), draft.form.scores ? draft.form : {});   // draft from an older version
  }

  // "4 frames and the frame in progress"
  function draftText() {
    const live = draft.form.editIndex === null ? draft.form : draft.form.parked;
    return [draft.frames.length ? plural(draft.frames.length, 'frame') : '', formStarted(live) ? 'the frame in progress' : '']
      .filter(Boolean).join(' and ');
  }

  function saveDraft() {
    if (hasDraft()) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  }

  function changed() {
    saveDraft();
    renderSession();
  }

  /* ---------- session screen ---------- */

  function renderSession() {
    const [a, b] = ids();
    const form = draft.form;
    const editing = form.editIndex !== null;

    $('#date-label').text(longDate(draft.date));
    $('#date-input').val(draft.date);
    $('#draft-label').prop('hidden', !hasDraft());

    $('#score-0').text(draft.frames.filter((f) => f.winner === a).length);
    $('#score-1').text(draft.frames.filter((f) => f.winner === b).length);

    $('#frames-wrap').prop('hidden', !draft.frames.length);
    $('#frame-list').html(draft.frames.map((f, i) => frameRow(f, i + 1, 'button')).join(''));
    if (editing) $('#frame-list .frame-row').eq(form.editIndex).addClass('selected');

    $('#form-title').text(editing ? 'Edit frame ' + (form.editIndex + 1) : 'Add frame ' + (draft.frames.length + 1));
    $('.score-input').each(function () {
      if (document.activeElement !== this) this.value = form.scores[this.dataset.p];
    });
    $('.break-input').each(function () {
      if (document.activeElement !== this) this.value = form.breaks[this.dataset.p];
    });
    const pad = form.pad;
    $('.who-btn').each(function () { $(this).attr('aria-pressed', String(Number(this.dataset.p) === pad.who)); });
    $('#pad-total').text(padTotal()).attr('class', 'big-num p' + pad.who);
    $('#pad-trail').html(pad.trail.length
      ? pad.trail.map((v) => '<i class="ball-' + v + '">' + v + '</i>').join('')
      : 'Tap balls as ' + esc(nameOf(pad.who)) + ' pots them');
    $('#pad-undo').prop('disabled', !form.undo.length);
    $('.foul-label').text('Foul by ' + nameOf(pad.who) + ', points to ' + nameOf(1 - pad.who));
    $('#frame-timer').prop('hidden', editing);
    $('#timer-start').text(form.startedAt ? 'Restart' : 'Start frame');
    tick();
    $('#add-frame').text(editing ? 'Save frame' : 'Add frame');
    $('#edit-actions').prop('hidden', !editing);
    $('#cancel-edit').text(form.parked ? 'Back to frame ' + (draft.frames.length + 1) : 'Cancel');
    updateFormState();

    const n = draft.frames.length;
    $('#confirm').text(saving ? 'Saving to GitHub…' : (draft.editingId ? 'Save session (' : 'Confirm session (') + plural(n, 'frame') + ')').prop('disabled', !n || saving);
    $('#screen-session').prop('inert', saving);
    $('#discard').text(draft.editingId ? 'Discard changes' : 'Discard draft').prop('hidden', !hasDraft());
    if (current === 'session') $('#title').text(SCREENS.session.title());
  }

  // Can the frame in the form be added? Both scores entered, not level, and no break above its player's score.
  function formState() {
    const { scores, breaks } = draft.form;
    if (scores[0] === '' || scores[1] === '') return { ok: false, hint: '' };
    const [a, b] = ids();
    const winner = Stats.winnerFromScore({ [a]: scores[0], [b]: scores[1] }, ids());
    if (!winner) return { ok: false, hint: 'Scores can’t be level.' };
    for (const i of [0, 1]) {
      if (breaks[i] > scores[i]) return { ok: false, winner, hint: nameOf(i) + '’s best break is higher than ' + nameOf(i) + '’s score.' };
    }
    return { ok: true, winner, hint: nameOf(indexOf(winner)) + ' wins this frame.' };
  }

  function updateFormState() {
    const state = formState();
    $('#add-frame').prop('disabled', !state.ok);
    $('#form-hint').text(state.hint);
    $('.score-input').each(function () {
      $(this).toggleClass('leading', !!state.winner && ids()[this.dataset.p] === state.winner);
    });
  }

  /* Live score pad: tap each ball as it is potted. It adds to that player's frame score and to the running break,
     which lifts their best break when it beats it. Fouls give points to the other player. Typing a score or a
     break by hand still works and wins: the pad only ever adds to what is in the boxes. */
  const padTotal = () => draft.form.pad.trail.reduce((t, v) => t + v, 0);
  function padEnd() {
    draft.form.pad.trail = [];
  }
  // Save the state before a pad tap so Undo can put it back. ponytail: whole-form snapshots, capped; tiny anyway.
  function padSnapshot() {
    const f = draft.form;
    f.undo.push(JSON.stringify({ scores: f.scores, breaks: f.breaks, pad: f.pad }));
    if (f.undo.length > 300) f.undo.shift();
  }
  // Add points to a player's frame score. An empty box counts as 0 and the other box becomes 0 too,
  // so a frame scored on the pad can be added without typing anything.
  function padScore(p, v) {
    const s = draft.form.scores;
    s[0] = s[0] === '' ? 0 : s[0];
    s[1] = s[1] === '' ? 0 : s[1];
    s[p] = Math.min(MAX_SCORE, s[p] + v);
  }
  // Typing over a score or a break by hand ends the pad's undo history: Undo would otherwise put the old value back.
  function padTakenOver() {
    padEnd();
    draft.form.undo = [];
  }

  /* Frame timer: started by hand, saved with the frame by Add frame. Counts from a timestamp, so a locked phone keeps time. */
  function tick() {
    const at = draft.form.startedAt;
    $('#timer-clock').text(at ? clock(Math.max(0, Math.round((Date.now() - at) / 1000))) : '–:––');
  }

  function clampBreak(v) {
    const n = parseInt(String(v).replace(/\D/g, ''), 10);
    return isNaN(n) ? 0 : Math.min(MAX_BREAK, Math.max(0, n));
  }

  // Put the frame in the form into the draft: a new frame, or the edited one. Returns its index.
  function commitForm() {
    const form = draft.form;
    const state = formState();
    const [a, b] = ids();
    const frame = {
      winner: state.winner,
      score: { [a]: form.scores[0], [b]: form.scores[1] },
      breaks: { [a]: form.breaks[0], [b]: form.breaks[1] }
    };
    // Seconds since Start frame. An edited frame keeps the time it was saved with.
    const duration = form.editIndex !== null ? draft.frames[form.editIndex].duration
      : form.startedAt ? Math.round((Date.now() - form.startedAt) / 1000) : 0;
    if (duration > 0) frame.duration = duration;
    let index;
    if (form.editIndex !== null) {
      index = form.editIndex;
      draft.frames[index] = frame;
    } else {
      index = draft.frames.push(frame) - 1;
    }
    closeForm();
    return index;
  }

  // Before a save: anything typed or tapped into the form but not yet in the frame list would be lost, so ask.
  // Resolves true once the form is settled, false to stay on the Session screen.
  async function settleForm() {
    for (;;) {
      const form = draft.form, i = form.editIndex, old = i === null ? null : draft.frames[i];
      const [a, b] = ids();
      const unsaved = old
        ? (old.score ? old.score[a] : '') !== form.scores[0] || (old.score ? old.score[b] : '') !== form.scores[1] ||
          (old.breaks[a] || 0) !== form.breaks[0] || (old.breaks[b] || 0) !== form.breaks[1]
        : formStarted(form);
      if (!unsaved && !old) return true;
      if (unsaved) {
        const name = 'frame ' + ((old ? i : draft.frames.length) + 1);
        const line = nameOf(0) + ' ' + (form.scores[0] || 0) + '–' + (form.scores[1] || 0) + ' ' + nameOf(1);
        const choice = formState().ok
          ? await confirmDialog(old ? 'Save your change to ' + name + '?' : 'Add ' + name + ' first?',
            line + (old ? ' is not saved yet.' : ' is filled in but not added to the session.'),
            old ? 'Save change' : 'Add frame', old ? 'Leave the change out' : 'Leave this frame out')
          : await confirmDialog((old ? 'Leave out your change to ' : 'Leave out ') + name + '?',
            line + '. It isn’t finished, so it can’t be saved.', 'Leave it out');
        if (!choice) return false;
        if (choice === true && formState().ok) { commitForm(); changed(); continue; }
      }
      closeForm();
      changed();
    }
  }

  function bindSession() {
    $('#date-input').on('change', function () {
      if (!this.value) return;
      draft.date = this.value;
      draft.datePicked = true;
      changed();
    });

    $('.score-input')
      .on('focus', function () { this.select(); })
      .on('input', function () {
        let digits = this.value.replace(/\D/g, '');
        if (Number(digits) > MAX_SCORE) digits = String(MAX_SCORE);
        if (digits !== this.value) this.value = digits;
        draft.form.scores[this.dataset.p] = digits === '' ? '' : Number(digits);
        padTakenOver();
        changed();
      })
      .on('blur', function () { this.value = draft.form.scores[this.dataset.p]; })
      .on('keydown', function (e) { if (e.key === 'Enter') this.blur(); });

    $('.ball-btn').on('click', function () {
      padSnapshot();
      const pad = draft.form.pad, v = Number(this.dataset.v);
      if (!pad.trail.length) pad.base = draft.form.breaks[pad.who];
      pad.trail.push(v);
      padScore(pad.who, v);
      draft.form.breaks[pad.who] = clampBreak(Math.max(pad.base, padTotal()));
      changed();
    });
    // A foul ends the break, gives the points to the other player, and they are at the table next.
    $('.foul-btn').on('click', function () {
      padSnapshot();
      const pad = draft.form.pad;
      padEnd();
      pad.who = 1 - pad.who;
      padScore(pad.who, Number(this.dataset.v));
      changed();
    });
    $('#pad-undo').on('click', function () {
      const last = draft.form.undo.pop();
      if (!last) return;
      Object.assign(draft.form, JSON.parse(last));
      changed();
    });
    // Ending a break (or a miss with nothing potted) hands the pad to the other player, who is at the table next.
    $('#pad-end').on('click', function () {
      padSnapshot();
      padEnd();
      draft.form.pad.who = 1 - draft.form.pad.who;
      changed();
    });
    $('.who-btn').on('click', function () {
      if (Number(this.dataset.p) === draft.form.pad.who) return;
      padSnapshot();
      padEnd();
      draft.form.pad.who = Number(this.dataset.p);
      changed();
    });

    $('#timer-start').on('click', async function () {
      if (draft.form.startedAt && !(await confirmDialog('Restart the timer?', 'The clock goes back to 0:00. The score stays.', 'Restart'))) return;
      draft.form.startedAt = Date.now();
      changed();
    });
    setInterval(() => { if (current === 'session' && draft.form.startedAt) tick(); }, 1000);

    // Setting a break by hand ends any break being tapped in.
    $('.step-btn').on('click', function () {
      padTakenOver();
      const p = this.dataset.p;
      draft.form.breaks[p] = clampBreak(draft.form.breaks[p] + Number(this.dataset.d));
      changed();
    });

    $('.break-input')
      .on('focus', function () { this.select(); })
      .on('input', function () {
        const digits = this.value.replace(/\D/g, '');
        if (digits !== this.value) this.value = digits;
        if (Number(digits) > MAX_BREAK) this.value = MAX_BREAK;
        padTakenOver();
        draft.form.breaks[this.dataset.p] = clampBreak(this.value);
        changed();
      })
      .on('blur', function () { this.value = draft.form.breaks[this.dataset.p]; })
      .on('keydown', function (e) { if (e.key === 'Enter') this.blur(); });

    $('#add-frame').on('click', function () {
      if (!formState().ok) return;
      const index = commitForm();
      changed();
      const row = $('#frame-list .frame-row').get(index);
      if (row) row.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    });

    $('#frame-list').on('click', '.frame-row', function () {
      const i = Number(this.dataset.index);
      const f = draft.frames[i];
      const [a, b] = ids();
      const scores = f.score ? [f.score[a], f.score[b]] : ['', ''];
      const live = draft.form.editIndex === null ? draft.form : draft.form.parked;
      setForm(Object.assign(blankForm(), { scores, breaks: [f.breaks[a] || 0, f.breaks[b] || 0], editIndex: i, parked: formStarted(live) ? live : null }));
      changed();
      document.getElementById('frame-form').scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
    });

    $('#remove-frame').on('click', function () {
      draft.frames.splice(draft.form.editIndex, 1);
      closeForm();
      changed();
    });

    $('#cancel-edit').on('click', function () {
      closeForm();
      changed();
    });

    $('#confirm').on('click', confirmSession);

    $('#discard').on('click', async function () {
      const editing = !!draft.editingId;
      const ok = await confirmDialog(
        editing ? 'Discard changes?' : 'Discard draft?',
        editing ? 'The saved session stays as it was.' : 'You’ll lose ' + draftText() + '.',
        'Discard');
      if (!ok) return;
      draft = newDraft();
      changed();
    });
  }

  function scoreLine(s) {
    const [a, b] = ids();
    return nameOf(0) + ' ' + Stats.sessionScore(s, a) + '–' + Stats.sessionScore(s, b) + ' ' + nameOf(1);
  }

  // The draft is only cleared once GitHub has the commit. Any failure leaves it untouched.
  let saving = false;
  async function confirmSession() {
    if (!draft.frames.length || saving || !(await settleForm())) return;
    const editing = !!draft.editingId;
    const session = { date: draft.date, frames: draft.frames };
    let saved;
    saving = true;
    renderSession();
    try {
      data = await GitHub.save(repo(), token(), (d) => {
        const r = Stats.upsertSession(d, session, draft.editingId);
        saved = r.session;
        return { data: r.data, message: commitMessage(editing ? 'Edit session' : 'Session', r.session, r.data) };
      });
    } catch (e) {
      toast(e.message + ' Your draft is kept.', true, { label: 'Retry', fn: confirmSession });
      return;
    } finally {
      saving = false;
      renderSession();
    }
    const broke = recordLines(Stats.recordsSet(data.sessions, ids()), saved.id);
    toast((editing ? 'Session updated: ' : 'Session saved: ') + scoreLine(saved) + (broke.length ? '. New record: ' + broke.join('; ') : ''));
    draft = newDraft();
    saveDraft();
    renderSession();
    expanded.clear();
    expanded.add(saved.id);
    renderData();
    location.hash = '#history';
  }

  /* ---------- history ---------- */

  function renderHistory() {
    if (!data.sessions.length) { $('#history-body').html(emptyState()); return; }
    const [a, b] = ids();
    let html = '';
    let month = null;
    const set = Stats.recordsSet(data.sessions, ids());
    for (const s of Stats.sortSessions(data.sessions).reverse()) {
      const broke = recordLines(set, s.id);
      const m = s.date.slice(0, 7);
      if (m !== month) {
        month = m;
        html += '<h2 class="month-head">' + monthName(s.date) + '</h2>';
      }
      const sa = Stats.sessionScore(s, a), sb = Stats.sessionScore(s, b);
      const open = expanded.has(s.id);
      html += '<div class="card-f hist-card" data-id="' + esc(s.id) + '">' +
        '<button type="button" class="hist-row" aria-expanded="' + open + '">' +
          '<span class="hist-main"><span class="hist-date d-block">' + shortDate(s.date) + '</span>' +
          '<span class="hist-sub d-block">Best break: ' + esc(nameOf(0)) + ' ' + Stats.sessionBestBreak(s, a) + ' · ' + esc(nameOf(1)) + ' ' + Stats.sessionBestBreak(s, b) +
            (broke.length ? ' · <i class="bi bi-trophy" role="img" aria-label="New record"></i>' : '') + '</span></span>' +
          '<span class="hist-score big-num" aria-label="' + esc(nameOf(0) + ' ' + sa + ', ' + nameOf(1) + ' ' + sb) + '">' +
            '<span class="p0">' + sa + '</span> – <span class="p1">' + sb + '</span></span>' +
          '<i class="bi bi-chevron-' + (open ? 'up' : 'down') + '" aria-hidden="true"></i>' +
        '</button>' +
        (open
          ? '<div class="hist-frames">' + s.frames.map((f, i) => frameRow(f, i + 1, 'div')).join('') +
            nightPoints(s) +
            (broke.length
              ? '<div class="hist-records"><span class="hist-points-label">New ' + (broke.length === 1 ? 'record' : 'records') + '</span>' +
                '<ul>' + broke.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul></div>'
              : '') +
            '<div class="hist-share"><button type="button" class="btn-f btn-raised" data-action="share">' +
              '<i class="bi bi-box-arrow-up" aria-hidden="true"></i> Share this night</button></div>' +
            '<div class="two-col hist-actions logger-only">' +
              '<button type="button" class="btn-f btn-outline" data-action="edit">Edit session</button>' +
              '<button type="button" class="btn-f btn-outline muted" data-action="delete">Delete</button>' +
            '</div></div>'
          : '') +
        '</div>';
    }
    $('#history-body').html(html);
    for (const s of data.sessions) if (expanded.has(s.id)) shareImage(s).catch(() => {});   // drawn ahead, see shareImage
  }

  // Points for the night, both players. Nothing for nights logged before frame scores existed.
  function nightPoints(s) {
    const p = Stats.points([s], ids());
    if (!p.frames) return '';
    const [x, y] = ids().map((id) => p.players[id].total);
    return '<div class="hist-points"><span class="hist-points-label">Points</span>' +
      '<span class="big-num" aria-label="' + esc(nameOf(0) + ' ' + x + ' points, ' + nameOf(1) + ' ' + y + ' points') + '">' +
      '<span class="p0">' + x + '</span> – <span class="p1">' + y + '</span></span></div>';
  }

  function bindHistory() {
    $('#history-body').on('click', '.hist-row', function () {
      const id = $(this).closest('.hist-card').data('id').toString();
      expanded.has(id) ? expanded.delete(id) : expanded.add(id);
      renderHistory();
    });

    $('#history-body').on('click', '[data-action="edit"]', async function () {
      const id = $(this).closest('.hist-card').data('id').toString();
      const s = data.sessions.find((x) => x.id === id);
      if (hasDraft() && draft.editingId !== id) {
        const what = draft.editingId ? 'unsaved changes to ' + shortDate(draft.date) : 'a draft with ' + draftText();
        const ok = await confirmDialog('Discard your draft?', 'You have ' + what + '. Discard it and edit this session instead?', 'Discard and edit');
        if (!ok) return;
      }
      if (draft.editingId !== id) {
        draft = { editingId: id, date: s.date, frames: JSON.parse(JSON.stringify(s.frames)), form: blankForm() };
        changed();
      }
      location.hash = '#session';
    });

    $('#history-body').on('click', '[data-action="delete"]', async function () {
      const id = $(this).closest('.hist-card').data('id').toString();
      const s = data.sessions.find((x) => x.id === id);
      const ok = await confirmDialog('Delete this session?', shortDate(s.date) + ', ' + scoreLine(s) + '.', 'Delete');
      if (!ok) return;
      const btn = $(this).prop('disabled', true).text('Deleting…');
      let gone = null;
      try {
        data = await GitHub.save(repo(), token(), (d) => {
          gone = d.sessions.find((x) => x.id === id) || null;
          return gone ? { data: Stats.removeSession(d, id), message: commitMessage('Delete session', gone, d) } : null;
        });
      } catch (e) {
        btn.prop('disabled', false).text('Delete');
        toast(e.message + ' Nothing was deleted.', true);
        return;
      }
      expanded.delete(id);
      if (draft.editingId === id) { draft = newDraft(); changed(); }
      renderData();
      if (gone) toast('Session deleted', false, { label: 'Undo', fn: () => restoreSession(gone) });
      else toast('Session deleted');
    });

    $('#history-body').on('click', '[data-action="share"]', function () {
      shareSession(String($(this).closest('.hist-card').data('id')));
    });
  }

  // Undo a delete: a new commit that puts the session back, so the history shows both.
  async function restoreSession(s) {
    let back;
    try {
      data = await GitHub.save(repo(), token(), (d) => {
        const next = Stats.restoreSession(d, s);
        back = next.sessions.find((x) => x.frames === s.frames);
        return { data: next, message: commitMessage('Restore session', s, d) };
      });
    } catch (e) {
      toast(e.message + ' The session is still deleted.', true, { label: 'Retry', fn: () => restoreSession(s) });
      return;
    }
    expanded.add(back.id);
    renderData();
    toast('Session restored');
  }

  /* ---------- share a night ---------- */

  // The picture is drawn when the night is opened, so tapping Share can open the share sheet straight away:
  // iOS refuses navigator.share if too much time has passed since the tap.
  const shareImages = new Map();   // session JSON + names -> Promise<Blob>
  function shareImage(s) {
    const records = recordLines(Stats.recordsSet(data.sessions, ids()), s.id);
    const key = JSON.stringify([s, data.players, records]);
    if (!shareImages.has(key)) {
      const [a, b] = ids();
      const css = getComputedStyle(document.documentElement);
      shareImages.set(key, ShareCard.render({
        date: longDate(s.date),
        records,
        names: [nameOf(0), nameOf(1)],
        colours: [css.getPropertyValue('--dan').trim(), css.getPropertyValue('--damon').trim()],
        score: [Stats.sessionScore(s, a), Stats.sessionScore(s, b)],
        best: [Stats.sessionBestBreak(s, a), Stats.sessionBestBreak(s, b)],
        points: (() => { const p = Stats.points([s], ids()); return p.frames ? [p.players[a].total, p.players[b].total] : null; })(),
        frames: s.frames.map((f) => ({
          winner: indexOf(f.winner),
          score: f.score ? [f.score[a], f.score[b]] : null,
          breaks: [f.breaks[a] || 0, f.breaks[b] || 0]
        }))
      }).catch((e) => { shareImages.delete(key); throw e; }));
    }
    return shareImages.get(key);
  }

  async function shareSession(id) {
    const s = data.sessions.find((x) => x.id === id);
    if (!s) return;
    let blob;
    try {
      blob = await shareImage(s);
    } catch (e) {
      toast('Couldn’t make the picture.', true);
      return;
    }
    const file = new File([blob], 'frames-' + s.id + '.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if (e.name === 'NotAllowedError') toast('Tap Share again.');   // the picture took too long; it's ready now
        else if (e.name !== 'AbortError') toast('Couldn’t share: ' + e.message, true);
      }
      return;
    }
    // No share sheet (desktop browsers): download the picture instead.
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- stats ---------- */

  function renderStats() {
    if (!data.sessions.length) { $('#stats-body').html(emptyState()); $('.segmented').prop('hidden', true); return; }
    $('.segmented').prop('hidden', false);
    $('.seg-btn').each(function () { $(this).attr('aria-pressed', String(this.dataset.range === statsRange)); });
    $('.seg-btn[data-range="year"]').text(thisYear());

    const opts = { all: null, year: { year: thisYear() }, last10: { last: 10 } }[statsRange];
    const nights = Stats.nights(data.sessions, ids(), opts);
    const [na, nb] = ids().map((id) => nights.players[id]);
    const r = Stats.summary(data.sessions, ids(), opts);
    const pts = Stats.points(data.sessions, ids(), opts);
    const rec = Stats.records(data.sessions, ids(), opts);
    const times = Stats.frameTimes(data.sessions, opts);
    const [pa, pb] = ids().map((id) => r.players[id]);
    const [ta, tb] = ids().map((id) => pts.players[id]);
    const num = (n) => n.toLocaleString('en-GB');
    const pct = (p) => Math.round(p.winRate * 100) + '%';
    const n0 = esc(nameOf(0)), n1 = esc(nameOf(1));

    const streakCard = (p, i) =>
      '<div class="card-f mb-0"><div class="card-title p' + i + '">' + esc(nameOf(i)) + '</div>' +
      '<div class="streak-row">Current streak <span class="big-num">' + p.currentStreak + '</span></div>' +
      '<div class="streak-row">Longest streak <span class="big-num">' + p.longestStreak + '</span></div>' +
      formRow([na, nb][i].form) + '</div>';

    // Last five nights, oldest first. The letters carry the result; the filled chip only echoes "W".
    const WORD = { W: 'won', L: 'lost', D: 'drawn' };
    function formRow(form) {
      if (!form.length) return '';
      return '<div class="form-label">Last ' + (form.length === 1 ? 'night' : form.length + ' nights') + '</div>' +
        '<div class="form-row" role="img" aria-label="' + form.map((r) => WORD[r]).join(', ') + '">' +
        form.map((r) => '<span' + (r === 'W' ? ' class="w"' : '') + '>' + r + '</span>').join('') + '</div>';
    }

    const row = (label, x, y) =>
      '<div class="tr"><span class="td-label">' + label + '</span><span class="big-num">' + x + '</span><span class="big-num">' + y + '</span></div>';

    $('#stats-body').html(
      '<div class="card-f">' +
        '<div class="card-head"><h2 class="card-title">Head to head</h2><span class="muted">' + plural(r.sessions, 'session') + ' · ' + plural(r.frames, 'frame') + '</span></div>' +
        '<div class="h2h-names"><span class="p0">' + n0 + '</span><span class="p1">' + n1 + '</span></div>' +
        '<div class="h2h-nums big-num"><span>' + pa.won + '</span><span>' + pb.won + '</span></div>' +
        '<div class="split-bar" aria-hidden="true"><div class="p0" style="flex:' + (pa.won || 0.0001) + '"></div><div class="p1" style="flex:' + (pb.won || 0.0001) + '"></div></div>' +
        '<div class="h2h-pct"><span>' + pct(pa) + ' win rate</span><span>' + pct(pb) + ' win rate</span></div>' +
        '<div class="nights-row" aria-label="' + esc('Nights won: ' + nameOf(0) + ' ' + na.won + ', ' + nameOf(1) + ' ' + nb.won + ', drawn ' + nights.drawn) + '">' +
          '<span class="big-num p0">' + na.won + '</span>' +
          '<span class="nights-mid">nights won' + (nights.drawn ? '<br>' + nights.drawn + ' drawn' : '') + '</span>' +
          '<span class="big-num p1">' + nb.won + '</span></div>' +
      '</div>' +
      '<div class="card-f stats-table">' +
        '<div class="tr"><span>Totals</span><span class="p0">' + n0 + '</span><span class="p1">' + n1 + '</span></div>' +
        row('Frames won', pa.won, pb.won) +
        row('Points', num(ta.total), num(tb.total)) +
        row('Points per frame', ta.avgPerFrame.toFixed(1), tb.avgPerFrame.toFixed(1)) +
        '<div class="tr tr-total"><span class="td-label">Total frames played</span><span class="big-num">' + num(r.frames) + '</span></div>' +
        '<div class="tr tr-total"><span class="td-label">Total points scored</span><span class="big-num">' + num(ta.total + tb.total) + '</span></div>' +
      '</div>' +
      '<div class="two-col">' + streakCard(pa, 0) + streakCard(pb, 1) + '</div>' +
      '<div class="card-f stats-table">' +
        '<div class="tr"><span>Breaks</span><span class="p0">' + n0 + '</span><span class="p1">' + n1 + '</span></div>' +
        row('Highest break', pa.highestBreak, pb.highestBreak) +
        row('15+ breaks', pa.breaks15, pb.breaks15) +
        row('10+ breaks', pa.breaks10, pb.breaks10) +
        row('Average break', pa.avgBreak.toFixed(1), pb.avgBreak.toFixed(1)) +
      '</div>' +
      recordsCard(rec) +
      timesCard(times) +
      '<div class="stat-line">Average frames per session <span class="big-num">' + r.avgFramesPerSession.toFixed(1) + '</span></div>'
    );
  }

  // "10 Oct"
  const dayMonth = (iso) => parseDate(iso).getDate() + ' ' + MONTHS[parseDate(iso).getMonth()].slice(0, 3);

  // Each player's records, with when they were set. Tapping one opens that night in History.
  function recordsCard(rec) {
    const [a, b] = ids();
    const cell = (x, value) => (x
      ? '<button type="button" class="rec-cell" data-session="' + esc(x.sessionId || x.from.sessionId) + '">' +
          '<span class="big-num">' + value + '</span>' +
          '<span class="rec-date">' + (x.from
            ? dayMonth(x.from.date) + (x.from.date !== x.to.date ? ' – ' + dayMonth(x.to.date) : '')
            : dayMonth(x.date)) + '</span></button>'
      : '<span class="big-num muted">–</span>');
    const row = (label, key, fmt) =>
      '<div class="tr"><span class="td-label">' + label + '</span>' +
      cell(rec[a][key], rec[a][key] && fmt(rec[a][key])) + cell(rec[b][key], rec[b][key] && fmt(rec[b][key])) + '</div>';
    const value = (x) => x.value;
    return '<div class="card-f stats-table records">' +
      '<div class="tr"><span>Records</span><span class="p0">' + esc(nameOf(0)) + '</span><span class="p1">' + esc(nameOf(1)) + '</span></div>' +
      row('Highest break', 'highestBreak', value) +
      row('Highest frame score', 'highestScore', value) +
      row('Biggest frame win', 'biggestWin', (x) => '+' + x.value) +
      row('Best night', 'bestNight', (x) => x.won + '–' + x.lost) +
      row('Longest win streak', 'longestStreak', value) +
      row('Lowest frame score', 'lowestScore', value) +
      row('Lowest winning score', 'lowestWin', value) +
    '</div>';
  }

  // Quickest, longest and average frame. Only frames timed on the Session screen count; hidden until there is one.
  function timesCard(t) {
    if (!t.frames) return '';
    const cell = (x) =>
      '<button type="button" class="rec-cell" data-session="' + esc(x.sessionId) + '">' +
        '<span class="big-num">' + clock(x.value) + '</span>' +
        '<span class="rec-date">' + dayMonth(x.date) + ', frame ' + x.frame + '</span></button>';
    return '<div class="card-f stats-table times">' +
      '<div class="tr"><span>Frame times</span><span class="muted">' + plural(t.frames, 'timed frame') + '</span></div>' +
      '<div class="tr"><span class="td-label">Quickest frame</span>' + cell(t.quickest) + '</div>' +
      '<div class="tr"><span class="td-label">Longest frame</span>' + cell(t.longest) + '</div>' +
      '<div class="tr"><span class="td-label">Average frame</span><span class="big-num">' + clock(t.average) + '</span></div>' +
    '</div>';
  }

  // Open a session in History, expanded and scrolled to.
  let scrollToSession = null;
  function showSession(id) {
    expanded.add(id);
    renderHistory();
    scrollToSession = id;
    location.hash = '#history';
  }

  /* ---------- charts ---------- */

  function renderCharts() {
    charts.forEach((c) => c.destroy());
    charts = [];
    if (!data.sessions.length) { $('#charts-body').html(emptyState()); return; }

    const sorted = Stats.sortSessions(data.sessions);
    const number = Object.fromEntries(sorted.map((s, i) => [s.id, i + 1]));
    const rolling = Stats.rollingAvgBreak(sorted, ids(), 5);
    const [pa, pb] = ids();
    const lead = Stats.cumulativeWins(sorted, ids()).map((r) => ({ id: r.id, lead: r[pa] - r[pb] }));   // above 0 = player 1 ahead
    const leadText = (v) => (v === 0 ? 'Level' : nameOf(v > 0 ? 0 : 1) + ' leads by ' + plural(Math.abs(v), 'frame'));
    const best = Stats.sessionBestBreaks(sorted, ids(), 8);
    const lastOf = (rows, id) => rows[rows.length - 1][id];
    const legend = (vals) => '<div class="legend">' + [0, 1].map((i) =>
      '<span><span class="dot p' + i + '"></span>' + esc(nameOf(i)) + (vals ? ' ' + vals[i] : '') + '</span>').join('') + '</div>';
    const card = (title, sub, vals, id) =>
      '<div class="card-f"><div class="card-head"><h2 class="card-title">' + title + '</h2><span class="muted">' + sub + '</span></div>' +
      legend(vals) + '<div class="chart-box"><canvas id="' + id + '" role="img" aria-label="' + title + '"></canvas></div></div>';

    $('#charts-body').html(
      card('Average break', 'last 5 sessions', ids().map((id) => lastOf(rolling, id).toFixed(1)), 'chart-rolling') +
      card('Who’s ahead', esc(leadText(lead[lead.length - 1].lead)), ['above the line', 'below it'], 'chart-lead') +
      card('Best break per session', 'last 8 sessions', null, 'chart-best')
    );

    const css = getComputedStyle(document.documentElement);
    const colours = [css.getPropertyValue('--dan').trim(), css.getPropertyValue('--damon').trim()];
    const muted = css.getPropertyValue('--muted').trim();
    const line = css.getPropertyValue('--line').trim();
    const cardBg = css.getPropertyValue('--card').trim();
    Chart.defaults.font.family = 'Barlow, sans-serif';
    Chart.defaults.color = muted;

    const options = (labels) => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: reduceMotion ? false : { duration: 400 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: '#0A261D', borderColor: line, borderWidth: 1, padding: 10, boxPadding: 4, usePointStyle: true }
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: line },
          ticks: { autoSkip: false, maxRotation: 0, callback: (v, i) => (i === 0 || i === labels.length - 1 ? labels[i] : '') }
        },
        y: {
          beginAtZero: true,
          grid: { color: line, drawTicks: false },
          border: { display: false, dash: [4, 4] },
          ticks: { maxTicksLimit: 4, padding: 8, precision: 0 }
        }
      }
    });

    const lineChart = (id, rows) => {
      const labels = rows.map((r) => 'Session ' + number[r.id]);
      return new Chart(document.getElementById(id), {
        type: 'line',
        data: {
          labels,
          datasets: ids().map((pid, i) => ({
            label: nameOf(i),
            data: rows.map((r) => r[pid]),
            borderColor: colours[i],
            backgroundColor: colours[i],
            borderWidth: 2,
            cubicInterpolationMode: 'monotone',
            pointRadius: (ctx) => (ctx.dataIndex === rows.length - 1 ? 4 : 0),
            pointHoverRadius: 5,
            pointBorderColor: cardBg,
            pointBorderWidth: 2,
            pointHitRadius: 12
          }))
        },
        options: options(labels)
      });
    };

    charts.push(lineChart('chart-rolling', rolling));

    // One line: frames ahead. Player 1's colour above zero, player 2's below; the tooltip names who leads.
    const leadLabels = lead.map((r) => 'Session ' + number[r.id]);
    const leadMax = Math.max(2, ...lead.map((r) => Math.abs(r.lead))) + 1;   // one frame of headroom so the line never touches the edge
    const leadOptions = options(leadLabels);
    leadOptions.scales.y = Object.assign({}, leadOptions.scales.y, {
      min: -leadMax, max: leadMax,
      ticks: Object.assign({}, leadOptions.scales.y.ticks, { callback: (v) => Math.abs(v) })
    });
    leadOptions.plugins.tooltip = Object.assign({}, leadOptions.plugins.tooltip, {
      displayColors: false,
      callbacks: { label: (ctx) => leadText(ctx.parsed.y) }
    });
    const side = (y) => colours[y >= 0 ? 0 : 1];
    charts.push(new Chart(document.getElementById('chart-lead'), {
      type: 'line',
      data: {
        labels: leadLabels,
        datasets: [{
          label: 'Frames ahead',
          data: lead.map((r) => r.lead),
          borderWidth: 2,
          borderColor: side(lead[lead.length - 1].lead),
          segment: { borderColor: (ctx) => side(ctx.p0.parsed.y + ctx.p1.parsed.y) },
          fill: { target: 'origin', above: colours[0] + '40', below: colours[1] + '40' },
          cubicInterpolationMode: 'monotone',
          pointRadius: (ctx) => (ctx.dataIndex === lead.length - 1 ? 4 : 0),
          pointBackgroundColor: (ctx) => side(ctx.parsed ? ctx.parsed.y : 0),
          pointHoverRadius: 5,
          pointBorderColor: cardBg,
          pointBorderWidth: 2,
          pointHitRadius: 12
        }]
      },
      options: leadOptions
    }));

    const bestLabels = best.map((r) => 'Session ' + number[r.id]);
    charts.push(new Chart(document.getElementById('chart-best'), {
      type: 'bar',
      data: {
        labels: bestLabels,
        datasets: ids().map((pid, i) => ({
          label: nameOf(i),
          data: best.map((r) => r[pid]),
          backgroundColor: colours[i],
          borderRadius: 4,
          categoryPercentage: 0.7,
          barPercentage: 0.9
        }))
      },
      options: options(bestLabels)
    }));
  }

  /* ---------- settings ---------- */

  function setStatus(state, text) {
    $('#gh-status').attr('data-state', state);
    $('#gh-status-text').text(text);
  }

  const STATUS_TEXT = { auth: 'Bad token', forbidden: 'No write access', notfound: 'Repo not found', offline: 'Offline', conflict: 'Conflict', other: 'GitHub error' };

  async function checkConnection(r, t) {
    if (!t) { setStatus('none', 'Not connected'); return false; }
    setStatus('checking', 'Checking…');
    try {
      await GitHub.load(r, t);
      setStatus('ok', 'Connected');
      return true;
    } catch (e) {
      setStatus('error', STATUS_TEXT[e.kind] || 'Error');
      return e;
    }
  }

  function renderSettings() {
    $('#name-0').val(nameOf(0));
    $('#name-1').val(nameOf(1));
    $('#repo').val(repo());
    $('#token').val(token()).attr('type', 'password');
    $('#token-show').text('Show').attr('aria-pressed', 'false');
    checkConnection(repo(), token());
  }

  async function saveSettings() {
    const newRepo = $('#repo').val().trim();
    const newToken = $('#token').val().trim();
    const names = [$('#name-0').val().trim(), $('#name-1').val().trim()];
    const namesChanged = names.some((n, i) => n !== nameOf(i));
    if (names.some((n) => !n)) { toast('Both players need a name.', true); return; }
    if (newToken && !/^[\w.-]+\/[\w.-]+$/.test(newRepo)) { toast('Repository should look like owner/repo.', true); return; }
    if (namesChanged && !newToken) { toast('Names are saved to GitHub, so they need the access token.', true); return; }

    const btn = $('#save-settings').prop('disabled', true).text('Saving…');
    const done = () => btn.prop('disabled', false).text('Save settings');
    if (newToken) {
      const result = await checkConnection(newRepo, newToken);
      if (result !== true) { toast(result.message + ' Settings not saved.', true); done(); return; }
    }
    if (namesChanged) {
      try {
        data = await GitHub.save(newRepo, newToken, (d) => ({
          data: Object.assign({}, d, { players: d.players.map((p, i) => Object.assign({}, p, { name: names[i] })) }),
          message: 'Rename players: ' + names.join(' and ')
        }));
      } catch (e) {
        toast(e.message + ' Names not saved.', true); done(); return;
      }
    }

    newToken ? localStorage.setItem(TOKEN_KEY, newToken) : localStorage.removeItem(TOKEN_KEY);
    newRepo && newRepo !== guessRepo() ? localStorage.setItem(REPO_KEY, newRepo) : localStorage.removeItem(REPO_KEY);
    done();

    // Adding or removing the token switches mode: reload into it (the draft is in localStorage).
    if (!!newToken !== isLogger) {
      history.replaceState(null, '', location.pathname + (newToken ? '#session' : '#stats'));
      location.reload();
      return;
    }
    refreshAll();
    toast('Settings saved');
  }

  function bindSettings() {
    $('#token-show').on('click', function () {
      const show = $('#token').attr('type') === 'password';
      $('#token').attr('type', show ? 'text' : 'password');
      $(this).text(show ? 'Hide' : 'Show').attr('aria-pressed', String(show));
    });
    $('#save-settings').on('click', saveSettings);
    $('#copy-link').on('click', async function () {
      const url = location.origin + location.pathname;
      try {
        await navigator.clipboard.writeText(url);
        toast('Link copied: ' + url);
      } catch (e) {
        toast('Couldn’t copy. The link is ' + url, true);
      }
    });
    $('#download').on('click', function () {
      const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'data.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('#retry-load').on('click', () => loadData().then(refreshAll));
  }


  /* ---------- routing ---------- */

  function renderData() {
    renderHistory();
    renderStats();
    if (current === 'charts') renderCharts();
    if (current) $('#eyebrow').text(SCREENS[current].eyebrow());
  }

  let lastTab = isLogger ? 'session' : 'stats';

  function route() {
    let name = location.hash.slice(1);
    // Settings is reachable in both modes (the cog is always shown), so a token can be added on a new device or home-screen app.
    if (!SCREENS[name] || (name === 'session' && !isLogger)) {
      name = isLogger ? 'session' : 'stats';
      history.replaceState(null, '', '#' + name);
    }
    if (name !== 'settings') lastTab = name;
    current = name;

    $('.screen').attr('hidden', true);
    $('#screen-' + name).removeAttr('hidden');
    $('#eyebrow').text(SCREENS[name].eyebrow());
    $('#title').text(SCREENS[name].title());
    $('.tab').removeClass('active').removeAttr('aria-current');
    $('.tab[data-route="' + name + '"]').addClass('active').attr('aria-current', 'page');

    const onSettings = name === 'settings';
    $('#settings-btn').toggleClass('d-none', onSettings);
    $('#close-btn').toggleClass('d-none', !onSettings).attr('href', '#' + lastTab);
    if (name === 'charts') renderCharts();
    if (name === 'settings') renderSettings();
    window.scrollTo(0, 0);
    if (name === 'history' && scrollToSession) {
      const card = $('#history-body .hist-card').filter((i, el) => String($(el).data('id')) === scrollToSession).get(0);
      if (card) card.scrollIntoView({ block: 'center' });
    }
    scrollToSession = null;
  }

  $(function () {
    $('body').toggleClass('readonly', !isLogger);
    localStorage.removeItem('frames.localData');   // practice copy from before GitHub saving existed
    loadDraft();
    applyNames();
    bindSession();
    bindHistory();
    bindSettings();
    $('.seg-btn').on('click', function () {
      statsRange = this.dataset.range;
      renderStats();
      $('#eyebrow').text(SCREENS.stats.eyebrow());
    });
    $('#stats-body').on('click', '[data-session]', function () { showSession(String(this.dataset.session)); });
    renderSession();
    $(window).on('hashchange', route);
    route();
    document.addEventListener('visibilitychange', refreshOnReturn);
    loadData().then(() => {
      refreshAll();
      if (current === 'settings') renderSettings();
    });
  });
})();
