/* ================= Bewerbungs-Tracker ================= */

const LS_JOBS = 'bt.jobs.v1';
const LS_SET = 'bt.settings.v1';
const LS_PROFILE = 'bt.profile.v1';

const STATUS = {
  entwurf:   { label: 'Entwurf' },
  beworben:  { label: 'Beworben' },
  gespraech: { label: 'Einladung Gespräch' },
  angebot:   { label: 'Angebot' },
  zusage:    { label: 'Zusage' },
  absage:    { label: 'Absage' },
  ghosting:  { label: 'Keine Antwort' }
};
const RESPONDED = ['gespraech', 'angebot', 'zusage', 'absage'];
const POSITIVE  = ['gespraech', 'angebot', 'zusage'];
const MAIL_TYP = {
  absage:    'absage',
  einladung: 'gespraech',
  angebot:   'angebot',
  zusage:    'zusage',
  info:      null
};

const PROFILE_FIELDS = [
  ['p_wohnort', 'wohnort'], ['p_umkreis', 'umkreis'], ['p_remote', 'remote'],
  ['p_rollen', 'rollen'], ['p_erfahrung', 'erfahrung'], ['p_gehalt', 'gehalt'],
  ['p_letzteJobs', 'letzteJobs'], ['p_skills', 'skills'], ['p_ausbildung', 'ausbildung'],
  ['p_sprachen', 'sprachen'], ['p_verfuegbar', 'verfuegbar'],
  ['p_ausschluss', 'ausschluss'], ['p_frei', 'frei'], ['p_cv', 'cv'],
  ['p_name', 'name'], ['p_strasse', 'strasse'], ['p_plzort', 'plzort'],
  ['p_telefon', 'telefon'], ['p_email', 'email']
];

let state = {
  jobs: [],
  settings: { apiKey: '', model: 'deepseek-chat', profil: '' },
  profile: {
    wohnort: '', umkreis: '', remote: 'egal', anstellung: [],
    rollen: '', erfahrung: '', gehalt: '', letzteJobs: '', skills: '',
    ausbildung: '', sprachen: '', verfuegbar: '', ausschluss: '', frei: '', cv: '',
    name: '', strasse: '', plzort: '', telefon: '', email: ''
  }
};
let filter = 'alle';
let currentId = null;
let lastExtract = null;
let mailResult = null;
let saveProfileTimer = null;

/* ---------------- Storage ---------------- */
function load() {
  try { state.jobs = JSON.parse(localStorage.getItem(LS_JOBS) || '[]'); } catch { state.jobs = []; }
  try { Object.assign(state.settings, JSON.parse(localStorage.getItem(LS_SET) || '{}')); } catch {}
  try {
    const p = JSON.parse(localStorage.getItem(LS_PROFILE) || '{}');
    Object.assign(state.profile, p);
  } catch {}
  // Migration: alter Freitext aus den Einstellungen
  if (state.settings.profil && !state.profile.frei && !state.profile.skills) {
    state.profile.frei = state.settings.profil;
  }
  if (typeof state.profile.anstellung === 'string') {
    state.profile.anstellung = state.profile.anstellung ? [state.profile.anstellung] : [];
  }
  if (!Array.isArray(state.profile.anstellung)) state.profile.anstellung = [];
}
function saveJobs() { localStorage.setItem(LS_JOBS, JSON.stringify(state.jobs)); }
function saveSettings() { localStorage.setItem(LS_SET, JSON.stringify(state.settings)); }
function saveProfile() { localStorage.setItem(LS_PROFILE, JSON.stringify(state.profile)); }

/* ---------------- Helpers ---------------- */
const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);

function fmtDate(d) {
  if (!d) return '—';
  const p = String(d).split('-');
  if (p.length !== 3) return d;
  return `${p[2]}.${p[1]}.${p[0]}`;
}
function daysBetween(a, b) {
  if (!a || !b) return null;
  const d = (new Date(b) - new Date(a)) / 86400000;
  return d >= 0 ? Math.round(d) : null;
}
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.hidden = true; }, ms);
}
function scoreClass(n) {
  if (n === null || n === undefined) return 'low';
  if (n >= 7) return 'high';
  if (n >= 4) return 'mid';
  return 'low';
}
function verdictClass(u = '') {
  const s = String(u).toLowerCase();
  if (s.startsWith('passt nicht') || s === 'nein') return 'nein';
  if (s.startsWith('teilweise')) return 'teilweise';
  if (s.startsWith('passt')) return 'passt';
  return 'teilweise';
}
function verdictHTML(u, score) {
  if (!u) return score !== null && score !== undefined ? `<span class="score ${scoreClass(score)}">${score}/10</span>` : '';
  return `<span class="verdict ${verdictClass(u)}">${esc(u)}${score !== null && score !== undefined ? ` · ${score}/10` : ''}</span>`;
}
function prosConsHTML(pros = [], cons = []) {
  const p = (pros || []).filter(Boolean).map(t => `<div><b class="pro">✓</b><span>${esc(t)}</span></div>`).join('');
  const c = (cons || []).filter(Boolean).map(t => `<div><b class="con">✕</b><span>${esc(t)}</span></div>`).join('');
  if (!p && !c) return '';
  return `<div class="plus-minus">${p}${c}</div>`;
}
function eignungHTML(ai = {}) {
  const luecken = (ai.luecken || []).filter(Boolean)
    .map(t => `<div><b class="con">!</b><span>${esc(t)}</span></div>`).join('');
  if (!ai.eignung && !luecken) return '';
  return `<div class="eignung">
    ${ai.eignung ? `<p class="eig-text">${esc(ai.eignung)}</p>` : ''}
    ${luecken ? `<div class="plus-minus">${luecken}</div>` : ''}
  </div>`;
}
function salaryHTML(ai = {}) {
  if (!ai.gehaltMarkt && !ai.gehaltEmpfehlung) return '';
  return `<div class="salary">
    <div class="salary-head">Gehaltsempfehlung</div>
    ${ai.gehaltMarkt ? `<div class="salary-row"><span>Branche ähnlich (geschätzt)</span><strong>${esc(ai.gehaltMarkt)}</strong></div>` : ''}
    ${ai.gehaltEmpfehlung ? `<div class="salary-row"><span>Im Anschreiben nennen</span><strong class="big">${esc(ai.gehaltEmpfehlung)}</strong></div>` : ''}
    ${ai.gehaltNotiz ? `<p class="small muted" style="margin:6px 0 0">${esc(ai.gehaltNotiz)}</p>` : ''}
    <p class="small muted" style="margin:6px 0 0;opacity:.7">KI-Schätzung, keine offizielle Gehaltsstatistik.</p>
  </div>`;
}

