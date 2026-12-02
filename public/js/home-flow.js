// The signed-in home: loads your answers and connections, computes pair scores and rankings,
// and drives every screen in screens.js. Pure logic lives in the modules it imports.
import { QUESTIONS } from './questions.js';
import { FRIEND_QUESTIONS } from './friend-questions.js';
import { currentUid } from './supabase.js';
import { renderHome, renderProfileEditor, renderPairDetail, renderPsychology, renderCompareSheet } from './screens.js';
import { renderDashboard as renderResults } from './dashboard.js';
import { loadMyProfileAnswers, saveMyProfileAnswers, acceptInvite, previewInvite, setSharing, getConnectionAnswers,
  computePair, buildRankings } from './connections.js';
import { codeFromText, createInviteWithMessage, cancelInvite, setNickname, listConnectionsV2,
  saveSnapshot, listSnapshots, listNotifications, markAllNotificationsRead, deleteMyData, downloadMyData } from './features.js';
import { computeReport } from './psychology.js';
import { computeFriendshipReport } from './friend-psychology.js';
import { buildInsights } from './insights.js';
import { strongestAndWeakest, trendFromSnapshots, talkFirst, shareCard } from './results.js';
import { attachmentGuide, patternExercise, reflectionPrompt, personalPatterns, GLOSSARY } from './psych-depth.js';
import { navSet, navRoot } from './nav.js';
import { SELF_QUESTIONS, SELF_DIMENSIONS } from './self-questions.js';
import { renderSelfEditor, renderSelfReport } from './self-screens.js';
import { selfProfile, compareSelf } from './self-profile.js';
import { renderWellbeingEditor, renderWellbeingView } from './wellbeing-screens.js';
import { wellbeingSummary } from './wellbeing-profile.js';
import { mountTabbar, setTabbar, renderTogether, renderQuestions, renderMemories, presenceShared, paintPresence } from './shell.js';
import { syncPresence, setSharePresence, isOnline } from './presence.js';
import { renderPlay, render18Gate, renderRound } from './games/games-screens.js';
import { GAMES } from './games/games.js';
import { confirmAdult, startGameRound, getGameRound, answerGameCard, endGameRound, listOpenRounds, listRecentRounds, getGameConsent, watchGame, unwatchGame, announceChanged, syncInvites, sendInvite } from './games/games-api.js';

const BANK_QUESTIONS = { couple: QUESTIONS, friendship: FRIEND_QUESTIONS };

let ctx = null;     // { el, profile, uid, onLegacyJoin, onLegacyDashboard, onSignOut }
let cache = null;   // last loaded data

const scored = (bank) => BANK_QUESTIONS[bank].filter((q) => q.type !== 'text');
function bankStatus(answers, bank) {
  if (!answers) return 'empty';
  const list = scored(bank);
  const n = list.filter((q) => answers[q.id] !== undefined).length;
  if (n === 0) return 'empty';
  return n >= list.length ? 'done' : 'partial';
}

// Loads everything the home needs in one pass.
async function load() {
  const uid = currentUid();
  const mine = await loadMyProfileAnswers(uid);
  const conns = await listConnectionsV2();
  // Listen for game invitations from every accepted partner, wherever the person is in the app.
  syncInvites(conns.filter((c) => c.accepted), (payload, connId) => showInviteDialog(payload, connId));
  const entries = [];
  const pairs = {};   // connection id -> { couple: {mine, theirs}, friendship: {mine, theirs} }
  for (const c of conns) {
    const ready = c.accepted && c.myShare && c.partnerShare;
    if (!ready) continue;
    const couple = await getConnectionAnswers(c.id, 'couple');
    const friendship = await getConnectionAnswers(c.id, 'friendship');
    pairs[c.id] = { couple, friendship };
    const pair = computePair(
      { couple: mine.couple, friendship: mine.friendship },
      { couple: couple?.theirs ?? null, friendship: friendship?.theirs ?? null },
      { myGender: ctx.profile.gender, partnerGender: c.partnerGender },
    );
    entries.push({ id: c.id, partnerName: c.partnerName, partnerGender: c.partnerGender, myGender: ctx.profile.gender, pair });
  }
  const rankings = buildRankings(entries);
  let notifications = [];
  try { notifications = await listNotifications(); } catch (err) { console.error(err); }
  cache = { uid, mine, conns, pairs, entries, rankings, notifications };
  return cache;
}

