// Screens for the Play tab: the adults-only gate, the list of games per connection, and one round.
// Pure rendering. Each function fills `el` and reports taps through callbacks. Navigation and data live in home-flow.js.
// Card text comes from the client bank (looked up by id). Answers are kept only in memory, never in localStorage.
import { GAMES } from './games.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Unsent answers for each open round, keyed by round id. Lives only as long as this page.
const drafts = new Map();   // round id -> { answers: { [cardId]: value }, cursor: number }
const draftFor = (roundId) => {
  if (!drafts.has(roundId)) drafts.set(roundId, { answers: {}, cursor: 0 });
  return drafts.get(roundId);
};

// Index of the next card without an answer, searching from `from` and wrapping. -1 when all are answered.
function nextOpen(ids, answers, from = 0) {
  for (let i = 0; i < ids.length; i += 1) {
    const at = (from + i) % ids.length;
    if (answers[ids[at]] === undefined) return at;
  }
  return -1;
}

/* ---------- 18+ gate ---------- */
// onConfirm() is async and saves the confirmation. onBack() leaves the Play tab.
export function render18Gate(el, { onConfirm, onBack }) {
  el.innerHTML = `
    <div class="sh sh-game">
      <header class="sh-hero">
        <p class="sh-eyebrow">Adults only</p>
        <h1>Confirm you are 18 or older</h1>
        <p class="sh-sub">Some games here are for adults. Both of you confirm before you play together.</p>
      </header>
      <section class="sh-section">
        <label class="sh-game-check">
          <input type="checkbox" data-age>
          <span>I am 18 or older, and I want to play these games with my partner.</span>
        </label>
        <p class="sh-small">Cards ask about preferences, comfort and boundaries. You can skip any card, and stop a round at any time.</p>
        <p class="sh-game-err" data-error role="alert" hidden></p>
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-confirm disabled>Continue</button>
          <button class="sh-btn" type="button" data-back>Back</button>
        </div>
      </section>
    </div>`;

  const box = el.querySelector('[data-age]');
  const go = el.querySelector('[data-confirm]');
  const err = el.querySelector('[data-error]');
  box.addEventListener('change', () => { go.disabled = !box.checked; });
  el.querySelector('[data-back]').addEventListener('click', () => onBack?.());
  go.addEventListener('click', async () => {
    if (!box.checked) return;
    go.disabled = true;
    err.hidden = true;
    try {
      await onConfirm?.();
    } catch (e) {
      console.error(e);
      err.textContent = 'We could not save that. Check your connection and try again.';
      err.hidden = false;
      go.disabled = !box.checked;
    }
  });
}

/* ---------- Play: pick a game with a connection ---------- */
// connections: accepted ones ({ id, partnerName, nickname }). onOpen(connectionId, gameKey).
const ROUND_STATUS = {
  open: 'In progress',
  revealed: 'Answers ready',
  ended: 'Ended',
};

// recent: { [connectionId]: rounds[] } from list_recent_rounds, newest first.
// onOpen(connectionId, gameKey) starts a new round. onOpenRound(connectionId, gameKey, roundId) opens one.
export function renderPlay(el, { connections = [], recent = {}, onOpen, onOpenRound }) {
  el.innerHTML = `
    <div class="sh sh-game">
      <header class="sh-hero">
        <p class="sh-eyebrow">Play</p>
        <h1>Play together</h1>
        <p class="sh-sub">Short rounds. You each answer in private, then you compare once you both finish.</p>
      </header>
      ${connections.length ? `
        <ul class="sh-list">
          ${connections.map((c) => {
            const rounds = recent[c.id] || [];
            return `
            <li class="sh-game-row">
              <p class="sh-h3">${esc(c.nickname || c.partnerName || 'Partner')}</p>
              <div class="sh-game-pick">
                ${Object.keys(GAMES).map((key) => `
                  <button class="sh-btn" type="button" data-open="${esc(c.id)}" data-game="${esc(key)}">${esc(GAMES[key].title)}</button>`).join('')}
              </div>
              ${rounds.length ? `
                <p class="sh-small">Recent rounds</p>
                <ul class="sh-list">
                  ${rounds.map((r) => `
                    <li>
                      <button class="sh-btn sh-round-row" type="button"
                        data-round="${esc(r.id)}" data-conn="${esc(c.id)}" data-game="${esc(r.game)}">
                        <span>${esc(GAMES[r.game]?.title || r.game)} · Round ${esc(r.round_no)}</span>
                        <span class="sh-small">${esc(ROUND_STATUS[r.status] || r.status)}</span>
                      </button>
                    </li>`).join('')}
                </ul>` : ''}
            </li>`;
          }).join('')}
        </ul>` : `
        <div class="sh-empty">
          <p>Connect with a partner to play together here.</p>
        </div>`}
    </div>`;

  el.querySelectorAll('[data-open]').forEach((b) => {
    b.addEventListener('click', () => onOpen?.(b.dataset.open, b.dataset.game));
  });
  el.querySelectorAll('[data-round]').forEach((b) => {
    b.addEventListener('click', () => onOpenRound?.(b.dataset.conn, b.dataset.game, b.dataset.round));
  });
}

