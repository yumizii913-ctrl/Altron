# ALTRON — Personal AI Voice Assistant

A futuristic voice assistant (Hindi / English / Hinglish) with a neon-blue/purple interface, live transcription, "Hey Altron" wake word, interruptible speech, and a secure backend for the AI API.

## Architecture
- **Frontend** (`public/`): plain HTML/CSS/JS. Web Speech API for speech-to-text and text-to-speech, Web Audio for the live waveform. No build step.
- **Backend** (`server.js`): Node.js + Express. Holds the API key, calls the Anthropic Messages API, proxies Open-Meteo weather (no key needed), rate-limits, optional passcode.
- **Local skills** (run in the browser, only report success when they actually happened): date/time, open websites, Google search, reminders, calculator, weather. Everything else goes to the AI with the last 16 messages of context.

## Run locally
```bash
npm install
cp .env.example .env      # then put your key in .env
npm start                 # http://localhost:3000
```
Requires Node 18+. Get a key at https://console.anthropic.com. Use **Chrome, Edge or Safari**; microphone access needs `localhost` or HTTPS.

## Using it
- Tap **Mic** (or the orb), allow the microphone, then say **"Hey Altron, what's the weather in Delhi?"**
- After the wake word, ALTRON keeps listening for 45 seconds of conversation. Turn the wake word off in Settings for always-on listening.
- Interrupt by tapping the orb, pressing **Stop** or **Esc**, or saying "stop"/"ruko".
- Try: "open YouTube", "search for best laptops", "remind me in 10 minutes to call mom", "25 times 4", "samay kya hua hai", "aaj ki tarikh".

## Upload to GitHub
```bash
git init
git add .
git commit -m "Initial commit: ALTRON"
git branch -M main
git remote add origin https://github.com/<you>/altron.git
git push -u origin main
```
`.env` is git-ignored. Never commit your key.

## Deploy (Render, free tier works)
1. Push to GitHub. On render.com: **New → Web Service**, pick the repo.
2. Build command `npm install`, start command `npm start`.
3. Add environment variables `ANTHROPIC_API_KEY` (and `ALTRON_PASSCODE`, strongly recommended: otherwise anyone with your URL spends your API credit).
4. Open the HTTPS URL. Railway, Fly.io and any Node host work the same way.

## Honest limitations
- Browsers can't run in the background: the wake word works only while the tab is open. Reminders also fire only while the tab is open.
- A browser can't control device settings, apps, calls or SMS, so ALTRON says so instead of pretending.
- Speech recognition quality and available voices depend on the browser/OS (Firefox has no speech recognition). Hindi voices need a Hindi voice installed in your OS.
- Pop-up blockers may stop "open website"; ALTRON then shows a tappable link.