function homeOptions(data, extra = {}) {
  return {
    profile: ctx.profile,
    rankings: data.rankings,
    connections: data.conns,
    profileStatus: {
      couple: bankStatus(data.mine.couple, 'couple'),
      friendship: bankStatus(data.mine.friendship, 'friendship'),
    },
    notifications: data.notifications,
    answers: data.mine,
    ...extra,
    // The Share button sends this link. A new person opens it, signs in, and lands on the accept page.
    link: extra.link || (() => {
      const code = extra.code || data.conns.find((c) => !c.accepted && c.code)?.code || null;
      return code ? inviteLink(code) : undefined;
    })(),
    onInvite: async (message) => {
      const inv = await createInviteWithMessage(message);
      await showHome({ code: inv.code });
      return { code: inv.code, link: `${location.origin}${location.pathname}?join=${inv.code}` };
    },
    onAccept: async (text) => {
      const code = codeFromText(text);
      if (!code) throw new Error('That does not look like a code. Check it and try again.');
      try {
        await acceptInvite(code);
      } catch (err) {
        if (err.code === 'app/not-found' && ctx.onLegacyJoin) return ctx.onLegacyJoin(code);
        throw new Error(friendlyError(err));
      }
      await showHome();
    },
    onShare: async (id, share) => { await setSharing(id, share); await showHome(); },
    onOpenPair: (id) => showPair(id),
    onNickname: async (id, name) => { await setNickname(id, name); await showHome(); },
    onCancelInvite: async (id) => { await cancelInvite(id); await showHome(); },
    onEditProfile: (bank) => showEditor(bank),
    onCompare: () => showCompare(data),
    onNotifications: () => {},
    onMarkRead: async () => { await markAllNotificationsRead(); await showHome(); },
    onDeleteData: async () => { await deleteMyData(); ctx.onSignOut(); },
    onDownload: () => downloadMyData(data.uid),
    onSignOut: ctx.onSignOut,
    onSelfTest: () => showSelfReport(),
    onWellbeing: () => showWellbeing(),
    onPsychology: () => showPsychology(),
    onOlder: ctx.onLegacyDashboard ? () => ctx.onLegacyDashboard() : null,
  };
}

function friendlyError(err) {
  const m = String(err?.message || '');
  if (m.includes('own_connection')) return 'That is your own code. Share it with someone else instead.';
  if (m.includes('full')) return 'That connection already has two people.';
  if (m.includes('expired')) return 'That invite has expired. Ask for a new one.';
  if (m.includes('cancelled')) return 'That invite was cancelled.';
  return 'We could not accept that code. Check it and try again.';
}

// ---------- screens ----------
// Unanswered scored questions in a bank, for people who already have answers in the new area.
function missingFor(data, bank) {
  const mine = data.mine[bank] || {};
  return scored(bank).filter((q) => mine[q.id] === undefined).length;
}