/* ---------------- Profil ---------------- */
function profileSummary() {
  const p = state.profile;
  const l = [];
  if (p.name) l.push(`- Name: ${p.name}`);
  if (p.wohnort) l.push(`- Wohnort: ${p.wohnort}`);
  if (p.umkreis) l.push(`- Akzeptierte Entfernung: max. ${p.umkreis} km von ${p.wohnort || 'zuhause'} (mehr = nicht passend)`);
  if (p.remote && p.remote !== 'egal') l.push(`- Arbeitsort-Wunsch: ${p.remote}`);
  if (p.anstellung && p.anstellung.length) l.push(`- Anstellungsart: ${p.anstellung.join(', ')}`);
  if (p.rollen) l.push(`- Gewünschte Rollen: ${p.rollen}`);
  if (p.erfahrung) l.push(`- Berufserfahrung: ${p.erfahrung}`);
  if (p.letzteJobs) l.push(`- Bisherige Tätigkeiten: ${p.letzteJobs}`);
  if (p.skills) l.push(`- Skills: ${p.skills}`);
  if (p.ausbildung) l.push(`- Ausbildung: ${p.ausbildung}`);
  if (p.sprachen) l.push(`- Sprachen: ${p.sprachen}`);
  if (p.gehalt) l.push(`- Gehaltswunsch: ${p.gehalt}`);
  if (p.verfuegbar) l.push(`- Verfügbar ab: ${p.verfuegbar}`);
  if (p.ausschluss) l.push(`- Geht gar nicht: ${p.ausschluss}`);
  if (p.frei) l.push(`- Sonstiges: ${p.frei}`);
  return l.join('\n');
}
function profileIsEmpty() {
  return profileSummary().trim().length === 0;
}

function fillProfileForm() {
  PROFILE_FIELDS.forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (el) el.value = state.profile[key] || '';
  });
  document.querySelectorAll('#p_anstellung input[type="checkbox"]').forEach(cb => {
    cb.checked = (state.profile.anstellung || []).includes(cb.value);
  });
  updateCvState();
}

function updateCvState() {
  const el = document.getElementById('cvState');
  if (!el) return;
  const n = (state.profile.cv || '').trim().length;
  el.textContent = n
    ? `Lebenslauf hinterlegt · ${n.toLocaleString('de-DE')} Zeichen`
    : 'kein Lebenslauf hinterlegt';
}

function collectProfileForm() {
  PROFILE_FIELDS.forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (el) state.profile[key] = el.value.trim();
  });
  state.profile.anstellung = Array.from(document.querySelectorAll('#p_anstellung input:checked')).map(cb => cb.value);
}

/* ---------------- KI-Basis ---------------- */
async function deepseek(messages, { json = false, maxTokens = 900 } = {}) {
  const key = (state.settings.apiKey || '').trim();
  if (!key) throw new Error('Kein API-Key – bitte in den Einstellungen eintragen.');

  const body = {
    model: state.settings.model || 'deepseek-chat',
    messages,
    temperature: json ? 0.2 : 0.4,
    max_tokens: maxTokens
  };
  if (json) body.response_format = { type: 'json_object' };

  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`API-Fehler ${res.status}: ${t.slice(0, 160)}`);
  }
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

function parseJSON(raw) {
  let t = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

async function grabPage(url) {
  const attempts = [
    'https://r.jina.ai/' + url,
    'https://api.allorigins.win/raw?url=' + encodeURIComponent(url)
  ];
  for (const u of attempts) {
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      const t = await r.text();
      if (t && t.trim().length > 300) return t.slice(0, 9000);
    } catch (e) { /* nächster Versuch */ }
  }
  throw new Error('Anzeige konnte nicht geladen werden – Portal blockt das Auslesen.');
}

async function extractJob(text, url) {
  const sum = profileSummary();
  const system = 'Du bist ein ehrlicher Job-Match-Analyst. Antworte ausschließlich mit gültigem JSON, ohne Erklärtext, ohne Markdown.';
  const user = `Stellenanzeige:\n"""\n${text}\n"""\n`
    + (url ? `\nLink: ${url}\n` : '')
    + (sum
        ? `\nMein Profil:\n${sum}\n`
        : '\n(Es ist kein Profil hinterlegt – setze match auf null und urteil/pros/cons auf leer.)\n')
    + `\nAntworte mit genau diesem JSON-Schema:\n`
    + `{"firma":"","titel":"","ort":"","remote":"","gehalt":"","aufgaben":["",""],"anforderungen":["",""],`
    + `"match":null,"urteil":"","pros":["",""],"cons":["",""],"eignung":"","luecken":["",""],`
    + `"gehaltMarkt":"","gehaltEmpfehlung":"","gehaltNotiz":"","matchGrund":"","kurzfassung":""}\n\n`
    + `Regeln:\n`
    + `- Unbekanntes = leerer String ""\n`
    + `- ort: Stadt, plus "Remote"/"Hybrid" falls genannt\n`
    + `- remote: "Remote", "Hybrid", "Vor Ort" oder ""\n`
    + `- gehalt: nur wenn in der Anzeige genannt, sonst ""\n`
    + `- aufgaben/anforderungen: je 2-3 kurze Stichpunkte\n`
    + `- match: ganze Zahl 0-10, wie gut die Stelle zum Profil passt (null ohne Profil)\n`
    + `- urteil: exakt "passt", "teilweise" oder "passt nicht"\n`
    + `- pros: 1-3 Punkte, die zu meinem Profil passen (Entfernung, Skills, Gehalt, Remote, Rolle)\n`
    + `- cons: 1-3 Punkte, die nicht passen oder fehlen (z. B. Entfernung über Umkreis, Gehalt zu niedrig, falsche Anstellungsart, fehlende Skills)\n`
    + `- eignung: 3-5 ganze Sätze, detaillierte Einschätzung: warum die Stelle fachlich passt oder nicht, was ich bereits kann, wie gut Entfernung/Remote/Anstellungsart passen, wie meine Chancen in dem Bewerbungsprozess realistisch sind\n`
    + `- luecken: 0-3 Stichpunkte: welche Anforderungen ich nicht oder nur teilweise erfülle\n`
    + `- gehaltMarkt: geschätzte Bruttojahres-Spanne für genau diese Rolle in dieser Region und Branche, Format "38.000–46.000 €" (leer wenn gar nicht einschätzbar)\n`
    + `- gehaltEmpfehlung: genau EIN konkreter Betrag im Format "44.000 €", den ich im Anschreiben als Gehaltsvorstellung nennen sollte. Gewichte: meine Erfahrung und Skills, die Anforderungen der Stelle, die Region, und – falls angegeben – meinen Gehaltswunsch als Anker. Nenne lieber etwas über dem Schnitt, wenn ich die Anforderungen erfülle, und etwas darunter, wenn ich Lücken habe.\n`
    + `- gehaltNotiz: 1 kurzer Satz, wie du den Betrag begründest\n`
    + `- matchGrund: 1 kurzer Satz auf Deutsch\n`
    + `- kurzfassung: max 3 kurze Stichpunkte, getrennt durch \\n, jeweils mit "- " beginnend\n`
    + `- Wenn ein Ausschluss-Kriterium erfüllt ist, setze urteil auf "passt nicht" und nenne es in cons.`;

  const raw = await deepseek(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { json: true, maxTokens: 1300 }
  );
  return parseJSON(raw);
}

async function detectReply(text) {
  const system = 'Du klassifizierst E-Mails aus Bewerbungsprozessen für ein Bewerbungs-Tracking. Antworte ausschließlich mit gültigem JSON, ohne Erklärtext.';
  const user = `E-Mail:\n"""\n${text}\n"""\n\n`
    + `Antworte mit genau diesem JSON:\n`
    + `{"typ":"absage","firma":"","stelle":"","datum":"","notiz":""}\n\n`
    + `Regeln:\n`
    + `- typ: "absage" (Ablehnung), "einladung" (Einladung zum Gespräch), "angebot" (Vertragsangebot), "zusage" (Zusage), "info" (Zwischenstand/Sonstiges)\n`
    + `- firma: Firmenname des Absenders, nur der reine Name\n`
    + `- stelle: Jobtitel, falls genannt, sonst ""\n`
    + `- datum: YYYY-MM-DD, nur wenn in der Mail ein Datum steht, sonst ""\n`
    + `- notiz: 1 kurzer Satz auf Deutsch, was in der Mail steht`;

  const raw = await deepseek(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { json: true, maxTokens: 400 }
  );
  return parseJSON(raw);
}

