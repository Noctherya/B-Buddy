/* ================= Bewerbungs-Tracker ================= */

const LS_JOBS = 'bt.jobs.v1';
const LS_SET = 'bt.settings.v1';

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

let state = {
  jobs: [],
  settings: { apiKey: '', profil: '', model: 'deepseek-chat' }
};
let filter = 'alle';
let currentId = null;
let lastExtract = null;   // Ergebnis vom KI-Ausfüllen im Formular
let mailResult = null;    // Ergebnis der Mail-Erkennung

/* ---------------- Storage ---------------- */
function load() {
  try { state.jobs = JSON.parse(localStorage.getItem(LS_JOBS) || '[]'); } catch { state.jobs = []; }
  try { Object.assign(state.settings, JSON.parse(localStorage.getItem(LS_SET) || '{}')); } catch {}
}
function saveJobs() { localStorage.setItem(LS_JOBS, JSON.stringify(state.jobs)); }
function saveSettings() { localStorage.setItem(LS_SET, JSON.stringify(state.settings)); }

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

const PROFILE_HINT = () => state.settings.profil
  ? `\n\nMein Profil (für den Match-Score):\n${state.settings.profil}`
  : '\n\n(Es ist kein Profil hinterlegt – setze "match" dann auf null.)';

async function extractJob(text, url) {
  const system = 'Du extrahierst Daten aus Stellenanzeigen. Antworte ausschließlich mit gültigem JSON, ohne Erklärtext, ohne Markdown.';
  const user = `Stellenanzeige:\n"""\n${text}\n"""\n`
    + (url ? `\nLink: ${url}\n` : '')
    + PROFILE_HINT()
    + `\n\nAntworte mit genau diesem JSON-Schema:\n`
    + `{"firma":"","titel":"","ort":"","gehalt":"","aufgaben":["",""],"anforderungen":["",""],"match":null,"matchGrund":"","kurzfassung":""}\n\n`
    + `Regeln:\n`
    + `- Unbekanntes = leerer String ""\n`
    + `- ort: Stadt + "Remote"/"Hybrid", falls genannt\n`
    + `- gehalt: nur wenn in der Anzeige genannt, sonst ""\n`
    + `- aufgaben/anforderungen: je 2-3 kurze Stichpunkte\n`
    + `- match: ganze Zahl 0-10 (wie gut passt die Stelle zum Profil), null ohne Profil\n`
    + `- matchGrund: 1 kurzer Satz auf Deutsch\n`
    + `- kurzfassung: max 3 kurze Stichpunkte, getrennt durch \\n, jeweils mit "- " beginnend`;

  const raw = await deepseek(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { json: true, maxTokens: 800 }
  );
  return parseJSON(raw);
}