// An open dialog while any new questions are unanswered. Gone once everything is answered.
// Dismissing it hides it for this browser session only; answers stay editable at any time.
function maybeNewQuestionsDialog(data) {
  const started = ['couple', 'friendship'].some((b) => data.mine[b] && Object.keys(data.mine[b]).length > 0);
  if (!started) return;
  const missing = { couple: missingFor(data, 'couple'), friendship: missingFor(data, 'friendship') };
  if (missing.couple + missing.friendship === 0) return;
  try { if (sessionStorage.getItem('compat.newq.dismissed') === '1') return; } catch { /* storage off */ }
  document.querySelector('[data-newq-dialog]')?.remove();

  const banks = ['couple', 'friendship'].filter((b) => missing[b] > 0);
  const label = { couple: 'couple', friendship: 'friendship' };
  const dlg = document.createElement('div');
  dlg.setAttribute('data-newq-dialog', '');
  dlg.style.cssText = 'position:fixed;inset:0;background:rgba(20,12,16,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:50';
  dlg.innerHTML = `
    <div role="dialog" aria-modal="true" aria-labelledby="newq-title" style="background:var(--surface);color:var(--ink);border-radius:18px;max-width:420px;width:100%;padding:24px;box-shadow:var(--shadow)">
      <h2 id="newq-title" style="margin:0 0 8px">There are new questions</h2>
      <p style="margin:0 0 16px;color:var(--ink-soft)">${banks.map((b) => `${missing[b]} new ${label[b]} question${missing[b] > 1 ? 's' : ''}`).join(' and ')} waiting. Answer them now, or later. You can change any answer at any time.</p>
      <div class="btn-row stack">
        ${banks.map((b) => `<button class="btn btn-primary" type="button" data-answer="${b}">Answer ${label[b]} questions</button>`).join('')}
        <button class="btn btn-ghost" type="button" data-later>Later</button>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  const first = dlg.querySelector('[data-answer]');
  first?.focus();
  dlg.querySelectorAll('[data-answer]').forEach((b) => b.addEventListener('click', () => {
    dlg.remove();
    showEditor(b.dataset.answer);
  }));
  dlg.querySelector('[data-later]').addEventListener('click', () => {
    try { sessionStorage.setItem('compat.newq.dismissed', '1'); } catch { /* storage off */ }
    dlg.remove();
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') dlg.querySelector('[data-later]').click();
  });
}

// Home is the Together tab. Other callers (after accepting, creating an invite) land here too.
export async function showHome(extra = {}) {
  return showTab('home', extra);
}

// The five tabs. Each one is a navigation root, so Back never leaves the tab you are on.
export async function showTab(key = 'home', extra = {}) {
  if (key !== 'play') { unwatchGame(); liveRound = null; }
  navRoot(`tab:${key}`, () => showTab(key));
  mountTabbar(onTabTap);
  setTabbar(true, key);
  let data;
  try {
    data = await load();
  } catch (err) {
    console.error(err);
    ctx.el.innerHTML = `<section class="card"><p class="lead">We could not load this yet. Check your connection and try again.</p><div class="btn-row"><button class="btn btn-primary" id="tab-retry">Try again</button></div></section>`;
    ctx.el.querySelector('#tab-retry')?.addEventListener('click', () => showTab(key, extra));
    return;
  }

  if (key === 'home') {
    const accepted = data.conns.filter((c) => c.accepted);
    const pending = data.conns.filter((c) => !c.accepted && !c.cancelled);
    renderTogether(ctx.el, {
      name: ctx.profile?.display_name,
      connections: accepted,
      pending,
      online: isOnline,
      onOpen: (id) => showPair(id),
      onInvite: () => showPanel('people', extra),
      onScores: () => showPanel('rankings'),
      onShareToggle: (on) => setSharePresence(on),
    });
    syncPresence(data.uid, accepted, (id, on) => paintPresence(id, on), { shareMe: presenceShared() });
    maybeNewQuestionsDialog(data);
    return;
  }

  if (key === 'play') return showPlay(data);

  if (key === 'questions') {
    return renderQuestions(ctx.el, {
      statuses: {
        couple: bankStatus(data.mine.couple, 'couple'),
        friendship: bankStatus(data.mine.friendship, 'friendship'),
        self: data.mine.self ? 'partial' : 'empty',
        wellbeing: data.mine.wellbeing ? 'partial' : 'empty',
      },
      onOpen: (bank) => {
        if (bank === 'self') return showSelfEditor();
        if (bank === 'wellbeing') return showWellbeing();
        return showEditor(bank);
      },
    });
  }

  if (key === 'memories') {
    let snapshots = [];
    try {
      const [c, f] = await Promise.all([listSnapshots(data.uid, 'couple'), listSnapshots(data.uid, 'friendship')]);
      snapshots = [...c.map((s) => ({ ...s, bank: 'couple' })), ...f.map((s) => ({ ...s, bank: 'friendship' }))]
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    } catch (err) { console.error(err); }
    return renderMemories(ctx.el, { snapshots });
  }

  // Me: profile, self-test, wellbeing, guides and data controls, shown without the inner tab strip.
  return renderHome(ctx.el, homeOptions(data, { ...extra, tab: 'me', onlyTab: true }));
}

/* ---------- Play: adults-only gate, then the games for each connection ---------- */
// game_consent cannot be read by the client (no read function), so the gate is shown again after a reload.
// confirm_adult is idempotent, so confirming again is harmless. The server still refuses rounds without consent.
let adultConfirmed = false;
let liveRound = null;   // { connectionId, gameKey, roundId } for the round on screen

const looksLikeConsentError = (err) => /consent|adult|not_confirmed/i.test(String(err?.message || err?.details || ''));
const partnerNotConfirmed = (err) => /partner_not_confirmed/i.test(String(err?.message || err?.details || ''));

async function showPlay(data) {
  unwatchGame();
  liveRound = null;
  // Ask the server, so the gate is not shown again after a reload.
  adultConfirmed = await getGameConsent().catch((err) => { console.error(err); return false; });
  if (!adultConfirmed) {
    setTabbar(true, 'play');
    return render18Gate(ctx.el, {
      onConfirm: async () => {
        await confirmAdult();
        adultConfirmed = true;
        showTab('play');
      },
      onBack: () => showTab('home'),
    });
  }
  const accepted = data.conns.filter((c) => c.accepted);
  const recent = {};
  await Promise.all(accepted.map(async (c) => {
    try { recent[c.id] = await listRecentRounds(c.id); } catch (err) { console.error(err); recent[c.id] = []; }
  }));
  renderPlay(ctx.el, {
    connections: accepted,
    recent,
    onOpen: (id, game) => openRound(id, game),
    onOpenRound: (connectionId, gameKey, roundId) => {
      setTabbar(false);
      return enterRound(connectionId, gameKey, roundId);
    },
  });
}

async function openRound(connectionId, gameKey) {
  if (!GAMES[gameKey]) return;
  setTabbar(false);
  let started;
  try {
    started = await startGameRound(connectionId, gameKey);
  } catch (err) {
    console.error(err);
    if (partnerNotConfirmed(err)) {
      ctx.el.innerHTML = `<section class="card"><p class="lead">Your partner has not confirmed 18+ yet. They need to open Play and confirm before you can start a round.</p><div class="btn-row"><button class="btn btn-primary" id="round-back">Back to Play</button></div></section>`;
      ctx.el.querySelector('#round-back')?.addEventListener('click', () => showTab('play'));
      return;
    }
    if (looksLikeConsentError(err)) {
      adultConfirmed = false;
      return showTab('play');
    }
    ctx.el.innerHTML = `<section class="card"><p class="lead">That round did not start. Check your connection and try again.</p><div class="btn-row"><button class="btn btn-primary" id="round-retry">Try again</button></div></section>`;
    ctx.el.querySelector('#round-retry')?.addEventListener('click', () => openRound(connectionId, gameKey));
    return;
  }
  // Tell the partner, so they get the invitation dialog.
  await sendInvite(connectionId, { round_id: started.round_id, game: gameKey, from: ctx.profile?.display_name || 'Your partner' });
  return enterRound(connectionId, gameKey, started.round_id);
}

// The partner's invitation: join now, or later from the Play list.
function showInviteDialog(payload, connectionId) {
  const game = GAMES[payload?.game];
  if (!payload?.round_id || !game) return;
  if (document.querySelector('.gm-invite-overlay')) return;   // one invitation at a time
  const overlay = document.createElement('div');
  overlay.className = 'gm-invite-overlay';
  overlay.innerHTML = `
    <div class="gm-invite" role="dialog" aria-modal="true" aria-labelledby="gm-invite-title">
      <p class="sh-eyebrow">Invitation</p>
      <h2 id="gm-invite-title">${esc(payload.from || 'Your partner')} invited you to play ${esc(game.title)}</h2>
      <p class="sh-small">Answer in any order. You see each answer once you have answered that card.</p>
      <div class="sh-actions">
        <button class="sh-btn sh-btn-primary" type="button" data-join>Join the game</button>
        <button class="sh-btn" type="button" data-later>Not now</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('[data-later]').addEventListener('click', close);
  overlay.querySelector('[data-join]').addEventListener('click', () => {
    close();
    setTabbar(false);
    enterRound(connectionId, payload.game, payload.round_id);
  });
}

