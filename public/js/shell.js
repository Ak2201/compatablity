// The app shell for signed-in people: a bottom tab bar and the screens behind its tabs.
// Pure rendering. Each function fills `el` and reports taps through callbacks. Navigation lives in home-flow.js.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const TAB_ICON = {
  home: svg('<path d="M4 11.2 12 4.5l8 6.7"/><path d="M6.5 10v9.5h11V10"/>'),
  play: svg('<rect x="3.8" y="3.8" width="16.4" height="16.4" rx="4"/><circle cx="8.6" cy="8.6" r="1.1"/><circle cx="15.4" cy="15.4" r="1.1"/><circle cx="12" cy="12" r="1.1"/>'),
  questions: svg('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><path d="M12 17.3v.1"/>'),
  memories: svg('<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="m4.5 16 4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5"/>'),
  me: svg('<circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20c.9-3.6 3.7-5.6 7.2-5.6s6.3 2 7.2 5.6"/>'),
};

export const TABS = [
  { key: 'home', label: 'Home' },
  { key: 'play', label: 'Play' },
  { key: 'questions', label: 'Questions' },
  { key: 'memories', label: 'Memories' },
  { key: 'me', label: 'Me' },
];

/* ---------- tab bar ---------- */
let bar = null;

// Builds the bar once and wires taps to onSelect(key). Hidden until setTabbar(true, …).
export function mountTabbar(onSelect) {
  if (bar) return bar;
  bar = document.getElementById('tabbar');
  if (!bar) return null;
  bar.innerHTML = TABS.map((t) => `
    <button class="tabbar-btn" type="button" data-tab="${t.key}">
      ${TAB_ICON[t.key]}<span>${t.label}</span>
    </button>`).join('');
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (btn) onSelect?.(btn.dataset.tab);
  });
  return bar;
}

// Shows the bar with one tab marked as current, or hides it.
export function setTabbar(visible, active = 'home') {
  if (!bar) return;
  bar.hidden = !visible;
  document.body.classList.toggle('has-tabbar', !!visible);
  bar.querySelectorAll('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === active;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

/* ---------- Home: together ---------- */
const PRESENCE_KEY = 'compat.presence.hidden';

export function presenceShared() {
  try { return localStorage.getItem(PRESENCE_KEY) !== '1'; } catch { return true; }
}
export function setPresenceShared(on) {
  try { localStorage.setItem(PRESENCE_KEY, on ? '0' : '1'); } catch { /* storage off: keep the default */ }
}

// connections: accepted ones ({ id, partnerName, code }). online(id) gives the live status.
export function renderTogether(el, { name, connections = [], pending = [], online = () => false, onOpen, onInvite, onScores, onShareToggle }) {
  const first = name ? esc(name) : 'there';
  const shared = presenceShared();
  el.innerHTML = `
    <div class="sh sh-home">
      <header class="sh-hero">
        <p class="sh-eyebrow">Together</p>
        <h1>Hi, ${first}</h1>
        <p class="sh-sub">${connections.length
          ? `${connections.length} ${connections.length === 1 ? 'connection' : 'connections'}`
          : 'Invite someone to start'}</p>
      </header>

      <section class="sh-section" aria-labelledby="sh-people-h">
        <h2 id="sh-people-h" class="sh-h2">People</h2>
        ${connections.length ? `
          <ul class="sh-list">
            ${connections.map((c) => {
              const on = online(c.id);
              const label = esc(c.nickname || c.partnerName || 'Partner');
              return `
              <li>
                <button class="sh-person" type="button" data-open="${esc(c.id)}" aria-label="Open ${label}, ${on ? 'online now' : 'offline'}">
                  <span class="sh-avatar" aria-hidden="true">${label.charAt(0).toUpperCase()}<i class="sh-dot${on ? ' is-on' : ''}" data-presence="${esc(c.id)}"></i></span>
                  <span class="sh-person-text">
                    <strong>${label}</strong>
                    <span class="sh-status" data-status="${esc(c.id)}">${on ? 'Online now' : 'Offline'}</span>
                  </span>
                  <span class="sh-chev" aria-hidden="true">›</span>
                </button>
              </li>`;
            }).join('')}
          </ul>` : `
          <div class="sh-empty">
            <p>Connect with a partner or friend to see them here.</p>
          </div>`}
        ${pending.length ? `<p class="sh-note">Waiting for ${pending.length === 1 ? 'one person' : `${pending.length} people`} to accept.</p>` : ''}
        <div class="sh-actions">
          <button class="sh-btn sh-btn-primary" type="button" data-invite>Invite someone</button>
          <button class="sh-btn" type="button" data-scores${connections.length ? '' : ' hidden'}>See scores</button>
        </div>
      </section>

      <section class="sh-section sh-privacy" aria-labelledby="sh-privacy-h">
        <div class="sh-row">
          <div>
            <h2 id="sh-privacy-h" class="sh-h3">Show when I am online</h2>
            <p class="sh-small">Your partner sees only online or offline. Nothing else is shared.</p>
          </div>
          <button class="sh-switch" type="button" role="switch" aria-checked="${shared ? 'true' : 'false'}" data-share aria-label="Show when I am online">
            <span aria-hidden="true"></span>
          </button>
        </div>
      </section>
    </div>`;

  el.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => onOpen?.(b.dataset.open)));
  el.querySelector('[data-invite]')?.addEventListener('click', () => onInvite?.());
  el.querySelector('[data-scores]')?.addEventListener('click', () => onScores?.());
  const sw = el.querySelector('[data-share]');
  sw.addEventListener('click', () => {
    const next = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', next ? 'true' : 'false');
    setPresenceShared(next);
    onShareToggle?.(next);
  });
}