/* ---------------- Statistics ---------------- */
function stats() {
  const all = state.jobs;
  const submitted = all.filter(j => j.status !== 'entwurf');
  const responded = submitted.filter(j => RESPONDED.includes(j.status));
  const positive = submitted.filter(j => POSITIVE.includes(j.status)).length;
  const rejections = submitted.filter(j => j.status === 'absage').length;
  const open = submitted.filter(j => j.status === 'beworben').length;
  const rate = submitted.length ? Math.round(responded.length / submitted.length * 100) : 0;

  const times = submitted.map(j => daysBetween(j.datum, j.antwort)).filter(v => v !== null);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;

  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    months.push({
      key,
      label: d.toLocaleDateString('de-DE', { month: 'short' }).replace('.', ''),
      n: submitted.filter(j => (j.datum || '').startsWith(key)).length
    });
  }
  const max = Math.max(1, ...months.map(m => m.n));

  return { total: submitted.length, open, positive, rejections, rate, avg, months, max };
}

function renderStats() {
  const s = stats();
  const chart = s.months.map(m =>
    `<div class="bar" title="${m.n} Bewerbungen"><i style="height:${Math.max(4, m.n / s.max * 56)}px"></i><span>${esc(m.label)}</span></div>`
  ).join('');

  $('#stats').innerHTML = `
    <div class="stat pink">
      <div class="k">${s.total}</div>
      <div class="l">Bewerbungen gesamt</div>
    </div>
    <div class="stat">
      <div class="k">${s.open}</div>
      <div class="l">Offen / ohne Antwort</div>
    </div>
    <div class="stat green">
      <div class="k">${s.positive}</div>
      <div class="l">Einladungen</div>
    </div>
    <div class="stat rose">
      <div class="k">${s.rejections}</div>
      <div class="l">Absagen</div>
    </div>
    <div class="stat bars">
      <div class="l" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 10px;font-size:12px">
        <span>Letzte 6 Monate · Quote <strong style="color:var(--pink)">${s.rate}%</strong></span>
        <span>${s.avg !== null ? `Ø Antwort: ${s.avg} Tage` : ''}</span>
      </div>
      <div class="bars">${chart}</div>
    </div>`;
}

/* ---------------- Chips ---------------- */
function renderChips() {
  const counts = { alle: state.jobs.length };
  Object.keys(STATUS).forEach(k => counts[k] = state.jobs.filter(j => j.status === k).length);
  const items = [['alle', 'Alle'], ...Object.entries(STATUS).map(([k, v]) => [k, v.label])];
  $('#chips').innerHTML = items.map(([k, label]) =>
    `<button class="chip ${filter === k ? 'active' : ''}" data-filter="${k}">${esc(label)}${counts[k] ? ` · ${counts[k]}` : ''}</button>`
  ).join('');
}

/* ---------------- List ---------------- */
function visibleJobs() {
  const q = $('#search').value.trim().toLowerCase();
  const list = state.jobs.filter(j => {
    if (filter !== 'alle' && j.status !== filter) return false;
    if (!q) return true;
    return [j.titel, j.firma, j.ort, j.notizen, j.kontakt, j.gehalt].join(' ').toLowerCase().includes(q);
  });
  const sort = $('#sort').value;
  const order = Object.keys(STATUS);
  list.sort((a, b) => {
    if (sort === 'neu') return (b.datum || '').localeCompare(a.datum || '');
    if (sort === 'alt') return (a.datum || '').localeCompare(b.datum || '');
    if (sort === 'firma') return (a.firma || '').localeCompare(b.firma || '', 'de');
    return order.indexOf(a.status) - order.indexOf(b.status);
  });
  return list;
}

function renderList() {
  const list = visibleJobs();
  $('#count').textContent = `${list.length} von ${state.jobs.length} Einträgen`;
  $('#empty').hidden = state.jobs.length > 0;

  $('#list').innerHTML = list.map(j => {
    const st = STATUS[j.status] || STATUS.entwurf;
    const resp = j.antwort ? `Rückmeldung ${fmtDate(j.antwort)}` : '';
    const ai = j.ai || {};
    const badge = ai.urteil || (ai.score !== null && ai.score !== undefined)
      ? verdictHTML(ai.urteil, ai.score) : '';
    return `
      <article class="job s-${j.status}" data-id="${j.id}">
        <div class="job-main">
          <h3>${esc(j.titel || 'Ohne Titel')}</h3>
          <div class="sub">${esc([j.firma, j.ort, j.gehalt].filter(Boolean).join(' · ') || '—')}</div>
          <div class="meta">
            <span class="badge b-${j.status}">${esc(st.label)}</span>
            ${badge}
            <span class="date">${j.datum ? (j.status === 'entwurf' ? 'Angelegt ' : 'Beworben ') + fmtDate(j.datum) : 'kein Datum'}</span>
            ${resp ? `<span class="date">· ${resp}</span>` : ''}
          </div>
        </div>
      </article>`;
  }).join('');
}

function render() {
  renderChips();
  renderStats();
  renderList();
}

/* ---------------- Tabs ---------------- */
function setTab(name) {
  const isProfile = name === 'profile';
  $('#viewList').hidden = isProfile;
  $('#viewProfile').hidden = !isProfile;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $('#fabAdd').hidden = isProfile;
  window.scrollTo({ top: 0 });
}
document.querySelector('.tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
});

/* ---------------- Modals ---------------- */
function openModal(id) { $(id).hidden = false; }
function closeModal(m) { m.hidden = true; }
document.addEventListener('click', (e) => {
  if (e.target.matches('[data-close]')) {
    const m = e.target.closest('.modal');
    if (m) closeModal(m);
  }
  if (e.target.classList.contains('modal')) closeModal(e.target);
});