/* ---------- One round ---------- */
// round: get_game_round result. game: a key of GAMES or a registry entry.
// Callbacks (all may be async):
//   onAnswer(cardId, value)   after each tap, for the caller's own bookkeeping
//   onSubmit(answers)         answers covers every card id in the round
//   onStop()                  ends the round for both people
//   onNext()                  starts the next round for this connection
export function renderRound(el, args) {
  const { round, onAnswer, onSubmit, onStop, onNext } = args;
  const g = typeof args.game === 'string' ? GAMES[args.game] : (args.game || GAMES[round.game]);
  const bank = new Map(g.cards.map((c) => [c.id, c]));
  const text = (id) => esc(bank.get(id)?.text ?? 'This card is no longer available.');
  const label = (v) => esc(g.labels[v] ?? v);
  const ids = Array.isArray(round.card_ids) ? round.card_ids : [];
  const total = ids.length;
  const roundId = round.round_id;
  const title = `${esc(g.title)} · Round ${esc(round.round_no ?? '')}`;

  // Once the server holds my answers, the local draft is no longer needed.
  if (round.me?.submitted) drafts.delete(roundId);
  const draft = draftFor(roundId);
  const mine = round.me?.submitted ? (round.me.answers || {}) : { ...(round.me?.answers || {}), ...draft.answers };
  const partnerAnswers = round.partner?.answers ?? null;   // null until revealed
  const bind = (fn) => (...a) => { Promise.resolve().then(() => fn(...a)).catch((e) => showError(e)); };
  const again = () => renderRound(el, args);

  function showError() {
    const box = el.querySelector('[data-error]');
    if (!box) return;
    box.textContent = 'Something did not save. Check your connection and try again.';
    box.hidden = false;
  }

  // Ended: stopped by either person.
  if (round.status === 'ended') {
    el.innerHTML = `
      <div class="sh sh-game">
        <header class="sh-hero">
          <p class="sh-eyebrow">${title}</p>
          <h1>Round stopped</h1>
          <p class="sh-sub">Nothing from this round is shared any more.</p>
        </header>
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-next>Start a new round</button>
        </div>
        <p class="sh-game-err" data-error role="alert" hidden></p>
      </div>`;
    el.querySelector('[data-next]').addEventListener('click', bind(() => onNext?.()));
    return;
  }

  // Revealed: both answered. Show each card with both answers.
  if (round.status === 'revealed' && partnerAnswers) {
    el.innerHTML = `
      <div class="sh sh-game">
        <header class="sh-hero">
          <p class="sh-eyebrow">${title}</p>
          <h1>You both answered</h1>
          <p class="sh-sub">Compare your answers, then start another round when you are ready.</p>
        </header>
        <ol class="sh-game-pairs">
          ${ids.map((id) => `
            <li class="sh-game-pair">
              <p class="sh-game-q">${text(id)}</p>
              <p class="sh-small">You: <strong>${label(mine[id])}</strong></p>
              <p class="sh-small">Partner: <strong>${label(partnerAnswers[id])}</strong></p>
            </li>`).join('')}
        </ol>
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-next>Start a new round</button>
        </div>
        <p class="sh-game-err" data-error role="alert" hidden></p>
      </div>`;
    el.querySelector('[data-next]').addEventListener('click', bind(() => onNext?.()));
    return;
  }

  const stopButton = `<button class="sh-btn sh-game-stop" type="button" data-stop>Stop this round</button>`;
  const wireStop = () => el.querySelector('[data-stop]')?.addEventListener('click', bind(() => onStop?.()));

  // I have submitted: waiting for the partner.
  if (round.me?.submitted) {
    el.innerHTML = `
      <div class="sh sh-game">
        <header class="sh-hero">
          <p class="sh-eyebrow">${title}</p>
          <h1>Your answers are in</h1>
          <p class="sh-sub">Waiting for your partner to finish. You will both see the answers together.</p>
        </header>
        <div class="sh-empty"><p>Nothing to do here until they are done.</p></div>
        <div class="sh-actions">${stopButton}</div>
        <p class="sh-game-err" data-error role="alert" hidden></p>
      </div>`;
    wireStop();
    return;
  }

  // Answering: one card at a time.
  const answered = ids.filter((id) => mine[id] !== undefined).length;
  const allDone = total > 0 && answered === total;
  let idx = draft.cursor;
  if (idx < 0 || idx >= total) idx = 0;
  if (!allDone && mine[ids[idx]] !== undefined) idx = Math.max(0, nextOpen(ids, mine, idx));
  const pct = total ? Math.round((answered / total) * 100) : 0;
  const current = ids[idx];
  const chosen = current !== undefined ? mine[current] : undefined;

  el.innerHTML = `
    <div class="sh sh-game">
      <header class="sh-hero">
        <p class="sh-eyebrow">${title}</p>
        <h1>${allDone ? 'All answered' : `Card ${idx + 1} of ${total}`}</h1>
        <p class="sh-sub">${allDone ? 'Send your answers when you are ready. Your partner sees them once you both send.' : 'Tap an answer. You can skip any card.'}</p>
      </header>

      <div class="sh-game-progress" role="progressbar" aria-label="Round progress"
           aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${answered}">
        <span style="width: ${pct}%"></span>
      </div>
      <p class="sh-small">${answered} of ${total} answered</p>

      ${allDone ? '' : `
      <section class="sh-game-card" aria-live="polite">
        <p class="sh-game-q">${text(current)}</p>
      </section>
      <div class="sh-game-answers" role="group" aria-label="Your answer">
        ${g.values.map((v) => `
          <button class="sh-game-answer" type="button" data-value="${esc(v)}" aria-pressed="${chosen === v ? 'true' : 'false'}">${label(v)}</button>`).join('')}
      </div>
      <div class="sh-actions">
        <button class="sh-btn" type="button" data-prev${idx > 0 ? '' : ' hidden'}>Previous card</button>
      </div>`}

      ${allDone ? `
      <div class="sh-actions">
        <button class="sh-btn sh-btn-primary" type="button" data-submit>Send my answers</button>
      </div>` : ''}

      <div class="sh-actions">${stopButton}</div>
      <p class="sh-game-err" data-error role="alert" hidden></p>
    </div>`;

  el.querySelectorAll('[data-value]').forEach((b) => {
    b.addEventListener('click', () => {
      if (current === undefined) return;
      draft.answers[current] = b.dataset.value;
      const nxt = nextOpen(ids, { ...mine, ...draft.answers }, idx + 1);
      draft.cursor = nxt === -1 ? idx : nxt;
      onAnswer?.(current, b.dataset.value);
      again();
    });
  });
  el.querySelector('[data-prev]')?.addEventListener('click', () => {
    draft.cursor = Math.max(0, idx - 1);
    again();
  });
  el.querySelector('[data-submit]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const answers = {};
    for (const id of ids) answers[id] = mine[id];
    try {
      await onSubmit?.(answers);
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      showError(err);
    }
  });
  wireStop();
}
