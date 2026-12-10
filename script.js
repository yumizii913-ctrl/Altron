(() => {
'use strict';
const $ = s => document.querySelector(s);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
let settings = Object.assign({ lang: 'en-IN', wake: true, rate: 1, voice: '', pass: '' }, store.get('altron.settings', {}));
let history = store.get('altron.history', []);
let reminders = store.get('altron.reminders', []);
let micOn = false, awake = false, awakeTimer = null, rec = null, speaking = false, busy = false, state = 'idle';
let audioCtx = null, analyser = null, stream = null, freq = null;

const WAKE = /\b(hey|hi|hello|okay|ok)\s*[,.]?\s*(altron|all?\s?tron|ultron|oltron|altran|alt\s?ron)\b|(हे|हेय|हैलो|हेलो)\s*(अल्ट्रॉन|अल्ट्रान|अल्ट्रोन|ऑल्ट्रॉन|अल्ट्रोन)/i;
const SITES = { youtube: 'youtube.com', google: 'google.com', gmail: 'mail.google.com', github: 'github.com', wikipedia: 'wikipedia.org', whatsapp: 'web.whatsapp.com', instagram: 'instagram.com', facebook: 'facebook.com', twitter: 'x.com', x: 'x.com', maps: 'maps.google.com', netflix: 'netflix.com', spotify: 'open.spotify.com', amazon: 'amazon.in', linkedin: 'linkedin.com', flipkart: 'flipkart.com', reddit: 'reddit.com' };
const isHi = () => settings.lang === 'hi-IN';

/* ---------- UI helpers ---------- */
function setState(s) {
  state = s; document.body.dataset.state = s;
  const labels = { idle: 'Microphone is off', thinking: 'Thinking…', speaking: 'Speaking… say “stop” or tap the orb', listening: (settings.wake && !awake) ? 'Listening for “Hey Altron”' : 'Listening…' };
  $('#status').textContent = labels[s];
}
const refreshState = () => setState(speaking ? 'speaking' : busy ? 'thinking' : micOn ? 'listening' : 'idle');
function notice(msg) { const n = $('#notice'); n.textContent = msg || ''; n.hidden = !msg; }
function live(t) { $('#live').textContent = t || ''; }
function linkify(el, text) {
  text.split(/(https?:\/\/\S+)/g).forEach(p => {
    if (/^https?:\/\//.test(p)) { const a = document.createElement('a'); a.href = p; a.target = '_blank'; a.rel = 'noopener'; a.textContent = p; el.appendChild(a); }
    else el.appendChild(document.createTextNode(p));
  });
}
function renderChat() {
  const box = $('#chat'); box.textContent = '';
  if (!history.length) { box.innerHTML = '<p class="empty">No messages yet. Tap the mic and say “Hey Altron”.</p>'; return; }
  history.forEach(m => {
    const d = document.createElement('div');
    d.className = 'msg ' + (m.role === 'user' ? 'user' : 'bot') + (m.error ? ' err' : '');
    linkify(d, m.content); box.appendChild(d);
  });
  box.scrollTop = box.scrollHeight;
}
function addMsg(role, content, error) {
  history.push({ role, content, error: !!error });
  if (history.length > 100) history = history.slice(-100);
  store.set('altron.history', history); renderChat();
}

/* ---------- Text to speech ---------- */
let voices = [];
function loadVoices() {
  voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const sel = $('#voice'); sel.textContent = '';
  const auto = new Option('Automatic (best match)', ''); sel.appendChild(auto);
  voices.forEach(v => sel.appendChild(new Option(`${v.name} (${v.lang})`, v.name)));
  sel.value = settings.voice;
}
function pickVoice(lang) {
  if (settings.voice) { const v = voices.find(x => x.name === settings.voice); if (v && v.lang.slice(0, 2) === lang.slice(0, 2)) return v; }
  const same = voices.filter(v => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
  const pre = voices.filter(v => v.lang.slice(0, 2) === lang.slice(0, 2));
  const pool = same.length ? same : pre;
  return pool.find(v => /google|natural|neural|online/i.test(v.name)) || pool[0] || null;
}
function speak(text) {
  return new Promise(resolve => {
    if (!('speechSynthesis' in window)) { notice('Speech output is not supported in this browser. Replies are shown in History.'); resolve(); return; }
    speechSynthesis.cancel();
    const parts = (text.replace(/https?:\/\/\S+/g, 'the link').replace(/[*_`#]/g, '').match(/[^.!?।\n]+[.!?।]?/g) || [text]).map(s => s.trim()).filter(Boolean);
    let i = 0; speaking = true; refreshState();
    const finish = () => { if (!speaking) return resolve(); speaking = false; refreshState(); resolve(); };
    const next = () => {
      if (!speaking || i >= parts.length) { finish(); return; }
      const u = new SpeechSynthesisUtterance(parts[i++]);
      const hi = /[\u0900-\u097F]/.test(u.text);
      u.lang = hi ? 'hi-IN' : (isHi() ? 'en-IN' : settings.lang);
      const v = pickVoice(u.lang); if (v) u.voice = v;
      u.rate = settings.rate; u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}
function interrupt() {
  if (!speaking) return;
  speaking = false;
  if (window.speechSynthesis) speechSynthesis.cancel();
  refreshState();
}
async function reply(text, error) { addMsg('assistant', text, error); await speak(text); }

/* ---------- Speech recognition ---------- */
function startRecognition() {
  if (!SR) { notice('Voice input is not supported in this browser. Use Chrome, Edge or Safari, or type your message.'); return false; }
  rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = settings.lang;
  rec.onresult = e => {
    let interim = '', fin = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) fin += t; else interim += t;
    }
    if (interim) live(interim);
    if (fin) { live(fin); onFinal(fin.trim()); }
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopMic(); notice('Microphone permission was denied. Allow microphone access in your browser’s site settings, then tap Mic again.'); }
    else if (e.error === 'audio-capture') { stopMic(); notice('No microphone was found. Connect one and try again.'); }
    else if (e.error === 'network') notice('Speech recognition needs an internet connection.');
  };
  rec.onend = () => { if (micOn) setTimeout(() => { try { rec.start(); } catch {} }, 250); };
  try { rec.start(); return true; } catch { return false; }
}
function armAwake() {
  awake = true; clearTimeout(awakeTimer);
  awakeTimer = setTimeout(() => { awake = false; refreshState(); }, 45000);
}
function onFinal(t) {
  if (speaking) { if (/^(stop|cancel|ruk|ruko|chup|bas|रुको|चुप|बस)\b/i.test(t)) interrupt(); return; }
  if (busy) return;
  if (settings.wake && !awake) {
    const m = t.match(WAKE);
    if (!m) { live(''); return; }
    t = t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '');
    armAwake(); refreshState();
    if (!t) { reply(isHi() ? 'जी, बताइए।' : 'Yes? I’m listening.'); return; }
  }
  armAwake();
  if (t) handle(t);
}
async function startMic() {
  notice('');
  if (!navigator.mediaDevices?.getUserMedia) { notice('Microphone access needs a modern browser over HTTPS (or localhost).'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    notice(e.name === 'NotFoundError' ? 'No microphone was found.' : 'Microphone permission was denied. Allow it in your browser’s site settings, then tap Mic again.');
    return;
  }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 128;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    freq = new Uint8Array(analyser.frequencyBinCount);
  } catch { analyser = null; }
  micOn = true;
  if (!startRecognition() && !SR) { /* typing still works */ }
  if (!settings.wake) armAwake();
  setMicUI(); refreshState();
}
function stopMic() {
  micOn = false; awake = false; clearTimeout(awakeTimer);
  try { rec && rec.stop(); } catch {}
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (audioCtx) audioCtx.close().catch(() => {});
  stream = audioCtx = analyser = null;
  live(''); setMicUI(); refreshState();
}
function setMicUI() {
  $('#mic').setAttribute('aria-pressed', String(micOn));
  $('#micLabel').textContent = micOn ? 'Mic on' : 'Mic off';
}

/* ---------- Local skills (real actions only) ---------- */
const pad = n => String(n).padStart(2, '0');
function openUrl(url, name) {
  const w = window.open(url, '_blank', 'noopener');
  return w ? `Opening ${name}.` : `Your browser blocked the pop-up, so I couldn’t open ${name}. Use this link instead: ${url}`;
}
function calc(text) {
  let s = text.toLowerCase()
    .replace(/(\d)\s*(x|×|into|guna|times|multiplied by)\s*(\d)/g, '$1*$3')
    .replace(/\b(plus|jod|add)\b/g, '+').replace(/\b(minus|ghata|subtract)\b/g, '-')
    .replace(/\b(times|multiplied by|into|guna)\b/g, '*').replace(/\b(divided by|bata|upon)\b/g, '/')
    .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/g, '($1/100*$2)').replace(/÷/g, '/').replace(/,/g, '');
  s = s.replace(/[^0-9+\-*/().% ]/g, '').trim();
  if (!/\d/.test(s) || !/[+\-*/%]/.test(s.replace(/^-/, '')) || !/^[\d\s+\-*/().%]+$/.test(s)) return null;
  try {
    const v = Function('"use strict";return (' + s.replace(/%/g, '/100') + ')')();
    if (typeof v !== 'number' || !isFinite(v)) return isHi() ? 'यह गणना संभव नहीं है।' : 'That calculation isn’t possible.';
    const r = Math.round(v * 1e8) / 1e8;
    return isHi() ? `उत्तर है ${r}` : `That equals ${r}.`;
  } catch { return null; }
}
function scheduleReminder(r) {
  const ms = r.at - Date.now();
  setTimeout(async () => {
    reminders = reminders.filter(x => x.id !== r.id); store.set('altron.reminders', reminders);
    const msg = `Reminder: ${r.text}`;
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification('ALTRON', { body: msg }); } catch {}
    addMsg('assistant', msg); interruptForReminder(msg);
  }, Math.max(ms, 0));
}
function interruptForReminder(msg) { interrupt(); speak(msg); }
function reminderSkill(t) {
  if (!/remind|yaad|याद/i.test(t)) return null;
  const m = t.match(/(\d+)\s*(second|sec|minute|min|hour|hr|ghanta|ghante|ghanta|minat|सेकंड|मिनट|घंटे|घंटा)/i);
  if (!m) return isHi() ? 'कितने समय बाद याद दिलाऊँ? जैसे “10 मिनट बाद पानी पीने की याद दिलाओ”।' : 'In how long? For example: “remind me in 10 minutes to drink water”.';
  const n = +m[1], u = m[2].toLowerCase();
  const ms = n * (/^(sec|second|सेकंड)/.test(u) ? 1000 : /^(hour|hr|ghant|घं)/.test(u) ? 3600000 : 60000);
  let task = t.replace(m[0], '').replace(/\b(remind me|remind|please|in|after|to|about|for|baad|yaad|dilana|dilao|dila do|karna|mujhe|ko|ki|ke)\b|याद|दिलाना|दिलाओ|बाद|मुझे/gi, ' ').replace(/\s+/g, ' ').trim() || 'your reminder';
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  const r = { id: Date.now(), at: Date.now() + ms, text: task };
  reminders.push(r); store.set('altron.reminders', reminders); scheduleReminder(r);
  const when = new Date(r.at); const clock = `${pad(when.getHours())}:${pad(when.getMinutes())}`;
  return `Reminder set for ${clock}: ${task}. I’ll alert you only while this tab stays open.`;
}
async function weatherSkill(t) {
  let city = t.replace(/\b(what'?s|what is|the|weather|mausam|temperature|today|aaj|kaisa|kaise|hai|how|is|like|in|of|at|ka|ki|ke|mein|me|batao|bata|do|tell|me|now|right|current|outside)\b|मौसम|आज|कैसा|है|का|की|में|बताओ/gi, ' ').replace(/[?.,!]/g, ' ').replace(/\s+/g, ' ').trim();
  const headers = settings.pass ? { 'x-altron-passcode': settings.pass } : {};
  let url;
  if (city) url = '/api/weather?city=' + encodeURIComponent(city);
  else {
    const pos = await new Promise(res => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res(p), () => res(null), { timeout: 8000 }) : res(null));
    if (!pos) return 'I couldn’t get your location. Tell me a city, for example “weather in Delhi”.';
    url = `/api/weather?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`;
  }
  const r = await fetch(url, { headers }); const d = await r.json();
  if (!r.ok) return d.error || 'Weather is unavailable right now.';
  return `In ${d.place} it’s ${Math.round(d.temp)}°C with ${d.condition}, feels like ${Math.round(d.feels)}°C. Humidity ${d.humidity}% and wind ${Math.round(d.wind)} km/h.`;
}
async function local(t) {
  const l = t.toLowerCase().trim();
  const rem = reminderSkill(l); if (rem) return rem;
  if (/\b(weather|mausam|temperature)\b|मौसम/.test(l)) return weatherSkill(l);
  if (/(^|\b)(what('s| is) (the )?time|current time|time kya|kitne baje|samay kya|abhi kitne baje)|समय क्या|कितने बजे/.test(l)) {
    const d = new Date();
    return isHi() ? `अभी समय है ${d.toLocaleTimeString('hi-IN', { hour: 'numeric', minute: '2-digit' })}।` : `It’s ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
  }
  if (/(what('s| is) (the )?(date|day)|today'?s date|aaj (ki )?tarikh|aaj kya (din|tarikh)|which day)|आज की तारीख|आज कौन सा दिन/.test(l)) {
    const d = new Date().toLocaleDateString(isHi() ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return isHi() ? `आज ${d} है।` : `Today is ${d}.`;
  }
  let m = l.match(/^(?:please\s+)?(?:open|launch|kholo|khol do|khol|खोलो|खोल दो)\s+(.+?)(?:\s+(?:kholo|khol do|khol|please))?$/);
  if (m) {
    const k = m[1].replace(/^www\./, '').replace(/\s+(website|site|app)$/, '').trim();
    if (SITES[k]) return openUrl('https://' + SITES[k], k);
    if (/^[\w-]+(\.[a-z]{2,})+$/.test(k)) return openUrl('https://' + k, k);
    return `I can open websites like YouTube, Google, Gmail, GitHub or Wikipedia, but I can’t open “${k}”. Say a website name, or ask me to search for it.`;
  }
  m = l.match(/^(?:please\s+)?(?:search|google|look up|dhundo|khojo|search karo)\s+(?:for\s+)?(.+)$/) || l.match(/^(.+?)\s+(?:search karo|google karo|dhundo)$/);
  if (m) return openUrl('https://www.google.com/search?q=' + encodeURIComponent(m[1].replace(/^(about)\s+/, '')), 'Google search results');
  if (/\d/.test(l) && /(calculate|what is|kitna|kya hota|[+\-*/×÷x%]|plus|minus|times|divided|jod|ghata|guna|bata|percent)/.test(l)) { const c = calc(l); if (c) return c; }
  return null;
}

/* ---------- AI brain ---------- */
async function ask() {
  const messages = history.filter(m => !m.error).slice(-16).map(m => ({ role: m.role, content: m.content }));
  const headers = { 'Content-Type': 'application/json' };
  if (settings.pass) headers['x-altron-passcode'] = settings.pass;
  const r = await fetch('/api/chat', { method: 'POST', headers, body: JSON.stringify({ messages }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Server error (${r.status}).`);
  return d.reply;
}
async function handle(text) {
  if (busy) return;
  interrupt(); live(text); addMsg('user', text);
  busy = true; refreshState();
  try {
    let out = null;
    try { out = await local(text); } catch (e) { out = 'That action failed: ' + e.message; }
    if (out) { busy = false; await reply(out); }
    else { const a = await ask(); busy = false; await reply(a); }
  } catch (e) {
    busy = false; refreshState();
    const msg = /failed to fetch|networkerror/i.test(e.message) ? 'I can’t reach the ALTRON server. Make sure it is running.' : e.message;
    addMsg('assistant', msg, true); notice(msg);
  } finally { busy = false; refreshState(); live(''); }
}

/* ---------- Waveform ---------- */
const cv = $('#wave'), cx = cv.getContext('2d');
function draw(ts) {
  const W = cv.width, c = W / 2, base = W * 0.3, bars = 96;
  cx.clearRect(0, 0, W, W);
  if (analyser) analyser.getByteFrequencyData(freq);
  const grad = cx.createLinearGradient(0, 0, W, W); grad.addColorStop(0, '#27c8ff'); grad.addColorStop(1, '#9b5cff');
  cx.strokeStyle = grad; cx.lineWidth = 4; cx.lineCap = 'round';
  for (let i = 0; i < bars; i++) {
    const a = (i / bars) * Math.PI * 2 - Math.PI / 2;
    let amp;
    if (state === 'speaking') amp = 0.25 + 0.75 * Math.abs(Math.sin(ts / 140 + i * 0.5) * Math.sin(ts / 310 + i * 0.13));
    else if (state === 'thinking') amp = 0.15 + 0.2 * Math.abs(Math.sin(ts / 200 - i * 0.3));
    else if (state === 'listening' && analyser) amp = (freq[Math.floor(Math.abs(i - bars / 2) / (bars / 2) * (freq.length * 0.6))] || 0) / 255;
    else amp = 0.04 + 0.03 * Math.sin(ts / 700 + i);
    const len = 6 + amp * W * 0.12;
    cx.globalAlpha = 0.35 + amp * 0.65;
    cx.beginPath();
    cx.moveTo(c + Math.cos(a) * base, c + Math.sin(a) * base);
    cx.lineTo(c + Math.cos(a) * (base + len), c + Math.sin(a) * (base + len));
    cx.stroke();
  }
  requestAnimationFrame(draw);
}

/* ---------- Wiring ---------- */
function toggle(id, show) { const p = $('#' + id); p.hidden = show === undefined ? !p.hidden : !show; }
$('#btnChat').onclick = () => { toggle('setPanel', false); toggle('chatPanel'); renderChat(); };
$('#btnSettings').onclick = () => { toggle('chatPanel', false); toggle('setPanel'); };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => toggle(b.dataset.close, false));
$('#clear').onclick = () => { history = []; store.set('altron.history', history); renderChat(); };
$('#mic').onclick = () => (micOn ? stopMic() : startMic());
$('#core').onclick = () => { if (speaking) interrupt(); else if (!micOn) startMic(); else stopMic(); };
$('#stop').onclick = interrupt;
$('#form').onsubmit = e => { e.preventDefault(); const v = $('#text').value.trim(); if (v) { $('#text').value = ''; handle(v); } };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { interrupt(); toggle('chatPanel', false); toggle('setPanel', false); } });

function saveSettings() { store.set('altron.settings', settings); }
$('#lang').value = settings.lang; $('#rate').value = settings.rate; $('#wake').checked = settings.wake; $('#pass').value = settings.pass;
$('#lang').onchange = e => { settings.lang = e.target.value; saveSettings(); if (micOn) { try { rec.stop(); } catch {} rec.lang = settings.lang; } };
$('#voice').onchange = e => { settings.voice = e.target.value; saveSettings(); };
$('#rate').oninput = e => { settings.rate = +e.target.value; saveSettings(); };
$('#wake').onchange = e => { settings.wake = e.target.checked; if (!settings.wake && micOn) armAwake(); saveSettings(); refreshState(); };
$('#pass').onchange = e => { settings.pass = e.target.value; saveSettings(); };
$('#testVoice').onclick = () => speak(isHi() ? 'नमस्ते, मैं अल्ट्रॉन हूँ।' : 'Hello, I am Altron. How can I help?');

if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
reminders = reminders.filter(r => r.at > Date.now() - 60000); store.set('altron.reminders', reminders);
reminders.forEach(scheduleReminder);
renderChat(); setState('idle'); requestAnimationFrame(draw);
fetch('/api/health').then(r => r.json()).then(h => { if (!h.aiConfigured) notice('The server has no AI key yet. Add ANTHROPIC_API_KEY to .env and restart.'); }).catch(() => notice('Cannot reach the ALTRON server.'));
if (!SR) notice('Voice input isn’t supported in this browser. Use Chrome, Edge or Safari, or type below.');
})();