// Opens a round (open or revealed) and keeps it live while it is on screen.
async function enterRound(connectionId, gameKey, roundId) {
  liveRound = { connectionId: String(connectionId), gameKey, roundId };
  watchGame(connectionId, async (changedId) => {
    if (!liveRound) return;
    // The partner started a new round: move to the open one for this game, if there is one.
    if (changedId && changedId !== liveRound.roundId) {
      try {
        const open = (await listOpenRounds(liveRound.connectionId)).find((r) => r.game === liveRound.gameKey);
        if (open) liveRound = { ...liveRound, roundId: open.id };
      } catch (err) { console.error(err); }
    }
    showRound(liveRound.connectionId, liveRound.gameKey, liveRound.roundId);
  });
  await showRound(connectionId, gameKey, roundId);
}

async function showRound(connectionId, gameKey, roundId) {
  navSet(`game:${roundId}`, () => showRound(connectionId, gameKey, roundId));
  setTabbar(false);
  let round;
  try {
    round = await getGameRound(roundId);
  } catch (err) {
    console.error(err);
    ctx.el.innerHTML = `<section class="card"><p class="lead">We could not load this round. Check your connection and try again.</p><div class="btn-row"><button class="btn btn-primary" id="round-retry">Try again</button></div></section>`;
    ctx.el.querySelector('#round-retry')?.addEventListener('click', () => showRound(connectionId, gameKey, roundId));
    return;
  }
  renderRound(ctx.el, {
    round,
    game: GAMES[round.game] ? round.game : gameKey,
    onAnswer: async (cardId, value) => {
      try {
        await answerGameCard(roundId, cardId, value);
        await announceChanged(roundId);
      } catch (err) {
        // Already saved (another tab, or the round moved on): show the current state. Other errors (such as
        // not_your_turn) are shown on the card.
        if (!/already_submitted|not_current_card|round_closed|round_ended/i.test(String(err?.message || err))) throw err;
      }
      await showRound(connectionId, gameKey, roundId);
    },
    onStop: async () => {
      await endGameRound(roundId);
      await announceChanged(roundId);
      await showRound(connectionId, gameKey, roundId);
    },
    onNext: async () => {
      const next = await startGameRound(connectionId, gameKey);
      await sendInvite(connectionId, { round_id: next.round_id, game: gameKey, from: ctx.profile?.display_name || 'Your partner' });
      liveRound = { connectionId: String(connectionId), gameKey, roundId: next.round_id };
      await announceChanged(next.round_id);
      await showRound(connectionId, gameKey, next.round_id);
    },
  });
}

