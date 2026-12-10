require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const PASSCODE = process.env.ALTRON_PASSCODE || '';

const SYSTEM = `You are ALTRON, a personal voice assistant: intelligent, helpful, professional, friendly, slightly futuristic.
Your replies are spoken aloud, so keep them natural and short (1-3 sentences unless the user asks for detail). No markdown, no bullet symbols, no emojis.
Reply in the language the user used: English, Hindi (Devanagari script) or Hinglish (Hindi in Roman letters). Use conversation context to understand follow-ups.
You cannot control the user's device yourself. Time, date, weather, reminders, calculator, opening websites and web searches are handled by the app before you are asked. Never claim to have performed an action you cannot perform; if asked for something impossible, say so and suggest an alternative.`;

app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Simple in-memory rate limit: 30 API requests / minute / IP
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();
function guard(req, res, next) {
  const ip = req.ip;
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > 30) return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  if (PASSCODE && req.get('x-altron-passcode') !== PASSCODE)
    return res.status(401).json({ error: 'Passcode required. Enter it in Settings.' });
  next();
}

app.get('/api/health', (_req, res) =>
  res.json({ ok: true, aiConfigured: Boolean(KEY), passcodeRequired: Boolean(PASSCODE) }));

app.post('/api/chat', guard, async (req, res) => {
  if (!KEY) return res.status(500).json({ error: 'Server has no ANTHROPIC_API_KEY set. Add it to .env and restart.' });
  const raw = Array.isArray(req.body.messages) ? req.body.messages.slice(-20) : [];
  const messages = [];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
    const content = m.content.slice(0, 4000);
    if (messages.length && messages[messages.length - 1].role === m.role) messages[messages.length - 1].content += '\n' + content;
    else messages.push({ role: m.role, content });
  }
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length) return res.status(400).json({ error: 'No message provided.' });
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 500, system: SYSTEM, messages })
    });
    const data = await r.json();
    if (!r.ok) {
      console.error('AI error', r.status, data);
      return res.status(502).json({ error: `AI service error (${r.status}): ${data?.error?.message || 'unknown'}` });
    }
    const reply = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    res.json({ reply: reply || 'I have no response for that.' });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: 'Could not reach the AI service. Check your internet connection.' });
  }
});

const WMO = { 0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'foggy', 48: 'foggy', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 80: 'rain showers', 81: 'rain showers', 82: 'violent showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };

// Weather via Open-Meteo (no API key needed)
app.get('/api/weather', guard, async (req, res) => {
  try {
    let { lat, lon, city } = req.query;
    let place = city;
    if (!(lat && lon)) {
      if (!city) return res.status(400).json({ error: 'City or coordinates required.' });
      const g = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`)).json();
      if (!g.results?.length) return res.status(404).json({ error: `I couldn't find a place called ${city}.` });
      ({ latitude: lat, longitude: lon } = g.results[0]);
      place = g.results[0].name;
    }
    if (isNaN(+lat) || isNaN(+lon)) return res.status(400).json({ error: 'Invalid coordinates.' });
    const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m`)).json();
    const c = w.current;
    if (!c) throw new Error('no data');
    res.json({ place: place || 'your location', temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m, condition: WMO[c.weather_code] || 'unknown conditions' });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: 'The weather service is unavailable right now.' });
  }
});

app.listen(PORT, () => {
  console.log(`ALTRON running at http://localhost:${PORT}`);
  if (!KEY) console.warn('WARNING: ANTHROPIC_API_KEY is not set. Chat will not work until you add it to .env');
});