// Live update of one partner's dot and status line, without re-rendering the screen.
export function paintPresence(id, on) {
  const dot = document.querySelector(`[data-presence="${CSS.escape(String(id))}"]`);
  if (dot) dot.classList.toggle('is-on', !!on);
  const status = document.querySelector(`[data-status="${CSS.escape(String(id))}"]`);
  if (status) status.textContent = on ? 'Online now' : 'Offline';
}

/* ---------- Questions: answer what is left ---------- */
const BANK_LABEL = {
  couple: { title: 'Couple questions', note: 'Used for couple matches.' },
  friendship: { title: 'Friendship questions', note: 'Used for friendship matches.' },
  self: { title: 'Your strengths', note: 'A private self-test. Only you see it.' },
  wellbeing: { title: 'Wellbeing check-in', note: 'Private to you. Never shared or compared.' },
};

// statuses: { couple: 'empty'|'partial'|'done', friendship, self, wellbeing }
export function renderQuestions(el, { statuses = {}, onOpen }) {
  const STATE = {
    empty: { text: 'Not started', tone: 'neutral' },
    partial: { text: 'In progress', tone: 'amber' },
    done: { text: 'Done', tone: 'sage' },
  };
  el.innerHTML = `
    <div class="sh">
      <header class="sh-hero">
        <p class="sh-eyebrow">Questions</p>
        <h1>Answer at your pace</h1>
        <p class="sh-sub">Your answers stay private until you both choose to share.</p>
      </header>
      <ul class="sh-list">
        ${Object.keys(BANK_LABEL).map((bank) => {
          const st = STATE[statuses[bank]] || STATE.empty;
          return `
          <li>
            <button class="sh-person" type="button" data-bank="${bank}">
              <span class="sh-tile sh-tile-${bank}" aria-hidden="true">${BANK_LABEL[bank].title.charAt(0)}</span>
              <span class="sh-person-text">
                <strong>${esc(BANK_LABEL[bank].title)}</strong>
                <span class="sh-small">${esc(BANK_LABEL[bank].note)}</span>
              </span>
              <span class="sh-chip sh-tone-${st.tone}">${st.text}</span>
            </button>
          </li>`;
        }).join('')}
      </ul>
    </div>`;
  el.querySelectorAll('[data-bank]').forEach((b) => b.addEventListener('click', () => onOpen?.(b.dataset.bank)));
}

/* ---------- Memories ---------- */
// snapshots: [{ label, created_at, bank }] across banks, newest first.
export function renderMemories(el, { snapshots = [] }) {
  const fmt = (iso) => {
    try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
  };
  el.innerHTML = `
    <div class="sh">
      <header class="sh-hero">
        <p class="sh-eyebrow">Memories</p>
        <h1>How you have changed</h1>
        <p class="sh-sub">Saved snapshots of your results, so you can see the story over time.</p>
      </header>
      ${snapshots.length ? `
        <ol class="sh-timeline">
          ${snapshots.map((s) => `
            <li>
              <span class="sh-tl-dot" aria-hidden="true"></span>
              <div>
                <strong>${esc(s.label || 'Snapshot')}</strong>
                <p class="sh-small">${esc(fmt(s.created_at))} · ${esc(s.bank)}</p>
              </div>
            </li>`).join('')}
        </ol>` : `
        <div class="sh-empty">
          <p>No memories yet. Save a snapshot from a result, and it appears here.</p>
        </div>`}
    </div>`;
}

/* ---------- Chat (placeholder until the message table is approved) ---------- */
export function renderChat(el) {
  el.innerHTML = `
    <div class="sh">
      <header class="sh-hero">
        <p class="sh-eyebrow">Chat</p>
        <h1>Talk privately</h1>
        <p class="sh-sub">A private chat for the two of you is coming.</p>
      </header>
      <div class="sh-empty">
        <p>Chat needs a message store that we have not created yet. It will be added after you approve it, and until then nothing is sent or stored.</p>
      </div>
    </div>`;
}