function onTabTap(key) {
  showTab(key);
}

// Scores and invitations, opened from Home. Back returns to Home.
async function showPanel(tab, extra = {}) {
  navSet(`panel:${tab}`, () => showPanel(tab, extra));
  setTabbar(true, 'home');
  const data = await load();
  renderHome(ctx.el, homeOptions(data, { ...extra, tab, onlyTab: true }));
}

function showEditor(bank) {
  setTabbar(false);
  navSet('editor-' + bank, () => showEditor(bank));
  const answers = cache?.mine?.[bank] || {};
  renderProfileEditor(ctx.el, {
    bank,
    answers,
    onSave: (b, next) => {
      if (cache) cache.mine[b] = next;
      return saveMyProfileAnswers(currentUid(), b, next).catch((err) => console.error(err));
    },
    onBack: () => showHome(),
    onSnapshot: (label) => saveSnapshot(bank, label),
  });
}

async function showPair(id) {
  setTabbar(false);
  navSet('pair-' + id, () => showPair(id));
  const data = cache || await load();
  const conn = data.conns.find((c) => c.id === id);
  const bankAnswers = data.pairs[id];
  if (!conn || !bankAnswers) return showHome();

  const coupleOk = bankAnswers.couple && data.mine.couple && bankAnswers.couple.theirs
    && conn.partnerGender && ctx.profile.gender && conn.partnerGender !== ctx.profile.gender;
  const bank = coupleOk ? 'couple' : 'friendship';
  const mineBank = data.mine[bank] || {};
  const theirsBank = (bankAnswers[bank]?.theirs) || {};
  const report = bank === 'couple'
    ? computeReport(mineBank, theirsBank, { myRole: 'A', myName: ctx.profile.display_name, partnerName: conn.partnerName })
    : computeFriendshipReport(mineBank, theirsBank, { myRole: 'A', myName: ctx.profile.display_name, partnerName: conn.partnerName });
  const insights = buildInsights(mineBank, theirsBank, report, {
    kind: bank === 'couple' ? 'couple' : 'friendship',
    myName: ctx.profile.display_name,
    partnerName: conn.partnerName,
  });

  // Trend: how this match would have looked with each snapshot of your answers, against their current answers.
  let trend = null;
  try {
    const snaps = await listSnapshots(data.uid, bank);
    const points = snaps.map((s) => {
      const r = bank === 'couple'
        ? computeReport(s.answers || {}, theirsBank, {})
        : computeFriendshipReport(s.answers || {}, theirsBank, {});
      return { createdAt: s.created_at, overallScore: r.overall?.score ?? null, label: s.label || '' };
    });
    trend = trendFromSnapshots(points);
  } catch (err) { console.error(err); }

  const title = conn.nickname || conn.partnerName || 'This connection';
  const card = shareCard({ partnerName: conn.partnerName, score: report.overall?.score ?? null, band: report.overall?.band?.label, report });
  renderPairDetail(ctx.el, {
    title,
    nickname: conn.nickname,
    kindLabel: bank === 'couple' ? 'Couple' : 'Friendship',
    onBack: () => showHome(),
    onOpenResults: () => { window.scrollTo(0, 0); renderResults(ctx.el, { report, insights, myName: ctx.profile.display_name, partnerName: conn.partnerName, kind: bank, onLeave: () => showHome() }); },
    onShareCard: () => card,
    trend,
    score: report.overall?.score ?? null,
    band: report.overall?.band?.label ?? '',
    bandBlurb: report.overall?.band?.blurb ?? '',
    talkFirst: talkFirst(report, insights),
    strongestWeakest: strongestAndWeakest(report),
    shareCard: card,
  });
}

