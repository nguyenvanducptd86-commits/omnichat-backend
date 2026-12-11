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
const TIKTOK_CLIENT_KEY = process.env.TIKTOK_CLIENT_KEY || '';
const TIKTOK_CLIENT_SECRET = process.env.TIKTOK_CLIENT_SECRET || '';
const TIKTOK_REDIRECT_URI = process.env.TIKTOK_REDIRECT_URI || 'https://harmonious-lollipop-c797c4.netlify.app/';
let tiktokSession = { connected: false, openId: '', displayName: '', avatarUrl: '', accessToken: '', refreshToken: '', connectedAt: '' };

const incomingEvents = [];
const fbNameCache = {};

function vnTimeNow() {
  return new Date().toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit'
  });
}

async function getFbSenderName(senderId) {
  if (!senderId) return 'Khách Facebook';
  if (fbNameCache[senderId]) return fbNameCache[senderId];
  if (!FB_PAGE_TOKEN) return 'Khách ' + senderId;
  try {
    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(senderId)}?fields=name,first_name,last_name&access_token=${encodeURIComponent(FB_PAGE_TOKEN)}`);
    const data = await r.json();
    const fullName = data.name || [data.last_name, data.first_name].filter(Boolean).join(' ').trim();
    if (fullName) {
      fbNameCache[senderId] = fullName;
      return fullName;
    }
  } catch (e) {}
  try {
    const r2 = await fetch(`https://graph.facebook.com/v20.0/me/conversations?fields=participants&limit=25&access_token=${encodeURIComponent(FB_PAGE_TOKEN)}`);
    const d2 = await r2.json();
    for (const c of (d2.data || [])) {
      for (const p of ((c.participants && c.participants.data) || [])) {
        if (String(p.id) === String(senderId) && p.name) {
          fbNameCache[senderId] = p.name;
          return p.name;
        }
      }
    }
  } catch (e) {}
  return 'Khách ' + senderId;
}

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
app.post('/webhook/facebook', async (req, res) => {
  const body = req.body;
  if (body.object === 'page') {
    for (const entry of (body.entry || [])) {
      // Messenger DM (text, like thumbs-up, stickers, images, audio, video, files, read receipts)
      for (const ev of (entry.messaging || [])) {
        if (ev.read && ev.read.watermark && ev.sender && ev.sender.id) {
          incomingEvents.unshift({
            eventId: 'read_' + ev.sender.id + '_' + ev.read.watermark,
            id: 'fb_dm_' + ev.sender.id,
            platform: 'facebook',
            type: 'read',
            senderId: ev.sender.id,
            watermark: ev.read.watermark,
            time: vnTimeNow()
          });
        }
        if (ev.message && !ev.message.is_echo) {
          const atts = Array.isArray(ev.message.attachments) ? ev.message.attachments : [];
          let msgText = ev.message.text || '';
          let imageUrl = '';
          const likeStickers = [369239263222822, 369239343222814, 369239383222810];
          if (!msgText && atts.length) {
            const first = atts[0];
            const stickerId = Number(ev.message.sticker_id || (first.payload && first.payload.sticker_id) || 0);
            if (likeStickers.includes(stickerId)) {
              msgText = '👍';
            } else if (stickerId) {
              msgText = '🎨 [Sticker]';
              imageUrl = (first.payload && first.payload.url) || '';
            } else if (first.type === 'image') {
              msgText = '🖼️ [Hình ảnh]';
              imageUrl = (first.payload && first.payload.url) || '';
            } else if (first.type === 'video') {
              msgText = '🎥 [Video]';
            } else if (first.type === 'audio') {
              msgText = '🎤 [Tin nhắn thoại]';
            } else if (first.type === 'file') {
              msgText = '📎 [Tệp đính kèm]';
            } else {
              msgText = '📩 [Đính kèm]';
            }
          }
          if (msgText) {
            const senderName = await getFbSenderName(ev.sender && ev.sender.id);
            incomingEvents.unshift({
              eventId: (ev.message && ev.message.mid) || ('m_' + Date.now()),
              id: 'fb_dm_' + ev.sender.id,
              platform: 'facebook',
              type: 'message',
              senderId: ev.sender.id,
              senderName,
              text: msgText,
              imageUrl,
              time: vnTimeNow()
            });
          }
        }
      }
      // Page Feed Comments
      for (const ch of (entry.changes || [])) {
        if (ch.field === 'feed' && ch.value && ch.value.item === 'comment' && ch.value.message) {
          incomingEvents.unshift({
            eventId: 'c_' + ch.value.comment_id,
            id: 'fb_cmt_' + ch.value.comment_id,
            platform: 'facebook',
            type: 'comment',
            commentId: ch.value.comment_id,
            senderName: (ch.value.from && ch.value.from.name) || 'Khách Facebook',
            text: ch.value.message,
            time: vnTimeNow()
          });
        }
      }
    }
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

// 5. TikTok OAuth (Login Kit) & Webhook Receiver
app.get('/api/tiktok/status', (req, res) => {
  res.json({
    ok: true,
    configured: Boolean(TIKTOK_CLIENT_KEY && TIKTOK_CLIENT_SECRET),
    connected: tiktokSession.connected,
    account: tiktokSession.connected ? {
      openId: tiktokSession.openId,
      displayName: tiktokSession.displayName,
      avatarUrl: tiktokSession.avatarUrl,
      connectedAt: tiktokSession.connectedAt
    } : null
  });
});

app.get('/api/tiktok/auth-url', (req, res) => {
  if (!TIKTOK_CLIENT_KEY) {
    return res.status(400).json({ ok: false, message: 'Chưa cài TIKTOK_CLIENT_KEY trên Render Environment' });
  }
  const url = 'https://www.tiktok.com/v2/auth/authorize/'
    + '?client_key=' + encodeURIComponent(TIKTOK_CLIENT_KEY)
    + '&scope=' + encodeURIComponent('user.info.basic')
    + '&response_type=code'
    + '&redirect_uri=' + encodeURIComponent(TIKTOK_REDIRECT_URI)
    + '&state=omnichat_tt';
  res.json({ ok: true, url });
});

app.post('/api/tiktok/callback', async (req, res) => {
  const { code } = req.body || {};
  if (!code) return res.status(400).json({ ok: false, message: 'Thiếu mã code từ TikTok' });
  if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) {
    return res.status(400).json({ ok: false, message: 'Thiếu TIKTOK_CLIENT_KEY hoặc TIKTOK_CLIENT_SECRET trên Render' });
  }
  try {
    const params = new URLSearchParams({
      client_key: TIKTOK_CLIENT_KEY,
      client_secret: TIKTOK_CLIENT_SECRET,
      code,
      grant_type: 'authorization_code',
      redirect_uri: TIKTOK_REDIRECT_URI
    });
    const r = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });
    const tok = await r.json();
    if (!tok.access_token) {
      return res.status(400).json({ ok: false, message: tok.error_description || tok.message || 'Không lấy được Token TikTok', data: tok });
    }
    let displayName = 'Tài khoản TikTok';
    let avatarUrl = '';
    try {
      const ur = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url', {
        headers: { 'Authorization': 'Bearer ' + tok.access_token }
      });
      const ud = await ur.json();
      if (ud && ud.data && ud.data.user) {
        displayName = ud.data.user.display_name || displayName;
        avatarUrl = ud.data.user.avatar_url || '';
      }
    } catch (e) {}
    tiktokSession = {
      connected: true,
      openId: tok.open_id || '',
      displayName,
      avatarUrl,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || '',
      connectedAt: vnTimeNow()
    };
    return res.json({ ok: true, account: { openId: tiktokSession.openId, displayName, avatarUrl } });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/webhook/tiktok', (req, res) => {
  const b = req.body || {};
  const evtName = b.event || b.type || 'webhook';
  const msgText = (b.content && (b.content.text || b.content.comment_text)) || b.text || ('Sự kiện TikTok: ' + evtName);
  const sender = (b.user_openid || b.from_user_id || 'tiktok_user');
  incomingEvents.unshift({
    eventId: 'tt_' + Date.now(),
    id: 'tt_evt_' + sender,
    platform: 'tiktok',
    type: 'comment',
    senderName: b.sender_name || ('TikTok ' + String(sender).slice(-6)),
    text: String(msgText),
    time: vnTimeNow()
  });
  res.status(200).json({ ok: true });
});

app.get('/api/events', (req, res) => {
  res.json({ ok: true, events: incomingEvents.slice(0, 50) });
});

app.listen(PORT, () => console.log(`OmniChat Backend running on port ${PORT}`));