/* ---------------- Formular ---------------- */
function openForm(job) {
  lastExtract = job && job.ai
    ? {
        score: job.ai.score, urteil: job.ai.urteil, kurzfassung: job.ai.text, grund: job.ai.grund,
        pros: job.ai.pros, cons: job.ai.cons, eignung: job.ai.eignung, luecken: job.ai.luecken,
        gehaltMarkt: job.ai.gehaltMarkt, gehaltEmpfehlung: job.ai.gehaltEmpfehlung,
        gehaltNotiz: job.ai.gehaltNotiz, raw: job.ai.raw
      }
    : null;

  $('#jobModalTitle').textContent = job ? 'Bewerbung bearbeiten' : 'Neue Bewerbung';
  $('#f_id').value = job ? job.id : '';
  $('#f_titel').value = job ? job.titel || '' : '';
  $('#f_firma').value = job ? job.firma || '' : '';
  $('#f_ort').value = job ? job.ort || '' : '';
  $('#f_gehalt').value = job ? job.gehalt || '' : '';
  $('#f_link').value = job ? job.link || '' : '';
  $('#f_paste').value = '';
  $('#f_datum').value = job ? job.datum || '' : today();
  $('#f_status').value = job ? job.status || 'beworben' : 'beworben';
  $('#f_kontakt').value = job ? job.kontakt || '' : '';
  $('#f_notizen').value = job ? job.notizen || '' : '';

  const out = $('#autofillOut');
  if (lastExtract && (lastExtract.kurzfassung || lastExtract.urteil)) {
    out.hidden = false;
    out.innerHTML = `
      <div class="fill-head">
        ${lastExtract.urteil ? verdictHTML(lastExtract.urteil, lastExtract.score) : `<div class="fill-score">${lastExtract.score ?? '–'}<span>/10</span></div>`}
        <div class="fill-grund">${esc(lastExtract.grund || '')}</div>
      </div>
      ${prosConsHTML(lastExtract.pros, lastExtract.cons)}
      ${eignungHTML(lastExtract)}
      ${salaryHTML(lastExtract)}
      ${lastExtract.kurzfassung ? `<pre>${esc(lastExtract.kurzfassung)}</pre>` : ''}`;
  } else {
    out.hidden = true;
    out.innerHTML = '';
  }

  openModal('#jobModal');
  setTimeout(() => $('#f_titel').focus(), 120);
}

async function runAutofill() {
  const url = $('#f_link').value.trim();
  const pasted = $('#f_paste').value.trim();
  const out = $('#autofillOut');

  if (!url && !pasted) { toast('Bitte Job-Link einfügen oder Anzeigentext reinkopieren'); return; }
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }
  if (profileIsEmpty()) toast('Tipp: Profil-Reiter ausfüllen, dann wird der Abgleich genauer', 3800);

  const btn = $('#btnAutofill');
  btn.disabled = true;
  out.hidden = false;
  out.innerHTML = '<span class="loading">Die KI liest die Anzeige …</span>';

  try {
    let text = pasted;
    if (!text && url) {
      out.innerHTML = '<span class="loading">Seite wird geladen …</span>';
      text = await grabPage(url);
    }
    out.innerHTML = '<span class="loading">Abgleich mit deinem Profil …</span>';

    const d = await extractJob(text, url);
    if (d.firma) $('#f_firma').value = d.firma;
    if (d.titel) $('#f_titel').value = d.titel;
    if (d.ort) $('#f_ort').value = d.ort;
    if (d.gehalt) $('#f_gehalt').value = d.gehalt;
    if (!$('#f_datum').value) $('#f_datum').value = today();
    if ($('#f_status').value === 'entwurf') $('#f_status').value = 'beworben';

    const kurz = [
      d.aufgaben && d.aufgaben.length ? 'Aufgaben: ' + d.aufgaben.join(' · ') : '',
      d.anforderungen && d.anforderungen.length ? 'Anforderungen: ' + d.anforderungen.join(' · ') : '',
      d.kurzfassung || ''
    ].filter(Boolean).join('\n');
    const notiz = [
      d.aufgaben && d.aufgaben.length ? 'Aufgaben: ' + d.aufgaben.join('; ') : '',
      d.anforderungen && d.anforderungen.length ? 'Anforderungen: ' + d.anforderungen.join('; ') : '',
      d.gehalt ? 'Gehalt: ' + d.gehalt : ''
    ].filter(Boolean).join('\n');

    if (!$('#f_notizen').value.trim() && notiz) $('#f_notizen').value = notiz;

    lastExtract = {
      text: kurz,
      score: typeof d.match === 'number' ? d.match : null,
      urteil: d.urteil || '',
      pros: d.pros || [],
      cons: d.cons || [],
      eignung: d.eignung || '',
      luecken: d.luecken || [],
      gehaltMarkt: d.gehaltMarkt || '',
      gehaltEmpfehlung: d.gehaltEmpfehlung || '',
      gehaltNotiz: d.gehaltNotiz || '',
      grund: d.matchGrund || '',
      raw: url || ''
    };

    out.innerHTML = `
      <div class="fill-head">
        ${lastExtract.urteil ? verdictHTML(lastExtract.urteil, lastExtract.score) : `<div class="fill-score">${lastExtract.score ?? '–'}<span>/10</span></div>`}
        <div class="fill-grund">${esc(lastExtract.grund || 'Felder wurden ausgefüllt – bitte prüfen.')}</div>
      </div>
      ${prosConsHTML(lastExtract.pros, lastExtract.cons)}
      ${eignungHTML(lastExtract)}
      ${salaryHTML(lastExtract)}
      <pre>${esc(kurz)}</pre>`;
    toast('Ausgefüllt – bitte kurz prüfen');
  } catch (err) {
    out.innerHTML = `<span class="err">${esc(err.message || err)}</span>
      <p class="small muted">Tipp: Anzeigentext oben in das Textfeld kopieren und nochmal „Ausfüllen" drücken.</p>`;
  } finally {
    btn.disabled = false;
  }
}

$('#btnAutofill').addEventListener('click', runAutofill);

/* Schnellprüfung von der Liste aus */
$('#btnQuick').addEventListener('click', async () => {
  const url = $('#qLink').value.trim();
  if (!url) { toast('Bitte einen Job-Link einfügen'); return; }
  const btn = $('#btnQuick');
  btn.disabled = true;
  $('#quickHint').textContent = 'Lädt Anzeige und gleicht mit deinem Profil ab …';
  openForm(null);
  $('#f_link').value = url;
  await runAutofill();
  btn.disabled = false;
  $('#quickHint').textContent = 'Die KI liest die Anzeige und gleicht sie mit deinem Profil ab.';
  $('#qLink').value = '';
});

$('#jobForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('#f_id').value;
  const titel = $('#f_titel').value.trim();
  const firma = $('#f_firma').value.trim();
  if (!titel || !firma) { toast('Stelle und Firma sind Pflicht'); return; }

  const data = {
    titel,
    firma,
    ort: $('#f_ort').value.trim(),
    gehalt: $('#f_gehalt').value.trim(),
    link: $('#f_link').value.trim(),
    datum: $('#f_datum').value || '',
    status: $('#f_status').value,
    kontakt: $('#f_kontakt').value.trim(),
    notizen: $('#f_notizen').value.trim()
  };

  const aiPayload = lastExtract && (lastExtract.text || lastExtract.urteil)
    ? {
        text: lastExtract.text || '',
        score: lastExtract.score ?? null,
        urteil: lastExtract.urteil || '',
        pros: lastExtract.pros || [],
        cons: lastExtract.cons || [],
        eignung: lastExtract.eignung || '',
        luecken: lastExtract.luecken || [],
        gehaltMarkt: lastExtract.gehaltMarkt || '',
        gehaltEmpfehlung: lastExtract.gehaltEmpfehlung || '',
        gehaltNotiz: lastExtract.gehaltNotiz || '',
        grund: lastExtract.grund || '',
        raw: lastExtract.raw || '',
        date: today()
      }
    : null;

  if (id) {
    const job = state.jobs.find(j => j.id === id);
    const oldStatus = job.status;
    Object.assign(job, data);
    if (aiPayload) job.ai = aiPayload;
    if (oldStatus !== data.status) {
      job.events = job.events || [];
      job.events.push({ d: today(), text: `Status: ${STATUS[oldStatus]?.label || oldStatus} → ${STATUS[data.status].label}` });
      if (RESPONDED.includes(data.status) && !job.antwort) job.antwort = today();
      if (!RESPONDED.includes(data.status)) job.antwort = '';
    }
    job.updated = new Date().toISOString();
  } else {
    state.jobs.push({
      id: uid(),
      ...data,
      antwort: RESPONDED.includes(data.status) ? today() : '',
      ai: aiPayload,
      events: [{ d: today(), text: 'Eintrag erstellt' }],
      created: new Date().toISOString()
    });
  }
  saveJobs();
  closeModal($('#jobModal'));
  render();
  toast(id ? 'Gespeichert' : 'Bewerbung hinzugefügt');
});