async function showPsychology() {
  setTabbar(false);
  navSet('psychology', () => showPsychology());
  const data = cache || await load();
  const history = [];
  let firstReport = null;
  let topFight = null;
  let strongest = null;
  for (const e of data.entries) {
    const p = data.pairs[e.id];
    const kind = e.pair?.couple?.applicable && p?.couple ? 'couple' : 'friendship';
    const bank = kind;
    if (!p?.[bank]) continue;
    const r = bank === 'couple'
      ? computeReport(data.mine.couple || {}, p.couple.theirs || {}, {})
      : computeFriendshipReport(data.mine.friendship || {}, p.friendship.theirs || {}, {});
    const ins = buildInsights(data.mine[bank] || {}, p[bank].theirs || {}, r, { kind, myName: ctx.profile.display_name, partnerName: e.partnerName });
    const fights = (ins.fightForecast || []).map((f) => f.psychology?.construct).filter(Boolean);
    const areas = (strongestAndWeakest(r, 1).strongest || []).map((a) => a.title);
    history.push({ partnerName: e.partnerName, kind, fights, strongestAreas: areas });
    if (!firstReport) { firstReport = { r, ins }; topFight = ins.fightForecast?.[0]?.psychology?.construct || null; strongest = areas[0] || null; }
  }
  const style = firstReport?.r?.attachment?.mine?.style || 'unknown';
  const exercises = topFight ? [patternExercise(topFight)] : [];
  renderPsychology(ctx.el, {
    attachmentGuide: attachmentGuide(style),
    exercises,
    reflection: reflectionPrompt({ kind: 'couple', topFight, strongestArea: strongest }),
    patterns: personalPatterns(history),
    glossary: Object.entries(GLOSSARY).map(([term, plain]) => ({ term, plain })),
    onBack: () => showHome(),
  });
}

// ---------- private wellbeing check-in (never shared with connections) ----------
function showWellbeing() {
  setTabbar(false);
  navSet('wellbeing', () => showWellbeing());
  const answers = cache?.mine?.wellbeing || {};
  const saveAnswers = (next) => {
    if (cache) cache.mine.wellbeing = next;
    return saveMyProfileAnswers(currentUid(), 'wellbeing', next).catch((err) => console.error(err));
  };
  const editor = () => renderWellbeingEditor(ctx.el, {
    answers,
    onSave: saveAnswers,
    onBack: () => showHome(),
  });
  const summary = wellbeingSummary(answers);
  if (summary.completion.answered === 0) return editor();
  renderWellbeingView(ctx.el, {
    answers: cache?.mine?.wellbeing || answers,
    onBack: () => showHome(),
    onEdit: editor,
  });
}

