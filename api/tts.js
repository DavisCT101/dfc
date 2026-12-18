// api/tts.js — Neural HD Speech Synthesis for DFC Library Audiobook Mode
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const VOICES = [
  { id: 'en-US-AvaNeural', label: 'Ava — Warm & Natural (US)' },
  { id: 'en-US-AndrewNeural', label: 'Andrew — Clear & Articulate (US)' },
  { id: 'en-US-EmmaNeural', label: 'Emma — Expressive Narrator (US)' },
  { id: 'en-US-BrianNeural', label: 'Brian — Calm Storytelling (US)' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia — Crisp & Warm (UK)' },
  { id: 'en-GB-RyanNeural', label: 'Ryan — Studio Voice (UK)' },
  { id: 'en-KE-AsiliaNeural', label: 'Asilia — Natural (Kenya)' },
  { id: 'en-KE-ChilembaNeural', label: 'Chilemba — Natural (Kenya)' }
];
const VOICE_SET = new Set(VOICES.map(v => v.id));

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    return res.status(200).json({ voices: VOICES });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST or GET only' });
  }

  const { text, voice = 'en-US-AvaNeural', rate = 1 } = req.body || {};
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  if (!cleanText) return res.status(400).json({ error: 'Text required' });

  try {
    const safeVoice = VOICE_SET.has(voice) ? voice : 'en-US-AvaNeural';
    const safeRate = Math.min(2, Math.max(0.75, Number(rate) || 1));
    const tts = new MsEdgeTTS();
    await tts.setMetadata(safeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(cleanText, { rate: safeRate });
    const chunks = [];
    for await (const c of audioStream) chunks.push(c);
    const mp3 = Buffer.concat(chunks);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(mp3);
  } catch (e) {
    return res.status(502).json({ error: 'TTS failed: ' + e.message });
  }
};