/* ---------------- Detail ---------------- */
function openDetail(id) {
  const j = state.jobs.find(x => x.id === id);
  if (!j) return;
  currentId = id;
  const st = STATUS[j.status] || STATUS.entwurf;
  const d = daysBetween(j.datum, j.antwort);
  const events = (j.events || []).slice().reverse();
  const ai = j.ai || {};

  $('#d_titel').textContent = j.titel || 'Ohne Titel';
  $('#detailBody').innerHTML = `
    <div class="row"><span>Firma</span><span>${esc(j.firma || '—')}</span></div>
    <div class="row"><span>Ort</span><span>${esc(j.ort || '—')}</span></div>
    ${j.gehalt ? `<div class="row"><span>Gehalt</span><span>${esc(j.gehalt)}</span></div>` : ''}
    <div class="row"><span>Status</span><span><span class="badge b-${j.status}">${esc(st.label)}</span></span></div>
    <div class="row"><span>${j.status === 'entwurf' ? 'Angelegt am' : 'Beworben am'}</span><span>${fmtDate(j.datum)}</span></div>
    <div class="row"><span>Rückmeldung am</span><span>${fmtDate(j.antwort)}${d !== null ? ` · nach ${d} Tagen` : ''}</span></div>
    ${j.kontakt ? `<div class="row"><span>Kontakt</span><span>${esc(j.kontakt)}</span></div>` : ''}
    ${j.link ? `<div class="row"><span>Anzeige</span><span><a href="${esc(j.link)}" target="_blank" rel="noopener">öffnen ↗</a></span></div>` : ''}
    ${j.notizen ? `<h4>Notizen</h4><div class="note">${esc(j.notizen)}</div>` : ''}
    ${(ai.urteil || ai.text) ? `<h4>KI-Abgleich ${ai.urteil ? verdictHTML(ai.urteil, ai.score) : ''}</h4>
      ${ai.grund ? `<p class="small muted" style="margin:0 0 4px">${esc(ai.grund)}</p>` : ''}
      ${prosConsHTML(ai.pros, ai.cons)}
      ${eignungHTML(ai)}
      ${salaryHTML(ai)}
      ${ai.text ? `<div class="note" style="margin-top:9px">${esc(ai.text)}</div>` : ''}` : ''}
    ${j.anschreiben && j.anschreiben.text ? `<h4>Anschreiben${j.anschreiben.date ? ' · ' + fmtDate(j.anschreiben.date) : ''}</h4>
      <div class="letter-block">${esc(j.anschreiben.text)}</div>
      <div class="letter-tools"><button class="btn ghost sm-btn" id="btnCopyLetter">Kopieren</button></div>` : ''}
    ${events.length ? `<h4>Verlauf</h4><ul class="timeline">${events.map(ev => `<li>${fmtDate(ev.d)} · ${esc(ev.text)}</li>`).join('')}</ul>` : ''}
  `;
  openModal('#detailModal');
  const copyBtn = $('#btnCopyLetter');
  if (copyBtn) copyBtn.addEventListener('click', () => copyText(j.anschreiben.text));
}

$('#btnEdit').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  closeModal($('#detailModal'));
  openForm(j);
});

$('#btnDelete').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j) return;
  if (!confirm(`"${j.titel}" bei ${j.firma} wirklich löschen?`)) return;
  state.jobs = state.jobs.filter(x => x.id !== currentId);
  saveJobs();
  closeModal($('#detailModal'));
  render();
  toast('Gelöscht');
});

/* ---------------- KI im Detail ---------------- */
$('#btnAI').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j) return;
  $('#aiSource').textContent = j.link ? `Quelle: ${j.link}` : 'Kein Link hinterlegt – Text bitte einfügen.';
  $('#aiText').value = (j.ai && j.ai.raw) || '';
  const ai = j.ai || {};
  const txt = [
    ai.grund,
    (ai.pros || []).map(p => '✓ ' + p).join('\n'),
    (ai.cons || []).map(c => '✕ ' + c).join('\n'),
    ai.eignung,
    (ai.luecken || []).map(l => '! ' + l).join('\n'),
    ai.gehaltMarkt ? 'Branchenspanne (geschätzt): ' + ai.gehaltMarkt : '',
    ai.gehaltEmpfehlung ? 'Empfehlung fürs Anschreiben: ' + ai.gehaltEmpfehlung : '',
    ai.gehaltNotiz,
    ai.text
  ].filter(Boolean).join('\n');
  $('#aiOut').hidden = !txt;
  $('#aiOut').textContent = txt;
  closeModal($('#detailModal'));
  openModal('#aiModal');
});

$('#btnFetch').addEventListener('click', async () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j || !j.link) { toast('Kein Link hinterlegt'); return; }
  const btn = $('#btnFetch');
  btn.disabled = true; btn.textContent = 'Lade …';
  try {
    $('#aiText').value = await grabPage(j.link);
    toast('Anzeige geladen');
  } catch (err) {
    toast('Seite konnte nicht geladen werden – Text bitte einfügen', 4000);
  } finally {
    btn.disabled = false; btn.textContent = 'Seite laden';
  }
});

$('#btnRun').addEventListener('click', async () => {
  const j = state.jobs.find(x => x.id === currentId);
  const text = $('#aiText').value.trim();
  if (!text) { toast('Bitte erst den Anzeigentext einfügen oder Seite laden'); return; }
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }

  const btn = $('#btnRun');
  const out = $('#aiOut');
  btn.disabled = true; btn.textContent = 'Denke …';
  out.hidden = false; out.innerHTML = '<span class="loading">Die KI analysiert die Anzeige …</span>';

  try {
    const d = await extractJob(text, j ? j.link : '');
    const kurz = [
      d.aufgaben && d.aufgaben.length ? 'Aufgaben: ' + d.aufgaben.join(' · ') : '',
      d.anforderungen && d.anforderungen.length ? 'Anforderungen: ' + d.anforderungen.join(' · ') : '',
      d.gehalt ? 'Gehalt: ' + d.gehalt : '',
      d.kurzfassung || ''
    ].filter(Boolean).join('\n');

    out.innerHTML = `${verdictHTML(d.urteil, typeof d.match === 'number' ? d.match : null)}
      ${d.matchGrund ? `<p class="small muted" style="margin:6px 0 0">${esc(d.matchGrund)}</p>` : ''}
      ${prosConsHTML(d.pros, d.cons)}
      ${eignungHTML({ eignung: d.eignung, luecken: d.luecken })}
      ${salaryHTML({ gehaltMarkt: d.gehaltMarkt, gehaltEmpfehlung: d.gehaltEmpfehlung, gehaltNotiz: d.gehaltNotiz })}
      <pre style="white-space:pre-wrap;margin:9px 0 0">${esc(kurz)}</pre>`;

    if (j) {
      j.ai = {
        text: kurz,
        score: typeof d.match === 'number' ? d.match : null,
        urteil: d.urteil || '',
        pros: d.pros || [],
        cons: d.cons || [],
        eignung: d.eignung || '',
        luecken: d.luecken || [],
        gehaltMarkt: d.gehaltMarkt || '',
        gehaltEmpfehlung: d.gehaltEmpfehlung || '',
        gehaltNotiz: d.gehaltNotiz || '',
        grund: d.matchGrund || '',
        raw: text,
        date: today()
      };
      if (d.gehalt && !j.gehalt) j.gehalt = d.gehalt;
      j.events = j.events || [];
      j.events.push({ d: today(), text: 'KI-Abgleich erstellt' });
      saveJobs();
      render();
    }
  } catch (err) {
    out.innerHTML = `<span class="err">Fehler: ${esc(err.message || err)}</span>`;
  } finally {
    btn.disabled = false; btn.textContent = 'Analysieren';
  }
});