// ---------- personal self-test ----------
function showSelfEditor() {
  setTabbar(false);
  navSet('self-editor', () => showSelfEditor());
  const answers = cache?.mine?.self || {};
  renderSelfEditor(ctx.el, {
    answers,
    onSave: (next) => {
      if (cache) { cache.mine.self = next; }
      return saveMyProfileAnswers(currentUid(), 'self', next).catch((err) => console.error(err));
    },
    onBack: () => showHome(),
    onSnapshot: (label) => saveSnapshot('self', label),
  });
}

async function showSelfReport() {
  setTabbar(false);
  navSet('self-report', () => showSelfReport());
  const data = cache || await load();
  const mine = data.mine.self || {};
  const profile = selfProfile(mine);
  const connections = [];
  for (const c of data.conns) {
    if (!c.accepted) continue;
    let compare;
    if (!(c.myShare && c.partnerShare)) {
      compare = 'not_shared';
    } else {
      const got = await getConnectionAnswers(c.id, 'self');
      compare = got
        ? compareSelf(mine, got.theirs || {}, { partnerName: c.partnerName })
        : 'not_shared';
    }
    const kind = (c.partnerGender && ctx.profile.gender && c.partnerGender !== ctx.profile.gender) ? 'Couple' : 'Friendship';
    connections.push({ id: c.id, name: c.nickname || c.partnerName, kindLabel: kind, compare });
  }
  renderSelfReport(ctx.el, {
    profile,
    name: ctx.profile.display_name,
    onBack: () => showHome(),
    onEdit: () => showSelfEditor(),
    connections,
  });
}

function showCompare(data) {
  const items = [...data.rankings.couple, ...data.rankings.friendship];
  const overlay = document.createElement('div');
  overlay.className = 'ds-sheet-host';
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  renderCompareSheet(overlay, { items, onClose: close });
}

// Entry point from the app, after sign-in and profile are ready.
export async function startHome(el, options) {
  ctx = { el, ...options };
  if (options.pendingCode) return showAcceptPage(options.pendingCode);
  return showHome();
}

// The page a new person lands on after signing in from an invite link: who invited them, then Accept.
async function showAcceptPage(code) {
  setTabbar(false);
  navRoot('accept', () => showAcceptPage(code));
  let preview;
  try {
    preview = await previewInvite(code);
  } catch (err) {
    console.error(err);
    return showHome();
  }
  if (!preview) {
    // Not a connection code: it may be an older session code.
    if (ctx.onLegacyJoin) return ctx.onLegacyJoin(code);
    return showHome();
  }
  if (preview.isMember) return showHome();
  const host = preview.hostName || 'Someone';
  const full = preview.isFull;
  // After sign-in through the link, connect straight away: no separate accept step.
  // If that fails, the accept button below still shows.
  if (!full) {
    ctx.el.innerHTML = `<section class="card hero"><p class="lead">Connecting you to ${esc(host)}…</p></section>`;
    try {
      await acceptInvite(code);
      return showHome();
    } catch (err) {
      console.error(err);
    }
  }
  ctx.el.innerHTML = `
    <section class="card hero">
      <div class="heart" aria-hidden="true">♡</div>
      <h1>${esc(host)} invited you</h1>
      <p class="lead">${full
        ? 'This invite has already been used by someone else. Ask for a new invite.'
        : 'Accept to connect. You will each keep your own answers, and you choose what to share.'}</p>
      <p class="ref-note" id="accept-note" role="status" aria-live="polite"></p>
      <div class="btn-row stack">
        ${full ? '' : '<button class="btn btn-primary" id="accept-invite" type="button">Accept invite</button>'}
        <button class="btn btn-ghost" id="accept-later" type="button">Not now</button>
      </div>
    </section>`;
  ctx.el.querySelector('#accept-later').addEventListener('click', () => showHome());
  const accept = ctx.el.querySelector('#accept-invite');
  accept?.addEventListener('click', async () => {
    accept.disabled = true;
    accept.textContent = 'Accepting…';
    try {
      await acceptInvite(code);
      await showHome();
    } catch (err) {
      console.error(err);
      accept.disabled = false;
      accept.textContent = 'Accept invite';
      ctx.el.querySelector('#accept-note').textContent = friendlyError(err);
    }
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The shareable link for one of your codes.
const inviteLink = (code) => `${location.origin}${location.pathname}?join=${code}`;

export { showPsychology };