async function detectReply(text) {
  const system = 'Du klassifizierst E-Mails aus Bewerbungsprozessen für ein Bewerbungs-Tracking. Antworte ausschließlich mit gültigem JSON, ohne Erklärtext.';
  const user = `E-Mail:\n"""\n${text}\n"""\n\n`
    + `Antworte mit genau diesem JSON:\n`
    + `{"typ":"absage","firma":"","stelle":"","datum":"","notiz":""}\n\n`
    + `Regeln:\n`
    + `- typ: "absage" (Ablehnung), "einladung" (Einladung zum Gespräch/Vorstellungsgespräch), "angebot" (Vertragsangebot), "zusage" (Stellenangebot/Zusage), "info" (Zwischenstand, Bestätigung, Sonstiges)\n`
    + `- firma: Firmenname des Absenders/Unternehmens, nur der reine Name\n`
    + `- stelle: Jobtitel, falls genannt, sonst ""\n`
    + `- datum: YYYY-MM-DD, nur wenn in der Mail ein Datum der Rückmeldung steht, sonst ""\n`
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
    const score = (j.ai && j.ai.score !== null && j.ai.score !== undefined)
      ? `<span class="score ${scoreClass(j.ai.score)}">${j.ai.score}/10</span>` : '';
    return `
      <article class="job s-${j.status}" data-id="${j.id}">
        <div class="job-main">
          <h3>${esc(j.titel || 'Ohne Titel')}</h3>
          <div class="sub">${esc([j.firma, j.ort, j.gehalt].filter(Boolean).join(' · ') || '—')}</div>
          <div class="meta">
            <span class="badge b-${j.status}">${esc(st.label)}</span>
            ${score}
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
  lastExtract = job && job.ai ? { score: job.ai.score, kurzfassung: job.ai.text, grund: job.ai.grund } : null;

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
  if (lastExtract && lastExtract.kurzfassung) {
    out.hidden = false;
    out.innerHTML = `<div class="fill-score">${lastExtract.score ?? '–'}<span>/10</span></div>
      <pre>${esc(lastExtract.kurzfassung)}</pre>`;
  } else {
    out.hidden = true;
    out.innerHTML = '';
  }

  openModal('#jobModal');
  setTimeout(() => $('#f_titel').focus(), 120);
}

$('#btnAutofill').addEventListener('click', async () => {
  const url = $('#f_link').value.trim();
  const pasted = $('#f_paste').value.trim();
  const out = $('#autofillOut');

  if (!url && !pasted) { toast('Bitte Job-Link einfügen oder Anzeigentext reinkopieren'); return; }
  if (!state.settings.apiKey) { toast('Kein API-Key – bitte in den Einstellungen eintragen', 4000); return; }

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
    out.innerHTML = '<span class="loading">Werte werden extrahiert …</span>';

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
      grund: d.matchGrund || '',
      aufgaben: d.aufgaben || [],
      anforderungen: d.anforderungen || [],
      raw: url ? url : ''
    };

    out.innerHTML = `
      <div class="fill-head">
        <div class="fill-score">${lastExtract.score !== null ? lastExtract.score : '–'}<span>/10</span></div>
        <div class="fill-grund">${esc(d.matchGrund || 'Felder wurden ausgefüllt – bitte prüfen.')}</div>
      </div>
      <pre>${esc(kurz)}</pre>`;
    toast('Ausgefüllt – bitte kurz prüfen');
  } catch (err) {
    out.innerHTML = `<span class="err">${esc(err.message || err)}</span>
      <p class="small muted">Tipp: Anzeigentext oben in das Textfeld kopieren und nochmal „Ausfüllen" drücken.</p>`;
  } finally {
    btn.disabled = false;
  }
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

  const aiPayload = lastExtract && lastExtract.text
    ? { text: lastExtract.text, score: lastExtract.score, grund: lastExtract.grund, raw: lastExtract.raw || '', date: today() }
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
  const score = (j.ai && j.ai.score !== null && j.ai.score !== undefined)
    ? `<span class="score ${scoreClass(j.ai.score)}">${j.ai.score}/10</span>` : '';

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
    ${score || (j.ai && j.ai.text) ? `<h4>KI-Analyse ${score}</h4>
      ${j.ai.grund ? `<p class="small muted" style="margin:0 0 8px">${esc(j.ai.grund)}</p>` : ''}
      ${j.ai.text ? `<div class="note">${esc(j.ai.text)}</div>` : ''}` : ''}
    ${events.length ? `<h4>Verlauf</h4><ul class="timeline">${events.map(ev => `<li>${fmtDate(ev.d)} · ${esc(ev.text)}</li>`).join('')}</ul>` : ''}
  `;
  openModal('#detailModal');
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
  $('#aiOut').hidden = !(j.ai && j.ai.text);
  $('#aiOut').textContent = (j.ai && [j.ai.grund, j.ai.text].filter(Boolean).join('\n\n')) || '';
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
    const d = await extractJob(text, '');
    const kurz = [
      d.aufgaben && d.aufgaben.length ? 'Aufgaben: ' + d.aufgaben.join(' · ') : '',
      d.anforderungen && d.anforderungen.length ? 'Anforderungen: ' + d.anforderungen.join(' · ') : '',
      d.gehalt ? 'Gehalt: ' + d.gehalt : '',
      d.kurzfassung || ''
    ].filter(Boolean).join('\n');

    out.textContent = (d.matchGrund ? d.matchGrund + '\n\n' : '') + kurz;

    if (j) {
      j.ai = { text: kurz, score: typeof d.match === 'number' ? d.match : null, grund: d.matchGrund || '', raw: text, date: today() };
      if (d.gehalt && !j.gehalt) j.gehalt = d.gehalt;
      j.events = j.events || [];
      j.events.push({ d: today(), text: 'KI-Analyse erstellt' });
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

/* ---------------- Einstellungen ---------------- */
$('#btnSettings').addEventListener('click', () => {
  $('#s_key').value = state.settings.apiKey || '';
  $('#s_profil').value = state.settings.profil || '';
  openModal('#settingsModal');
});

$('#btnSaveSettings').addEventListener('click', () => {
  state.settings.apiKey = $('#s_key').value.trim();
  state.settings.profil = $('#s_profil').value.trim();
  saveSettings();
  closeModal($('#settingsModal'));
  toast('Einstellungen gespeichert');
});

$('#btnExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ jobs: state.jobs, settings: { profil: state.settings.profil } }, null, 2)], { type: 'application/json' });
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

/* ---------------- Start ---------------- */
load();
render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