/* ---------------- Antwort-E-Mail ---------------- */
$('#btnMail').addEventListener('click', () => {
  $('#mailText').value = '';
  $('#mailOut').hidden = true;
  mailResult = null;
  openModal('#mailModal');
});

function findJobByFirma(firma, stelle) {
  const norm = (s = '') => String(s).toLowerCase().replace(/gmbh|ag|kg|ug|ohg|mbh|& co|\./g, '').replace(/[^a-zäöüß ]/g, '').trim();
  const f = norm(firma);
  if (!f) return null;
  let hit = state.jobs.find(j => norm(j.firma) === f);
  if (hit) return hit;
  hit = state.jobs.find(j => norm(j.firma).includes(f) || f.includes(norm(j.firma)));
  if (hit) return hit;
  const s = norm(stelle);
  if (s) {
    hit = state.jobs.find(j => norm(j.titel).includes(s) || s.includes(norm(j.titel)));
  }
  return hit || null;
}

$('#btnMailRun').addEventListener('click', async () => {
  const text = $('#mailText').value.trim();
  if (text.length < 20) { toast('Bitte den E-Mail-Text einfügen'); return; }
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }

  const btn = $('#btnMailRun');
  const out = $('#mailOut');
  btn.disabled = true; btn.textContent = 'Erkenne …';
  out.hidden = false; out.innerHTML = '<span class="loading">Die KI liest die Mail …</span>';

  try {
    const d = await detectReply(text);
    const job = findJobByFirma(d.firma, d.stelle);
    const typLabel = { absage: 'Absage', einladung: 'Einladung zum Gespräch', angebot: 'Angebot', zusage: 'Zusage', info: 'Zwischenstand' }[d.typ] || d.typ;
    const newStatus = MAIL_TYP[d.typ] || null;

    mailResult = { d, jobId: job ? job.id : null, newStatus };

    out.innerHTML = `
      <div class="mail-card">
        <div class="mail-line"><span>Typ</span><strong>${esc(typLabel)}</strong></div>
        <div class="mail-line"><span>Firma</span><strong>${esc(d.firma || '—')}</strong></div>
        ${d.stelle ? `<div class="mail-line"><span>Stelle</span><strong>${esc(d.stelle)}</strong></div>` : ''}
        <div class="mail-line"><span>Datum</span><strong>${fmtDate(d.datum || today())}</strong></div>
        ${d.notiz ? `<p class="small muted" style="margin:8px 0 0">${esc(d.notiz)}</p>` : ''}
        <div class="mail-line" style="margin-top:10px"><span>Eintrag</span>
          <strong>${job ? esc(job.titel + ' · ' + job.firma) : 'kein passender Eintrag gefunden'}</strong></div>
      </div>
      <div class="ai-actions" style="margin-top:12px">
        ${job ? `<button class="btn primary" id="btnMailApply">Status übernehmen</button>` : ''}
        <button class="btn ghost" id="btnMailNew">Als neue Bewerbung anlegen</button>
      </div>`;

    const apply = $('#btnMailApply');
    if (apply) apply.addEventListener('click', applyMailResult);
    $('#btnMailNew').addEventListener('click', () => {
      closeModal($('#mailModal'));
      openForm(null);
      $('#f_firma').value = d.firma || '';
      $('#f_titel').value = d.stelle || '';
      $('#f_notizen').value = d.notiz || '';
    });
  } catch (err) {
    out.innerHTML = `<span class="err">Fehler: ${esc(err.message || err)}</span>`;
  } finally {
    btn.disabled = false; btn.textContent = 'Erkennen';
  }
});

function applyMailResult() {
  if (!mailResult) return;
  const { d, jobId, newStatus } = mailResult;
  const job = state.jobs.find(j => j.id === jobId);
  if (!job) return;

  const datum = d.datum || today();
  const old = job.status;

  if (newStatus && newStatus !== old) {
    job.status = newStatus;
    job.antwort = datum;
    job.events = job.events || [];
    job.events.push({ d: datum, text: `Status: ${STATUS[old]?.label || old} → ${STATUS[newStatus].label} (per E-Mail erkannt)` });
  } else {
    if (newStatus) job.antwort = datum;
    job.events = job.events || [];
    job.events.push({ d: datum, text: 'E-Mail: ' + (d.notiz || 'Zwischenstand') });
  }
  if (d.notiz) {
    job.notizen = (job.notizen ? job.notizen + '\n' : '') + `[${fmtDate(datum)}] ${d.notiz}`;
  }
  saveJobs();
  render();
  closeModal($('#mailModal'));
  toast(newStatus && newStatus !== old ? `Status gesetzt: ${STATUS[newStatus].label}` : 'Notiz gespeichert');
  mailResult = null;
}

/* ---------------- Lebenslauf (PDF auslesen) ---------------- */
$('#btnCvUpload').addEventListener('click', () => $('#cvFile').click());

$('#cvFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const btn = $('#btnCvUpload');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'Lese PDF …';
  try {
    const text = await pdfToText(f);
    if (!text.trim()) throw new Error('kein Text gefunden (evtl. gescanntes PDF)');
    const el = $('#p_cv');
    el.value = (el.value.trim() ? el.value.trim() + '\n\n' : '') + text.trim();
    collectProfileForm();
    saveProfile();
    updateCvState();
    toast('Lebenslauf eingelesen – bitte kurz prüfen');
  } catch (err) {
    toast('PDF nicht lesbar: ' + (err.message || err), 4500);
  } finally {
    btn.disabled = false; btn.textContent = old;
    e.target.value = '';
  }
});

async function pdfToText(file) {
  const lib = window.pdfjsLib;
  if (!lib) throw new Error('PDF-Modul nicht geladen (Internet nötig)');
  lib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const buf = await file.arrayBuffer();
  const pdf = await lib.getDocument({ data: buf }).promise;
  let out = '';
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    out += content.items.map(i => i.str).join(' ') + '\n';
  }
  return out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------------- Anschreiben ---------------- */
let letterJobId = null;

async function copyText(t) {
  try {
    await navigator.clipboard.writeText(t);
    toast('Kopiert');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = t;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('Kopiert');
  }
}

