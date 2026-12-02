// Screens for the Play tab: the adults-only gate, the list of games per connection, and one round.
// Pure rendering. Each function fills `el` and reports taps through callbacks. Navigation and data live in home-flow.js.
// Card text comes from the client bank (looked up by id). Answers are not stored on this device.
import { GAMES } from './games.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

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
        <p class="sh-small">Cards ask about preferences, comfort and boundaries. Each card has two choices, and you can stop a round at any time.</p>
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
        <p class="sh-sub">Short rounds. You take turns, card by card. Each card is shown once you have both answered.</p>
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

/* ---------- One round (turn-based) ---------- */
// round: get_game_round result. Fields used:
//   status ('open' | 'revealed' | 'ended'), round_id, round_no, current_index,
//   my_turn (boolean), cards: [{ id, mine, partner, revealed }] (partner is null until both answered that card)
// game: a key of GAMES or a registry entry.
// Callbacks (all may be async):
//   onAnswer(cardId, value)   sends my answer for the current card
//   onStop()                  ends the round for both people
//   onNext()                  starts the next round for this connection
export function renderRound(el, args) {
  const { round, onAnswer, onStop, onNext } = args;
  const g = typeof args.game === 'string' ? GAMES[args.game] : (args.game || GAMES[round.game]);
  const bank = new Map(g.cards.map((c) => [c.id, c]));
  const text = (id) => esc(bank.get(id)?.text ?? 'This card is no longer available.');
  // Two-choice cards show their own wording: 'a' is options[0], 'b' is options[1]. Other games use g.labels.
  const label = (v, cardId) => {
    const opts = cardId ? bank.get(cardId)?.options : null;
    if (opts) {
      if (v === 'a') return esc(opts[0]);
      if (v === 'b') return esc(opts[1]);
    }
    return esc(g.labels[v] ?? v);
  };
  const choicesFor = (cardId) => {
    const opts = cardId ? bank.get(cardId)?.options : null;
    if (opts) return [['a', opts[0]], ['b', opts[1]]];
    return g.values.map((v) => [v, g.labels[v] ?? v]);
  };
  const cards = Array.isArray(round.cards) ? round.cards : [];
  const total = cards.length;
  const title = `${esc(g.title)} · Round ${esc(round.round_no ?? '')}`;
  const bind = (fn) => (...a) => { Promise.resolve().then(() => fn(...a)).catch((e) => showError(e)); };

  function showError(err) {
    console.error(err);
    const box = el.querySelector('[data-error]');
    if (!box) return;
    box.textContent = /not_your_turn/.test(String(err?.message || err))
      ? 'It is not your turn yet. Your partner answers this card first.'
      : 'Something did not save. Check your connection and try again.';
    box.hidden = false;
  }

  const results = () => `
    <ol class="sh-game-pairs">
      ${cards.filter((c) => c.revealed).slice().reverse().map((c) => `
        <li class="sh-game-pair">
          <p class="sh-game-q">${text(c.id)}</p>
          <p class="sh-small">You: <strong>${label(c.mine, c.id)}</strong></p>
          <p class="sh-small">Partner: <strong>${label(c.partner, c.id)}</strong></p>
        </li>`).join('')}
    </ol>`;

  // Stopped by either person.
  if (round.status === 'ended') {
    el.innerHTML = `
      <div class="sh sh-game">
        <header class="sh-hero">
          <p class="sh-eyebrow">${title}</p>
          <h1>Round stopped</h1>
          <p class="sh-sub">The cards answered by both of you are still shown below.</p>
        </header>
        ${results()}
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-next>Start a new round</button>
        </div>
        <p class="sh-game-err" data-error role="alert" hidden></p>
      </div>`;
    el.querySelector('[data-next]').addEventListener('click', bind(() => onNext?.()));
    return;
  }

  // All ten cards answered by both: the results page.
  if (round.status === 'revealed') {
    el.innerHTML = `
      <div class="sh sh-game">
        <header class="sh-hero">
          <p class="sh-eyebrow">${title}</p>
          <h1>You both finished</h1>
          <p class="sh-sub">Compare your answers, then start another round when you are ready.</p>
        </header>
        ${results()}
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-next>Start a new round</button>
        </div>
        <p class="sh-game-err" data-error role="alert" hidden></p>
      </div>`;
    el.querySelector('[data-next]').addEventListener('click', bind(() => onNext?.()));
    return;
  }

  // Open: both people answer any card, in any order. Each card shows its own choices until I answer it.
  // My partner's answer for a card appears only once I have answered that card (and they have answered it).
  const revealedCount = cards.filter((c) => c.revealed).length;
  const answeredByMe = cards.filter((c) => c.mine != null).length;
  const pct = total ? Math.round((revealedCount / total) * 100) : 0;

  const cardBlock = (c, n) => {
    const head = `<p class="sh-small">Card ${n} of ${total}</p><p class="sh-game-q">${text(c.id)}</p>`;
    if (c.revealed) {
      return `
        <li class="sh-game-pair">
          ${head}
          <p class="sh-small">You: <strong>${label(c.mine, c.id)}</strong></p>
          <p class="sh-small">Partner: <strong>${label(c.partner, c.id)}</strong></p>
        </li>`;
    }
    if (c.mine != null) {
      return `
        <li class="sh-game-pair">
          ${head}
          <p class="sh-small">You answered: <strong>${label(c.mine, c.id)}</strong>. Waiting for your partner to answer this card.</p>
        </li>`;
    }
    return `
      <li class="sh-game-pair" data-card="${esc(c.id)}">
        ${head}
        <div class="sh-game-answers" role="group" aria-label="Your answer for card ${n}">
          ${choicesFor(c.id).map(([v, t]) => `
            <button class="sh-game-answer" type="button" data-value="${esc(v)}" data-card-id="${esc(c.id)}">${esc(t)}</button>`).join('')}
        </div>
      </li>`;
  };

  el.innerHTML = `
    <div class="sh sh-game">
      <header class="sh-hero">
        <p class="sh-eyebrow">${title}</p>
        <h1>Answer any card</h1>
        <p class="sh-sub">Answer in any order. You see your partner's answer for a card once you have answered that card.</p>
      </header>

      <div class="sh-game-progress" role="progressbar" aria-label="Round progress"
           aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${revealedCount}">
        <span style="width: ${pct}%"></span>
      </div>
      <p class="sh-small">${answeredByMe} of ${total} answered by you · ${revealedCount} finished by both of you</p>

      <ol class="sh-game-pairs">
        ${cards.map((c, i) => cardBlock(c, i + 1)).join('')}
      </ol>

      <div class="sh-actions">
        <button class="sh-btn sh-game-stop" type="button" data-stop>Stop this round</button>
      </div>
      <p class="sh-game-err" data-error role="alert" hidden></p>
    </div>`;

  el.querySelectorAll('[data-value]').forEach((b) => {
    b.addEventListener('click', async () => {
      const cardId = b.dataset.cardId;
      el.querySelectorAll('[data-value]').forEach((x) => { x.disabled = true; });
      try {
        // The caller saves the answer and re-renders with fresh server state.
        await onAnswer?.(cardId, b.dataset.value);
      } catch (err) {
        el.querySelectorAll('[data-value]').forEach((x) => { x.disabled = false; });
        showError(err);
      }
    });
  });
  el.querySelector('[data-stop]')?.addEventListener('click', bind(() => onStop?.()));
}
