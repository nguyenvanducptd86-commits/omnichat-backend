const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const FB_VERIFY_TOKEN = process.env.FB_VERIFY_TOKEN || 'omnichat_verify_123';
const FB_PAGE_TOKEN = process.env.FB_PAGE_TOKEN || '';
const YT_API_KEY = process.env.YT_API_KEY || '';
const YT_ACCESS_TOKEN = process.env.YT_ACCESS_TOKEN || '';

const incomingEvents = [];

// 1. Facebook Webhook Verification
app.get('/webhook/facebook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === FB_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// 2. Facebook Webhook Receiver (Messenger + Page Comments)
app.post('/webhook/facebook', (req, res) => {
  const body = req.body;
  if (body.object === 'page') {
    (body.entry || []).forEach((entry) => {
      // Messenger DM
      (entry.messaging || []).forEach((ev) => {
        if (ev.message && ev.message.text) {
          incomingEvents.unshift({
            eventId: (ev.message && ev.message.mid) || ('m_' + Date.now()),
            id: 'fb_dm_' + ev.sender.id,
            platform: 'facebook',
            type: 'message',
            senderId: ev.sender.id,
            text: ev.message.text,
            time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
          });
        }
      });
      // Page Feed Comments
      (entry.changes || []).forEach((ch) => {
        if (ch.field === 'feed' && ch.value && ch.value.item === 'comment' && ch.value.message) {
          incomingEvents.unshift({
            eventId: 'c_' + ch.value.comment_id,
            id: 'fb_cmt_' + ch.value.comment_id,
            platform: 'facebook',
            type: 'comment',
            commentId: ch.value.comment_id,
            senderName: (ch.value.from && ch.value.from.name) || 'Khách Facebook',
            text: ch.value.message,
            time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
          });
        }
      });
    });
    return res.status(200).send('EVENT_RECEIVED');
  }
  return res.sendStatus(404);
});

// 3. Reply to Facebook Messenger or Comment
app.post('/api/facebook/reply', async (req, res) => {
  const { conversationId, type, text } = req.body;
  if (!FB_PAGE_TOKEN) return res.status(400).json({ ok: false, message: 'Missing FB_PAGE_TOKEN in .env' });
  try {
    if (type === 'comment') {
      const commentId = String(conversationId).replace(/^fb_cmt_/, '');
      const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(commentId)}/comments?access_token=${encodeURIComponent(FB_PAGE_TOKEN)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text })
      });
      return res.json({ ok: r.ok, data: await r.json() });
    } else {
      const recipientId = String(conversationId).replace(/^fb_dm_/, '');
      const r = await fetch(`https://graph.facebook.com/v20.0/me/messages?access_token=${encodeURIComponent(FB_PAGE_TOKEN)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: recipientId }, message: { text } })
      });
      return res.json({ ok: r.ok, data: await r.json() });
    }
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// 4. Fetch & Reply YouTube Comments (YouTube Data API v3)
app.get('/api/youtube/comments', async (req, res) => {
  const videoId = req.query.videoId;
  if (!YT_API_KEY || !videoId) return res.status(400).json({ ok: false, message: 'Missing YT_API_KEY or videoId' });
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}&maxResults=20&key=${encodeURIComponent(YT_API_KEY)}`);
    return res.json({ ok: r.ok, data: await r.json() });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/youtube/reply', async (req, res) => {
  const { conversationId, text } = req.body;
  if (!YT_ACCESS_TOKEN) return res.status(400).json({ ok: false, message: 'Missing YT_ACCESS_TOKEN in .env' });
  try {
    const parentId = String(conversationId).replace(/^yt_cmt_/, '');
    const r = await fetch('https://www.googleapis.com/youtube/v3/comments?part=snippet', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${YT_ACCESS_TOKEN}`
      },
      body: JSON.stringify({ snippet: { parentId, textOriginal: text } })
    });
    return res.json({ ok: r.ok, data: await r.json() });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// 5. TikTok Webhook Stub (Requires TikTok Developer Approval)
app.post('/webhook/tiktok', (req, res) => {
  incomingEvents.unshift({
    eventId: 'tt_' + Date.now(),
    id: 'tt_evt_' + Date.now(),
    platform: 'tiktok',
    type: 'comment',
    text: JSON.stringify(req.body),
    time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  });
  res.json({ ok: true });
});

app.get('/api/events', (req, res) => {
  res.json({ ok: true, events: incomingEvents.slice(0, 50) });
});

app.listen(PORT, () => console.log(`OmniChat Backend running on port ${PORT}`));