function letterContext(job) {
  const ai = job.ai || {};
  const l = [];
  l.push('Firma: ' + job.firma);
  l.push('Stelle: ' + job.titel);
  if (job.ort) l.push('Ort: ' + job.ort);
  if (job.gehalt) l.push('Gehalt in der Anzeige: ' + job.gehalt);
  if (job.kontakt) l.push('Ansprechpartner: ' + job.kontakt);
  if (ai.gehaltEmpfehlung) l.push('Passende Gehaltsvorstellung: ' + ai.gehaltEmpfehlung);
  if (job.notizen) l.push('Aus der Anzeige:\n' + job.notizen);
  if (ai.text) l.push('Zusammenfassung:\n' + ai.text);
  if (ai.eignung) l.push('Einschätzung:\n' + ai.eignung);
  if ((ai.pros || []).length) l.push('Passt gut: ' + ai.pros.join('; '));
  if ((ai.luecken || []).length) l.push('Diese Anforderungen erfülle ich nicht (nicht erfinden!): ' + ai.luecken.join('; '));
  return l.join('\n');
}

async function generateLetter(job) {
  const cv = (state.profile.cv || '').trim();
  const ton = $('#letterTon').value;
  const lenSpec = { kurz: 'ca. 150 Wörter', mittel: 'ca. 250 Wörter', lang: 'ca. 350 Wörter' }[$('#letterLen').value] || 'ca. 250 Wörter';
  const p = state.profile;
  const kontakt = [p.name, p.strasse, p.plzort, p.telefon, p.email].filter(Boolean).join(', ');

  const system = 'Du bist ein erfahrener Personalberater und schreibst Anschreiben, die wie von einem Menschen geschrieben klingen. Antworte ausschließlich mit gültigem JSON, ohne Erklärtext.';

  const user = 'Schreibe ein Anschreiben für genau diese Stelle.\n\n'
    + '=== STELLE ===\n' + letterContext(job) + '\n\n'
    + '=== MEIN LEBENSLAUF (einzige Quelle für meine Qualifikationen) ===\n' + (cv || '(kein Lebenslauf hinterlegt)') + '\n\n'
    + '=== MEINE ANGABEN ===\n' + profileSummary() + '\n'
    + (kontakt ? '- Kontaktdaten: ' + kontakt + '\n' : '')
    + '\n=== REGELN ZU FAKTEN ===\n'
    + '- Nutze ausschließlich Fakten aus dem Lebenslauf und meinen Angaben. Erfinde NICHTS: keine Arbeitgeber, Stationen, Abschlüsse, Jahreszahlen, Zahlen, Zertifikate, Skills oder Erfolge.\n'
    + '- Fehlt eine geforderte Qualifikation: nicht behaupten, sondern weglassen oder höchstens ehrlich als aktuell im Aufbau nennen, wenn der Lebenslauf das hergibt.\n'
    + '- Wenn der Name im Lebenslauf steht, nutze ihn; sonst lass die Unterschrift weg.\n\n'
    + '=== REGELN ZUM SCHREIBSTIL (muss wie ein Mensch klingen) ===\n'
    + '- VERBOTEN: hiermit bewerbe ich mich, mit großem Interesse, spannende Aufgabe, dynamisches Team, in Ihrem Unternehmen, ich bin überzeugt, ich bringe ... mit, leidenschaftlich, perfekt abrunden, mehr als zwei Adjektive hintereinander.\n'
    + '- Kein Bewerbungs-Sprech, keine Superlative, keine Werbefloskeln, keine Aufzählungen im Brief.\n'
    + '- Wechsle lange und kurze Sätze. Aktiv statt Passiv. Konkret statt allgemein.\n'
    + '- Nenne 2 konkrete Bezüge zur Anzeige (Aufgabe oder Anforderung, die wirklich drinsteht) und 1-2 konkrete Belege aus dem Lebenslauf (Station, Aufgabe, Ergebnis).\n'
    + '- Keine Wiederholung des Betreffs im Text.\n\n'
    + '=== FORM ===\n'
    + '- Betreff: Bewerbung als <Stelle> (plus Referenznummer, falls in der Anzeige genannt)\n'
    + '- Anrede: Ansprechpartner falls bekannt, sonst Sehr geehrte Damen und Herren\n'
    + '- 3 Absätze: (1) konkreter Einstieg mit Bezug zu Stelle und Firma (2) was ich kann, mit Belegen aus dem Lebenslauf (3) warum es passt plus Verfügbarkeit/Ausblick\n'
    + '- Grußformel: Mit freundlichen Grüßen\n'
    + '- Ton: ' + ton + '. Länge: ' + lenSpec + '.\n\n'
    + 'Antworte mit genau diesem JSON:\n'
    + '{"betreff":"","anrede":"","absaetze":["","",""],"grussformel":"Mit freundlichen Grüßen"}';

  const raw = await deepseek(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { json: true, maxTokens: 1500 }
  );
  const d = parseJSON(raw);
  return {
    betreff: String(d.betreff || '').trim(),
    anrede: String(d.anrede || 'Sehr geehrte Damen und Herren,').trim(),
    absaetze: (d.absaetze || []).map(a => String(a).trim()).filter(Boolean),
    grussformel: String(d.grussformel || 'Mit freundlichen Grüßen').trim()
  };
}

function composeLetter(d) {
  const name = (state.profile.name || '').trim();
  const parts = [d.anrede, '', d.absaetze.join('\n\n'), '', d.grussformel];
  if (name) parts.push(name);
  return parts.join('\n');
}

$('#btnLetter').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === currentId);
  if (!j) return;
  letterJobId = j.id;
  $('#letterFor').textContent = j.titel + ' · ' + j.firma;
  $('#letterBetreff').value = (j.anschreiben && j.anschreiben.betreff) || ('Bewerbung als ' + j.titel);
  $('#letterText').value = (j.anschreiben && j.anschreiben.text) || '';
  if (j.anschreiben && j.anschreiben.ton) $('#letterTon').value = j.anschreiben.ton;
  $('#letterHint').textContent = (state.profile.cv || '').trim()
    ? 'Die KI nutzt nur deinen Lebenslauf und diese Anzeige – sie erfindet keine Stationen oder Skills.'
    : 'Ohne Lebenslauf im Profil schreibt die KI nur allgemein. Trag ihn im Profil-Reiter ein (auch per PDF).';
  closeModal($('#detailModal'));
  openModal('#letterModal');
});

$('#btnLetterRun').addEventListener('click', async () => {
  const j = state.jobs.find(x => x.id === letterJobId);
  if (!j) return;
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }
  if (!(state.profile.cv || '').trim()) toast('Tipp: Lebenslauf im Profil hinterlegen, dann wird es persönlicher', 4000);

  const btn = $('#btnLetterRun');
  const area = $('#letterText');
  btn.disabled = true; btn.textContent = 'Schreibe …';
  area.value = '';

  try {
    const d = await generateLetter(j);
    if (d.betreff) $('#letterBetreff').value = d.betreff;
    area.value = composeLetter(d);
    area.focus();
    toast('Fertig – du kannst es direkt bearbeiten');
  } catch (err) {
    toast('Fehler: ' + (err.message || err), 4500);
  } finally {
    btn.disabled = false; btn.textContent = 'Anschreiben erstellen';
  }
});

$('#btnLetterCopy').addEventListener('click', () => {
  const t = $('#letterText').value.trim();
  if (!t) { toast('Noch kein Text'); return; }
  copyText(t);
});

$('#btnLetterSave').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === letterJobId);
  const text = $('#letterText').value.trim();
  if (!j) return;
  if (!text) { toast('Noch kein Text zum Speichern'); return; }
  j.anschreiben = { betreff: $('#letterBetreff').value.trim(), text: text, ton: $('#letterTon').value, date: today() };
  j.events = j.events || [];
  j.events.push({ d: today(), text: 'Anschreiben erstellt' });
  saveJobs();
  render();
  closeModal($('#letterModal'));
  toast('Anschreiben gespeichert');
});

/* ---------------- PDF im ATS-Format ---------------- */
function slug(s) {
  const t = String(s || '')
    .replace(/[äÄ]/g, 'ae').replace(/[öÖ]/g, 'oe').replace(/[üÜ]/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return t || 'Bewerbung';
}

function buildLetterPDF(job, betreff, body) {
  const Ctor = window.jspdf && window.jspdf.jsPDF;
  if (!Ctor) throw new Error('PDF-Modul nicht geladen (Internet nötig)');
  const p = state.profile;
  const doc = new Ctor({ unit: 'mm', format: 'a4' });
  const M = 25;
  const W = 210 - M * 2;
  let y = 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  const abs = [p.name, p.strasse, p.plzort].filter(Boolean);
  const kont = [p.telefon, p.email].filter(Boolean).join('  ·  ');
  if (kont) abs.push(kont);
  abs.forEach(l => { doc.text(l, M, y); y += 4.4; });

  y += 7;
  doc.setFontSize(10.5);
  doc.setTextColor(0, 0, 0);
  const empf = [];
  const ansprech = String(job.kontakt || '').split(/[,;]/)[0].trim();
  if (ansprech) empf.push(ansprech);
  if (job.firma) empf.push(job.firma);
  if (job.ort) empf.push(String(job.ort).split('/')[0].trim());
  empf.forEach(l => { doc.text(l, M, y); y += 5; });

  y += 8;
  const heute = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' });
  doc.text((p.wohnort ? p.wohnort + ', ' : '') + heute, M, y);
  y += 11;

  if (betreff) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.splitTextToSize(betreff, W).forEach(l => { doc.text(l, M, y); y += 5.4; });
    doc.setFont('helvetica', 'normal');
    y += 3.2;
  }

  doc.setFontSize(11);
  const paras = String(body).split(/\n\s*\n/).map(t => t.trim()).filter(Boolean);
  paras.forEach(para => {
    doc.splitTextToSize(para, W).forEach(line => {
      if (y > 272) { doc.addPage(); y = 20; }
      doc.text(line, M, y);
      y += 5.5;
    });
    y += 3.2;
  });

  doc.save('Anschreiben_' + slug(job.firma) + '_' + slug(job.titel) + '.pdf');
}

$('#btnLetterPdf').addEventListener('click', () => {
  const j = state.jobs.find(x => x.id === letterJobId);
  if (!j) return;
  const body = $('#letterText').value.trim();
  if (!body) { toast('Erst ein Anschreiben erstellen'); return; }
  try {
    buildLetterPDF(j, $('#letterBetreff').value.trim(), body);
    toast('PDF erstellt – schau in deine Downloads');
  } catch (err) {
    toast('PDF-Fehler: ' + (err.message || err), 4500);
  }
});

/* ---------------- Profil-Events ---------------- */
const profileView = $('#viewProfile');
profileView.addEventListener('input', () => {
  collectProfileForm();
  updateCvState();
  clearTimeout(saveProfileTimer);
  $('#profileState').textContent = 'Speichern …';
  saveProfileTimer = setTimeout(() => {
    saveProfile();
    $('#profileState').textContent = 'Automatisch gespeichert ✓';
  }, 450);
});
profileView.addEventListener('change', () => {
  collectProfileForm();
  updateCvState();
  saveProfile();
  $('#profileState').textContent = 'Automatisch gespeichert ✓';
});

$('#btnProfileDemo').addEventListener('click', () => {
  if (!confirm('Beispieldaten ins Profil einsetzen? Deine aktuellen Angaben werden überschrieben.')) return;
  Object.assign(state.profile, {
    wohnort: 'Köln',
    umkreis: '30',
    remote: 'Hybrid bevorzugt',
    anstellung: ['Vollzeit'],
    rollen: 'Mediengestalter, Social Media Manager, Content Creator',
    erfahrung: '2 Jahre',
    gehalt: 'ab 40.000 €',
    letzteJobs: '2023–2025 Grafikdesign im Einzelhandel (eigene Social-Media-Inhalte)',
    skills: 'Adobe Photoshop, Illustrator, InDesign, Figma, Canva, Videobearbeitung, Content-Erstellung',
    ausbildung: 'Ausbildung Mediengestalterin Digital und Print, 2023',
    sprachen: 'Deutsch (Muttersprache), Englisch B1',
    verfuegbar: 'sofort',
    ausschluss: 'Callcenter, Nachtarbeit, Zeitarbeit, Pendeln über 45 km',
    frei: 'Suche einen festen Job mit geregelten Zeiten'
  });
  fillProfileForm();
  saveProfile();
  toast('Beispiel-Profil eingesetzt');
});

/* ---------------- Einstellungen ---------------- */
$('#btnSettings').addEventListener('click', () => {
  $('#s_key').value = state.settings.apiKey || '';
  openModal('#settingsModal');
});

$('#btnSaveSettings').addEventListener('click', () => {
  state.settings.apiKey = $('#s_key').value.trim();
  saveSettings();
  closeModal($('#settingsModal'));
  toast('Einstellungen gespeichert');
});

$('#btnExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({
    jobs: state.jobs,
    profile: state.profile
  }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bewerbungen-backup-${today()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#btnImport').addEventListener('click', () => $('#fileImport').click());

$('#fileImport').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const jobs = Array.isArray(data) ? data : data.jobs;
    if (!Array.isArray(jobs)) throw new Error('Format unbekannt');
    state.jobs = jobs;
    saveJobs();
    if (data.profile && typeof data.profile === 'object') {
      Object.assign(state.profile, data.profile);
      saveProfile();
      fillProfileForm();
    }
    render();
    closeModal($('#settingsModal'));
    toast(`${jobs.length} Einträge importiert`);
  } catch (err) {
    toast('Import fehlgeschlagen: ' + err.message, 4000);
  }
  e.target.value = '';
});

/* ---------------- Events ---------------- */
$('#fabAdd').addEventListener('click', () => openForm(null));
$('#search').addEventListener('input', renderList);
$('#sort').addEventListener('change', renderList);

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  filter = b.dataset.filter;
  renderChips();
  renderList();
});

$('#list').addEventListener('click', (e) => {
  const card = e.target.closest('.job');
  if (card) openDetail(card.dataset.id);
});

$('#qLink').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#btnQuick').click(); }
});

/* ---------------- Start ---------------- */
load();
fillProfileForm();
render();

/* Intro-Animation */
const splashEl = $('#splash');
if (splashEl) {
  const hideSplash = () => {
    if (!splashEl.isConnected) return;
    splashEl.classList.add('hide');
    setTimeout(() => splashEl.remove(), 400);
  };
  splashEl.addEventListener('click', hideSplash);
  setTimeout(hideSplash, 2300);
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
