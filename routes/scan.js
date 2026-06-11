const express = require('express');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const fetch = require('node-fetch');
const { requireAuth } = require('../middleware/auth');
const { userQ, roomQ, itemQ } = require('../utils/database');

const router = express.Router();
const limiter = rateLimit({ windowMs: 60000, max: 20 });
const FREE_ITEM_LIMIT = 10;

const SCAN_PROMPT = `You are a home inventory assistant. Identify items in photos and estimate their current market value. Return ONLY valid JSON.

Return this exact structure:
{
  "name": "Item name",
  "brand": "Brand name or null",
  "model": "Model name/number or null",
  "serial_number": "Serial number if visible or null",
  "category": "Electronics|Furniture|Appliances|Clothing|Jewelry|Art|Collectibles|Sports|Tools|Kitchen|Books|Toys|Musical Instruments|Outdoor|Other",
  "estimated_value": 0,
  "condition": "Excellent|Good|Fair|Poor",
  "notes": "Brief description or notable features, max 100 chars",
  "confidence": 0.85
}

Rules:
- estimated_value: current resale/replacement value in USD as a number
- Be conservative with estimates
- If multiple items visible, identify the primary/most valuable one
- Return ONLY the JSON object, no markdown`;

router.post('/item', limiter, requireAuth, async (req, res) => {
  try {
    const { image_base64, mime_type, room_id } = req.body;
    if (!image_base64) return res.status(400).json({ error: 'image_base64 required' });
    if (typeof image_base64 !== 'string' || image_base64.length < 100) return res.status(400).json({ error: 'Invalid image' });
    if (!room_id || !/^[0-9a-f-]{36}$/.test(room_id)) return res.status(400).json({ error: 'Valid room_id required' });

    const room = roomQ.byId.get(room_id, req.user.id);
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const ALLOWED = ['image/jpeg','image/jpg','image/png','image/webp'];
    const safeMime = ALLOWED.includes(mime_type) ? mime_type : 'image/jpeg';
    const sizeBytes = Buffer.byteLength(image_base64, 'base64');
    if (sizeBytes > 8 * 1024 * 1024) return res.status(400).json({ error: 'Image too large. Max 8MB.' });

    const user = userQ.byId.get(req.user.id);
    if (!user.is_pro) {
      const count = itemQ.freeCount.get(req.user.id);
      if (count.count >= FREE_ITEM_LIMIT) return res.status(403).json({ error: 'You have reached the 10 item free limit. Upgrade to Pro to inventory your entire home.', code: 'LIMIT_REACHED' });
    }

    userQ.incrementAiCalls.run(req.user.id);

    const aiRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 600,
        system: SCAN_PROMPT,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: safeMime, data: image_base64 } },
          { type: 'text', text: 'Identify this item and estimate its current market value. Return JSON only.' }
        ]}]
      })
    });

    if (!aiRes.ok) throw new Error('AI unavailable');
    const aiData = await aiRes.json();
    const raw = aiData.content.map(b => b.text || '').join('').replace(/```json|```/g, '').trim();

    let parsed;
    try { parsed = JSON.parse(raw); }
    catch(e) { return res.status(422).json({ error: 'Could not identify this item. Try a clearer photo.' }); }

    const itemId = uuidv4();
    const value = Math.abs(parseFloat(parsed.estimated_value) || 0);
    itemQ.create.run(
      itemId, req.user.id, room_id,
      String(parsed.name || 'Unknown Item').substring(0, 200),
      parsed.brand ? String(parsed.brand).substring(0, 100) : null,
      parsed.model ? String(parsed.model).substring(0, 100) : null,
      parsed.serial_number ? String(parsed.serial_number).substring(0, 100) : null,
      value, null, null,
      String(parsed.category || 'Other').substring(0, 50),
      String(parsed.condition || 'Good').substring(0, 20),
      parsed.notes ? String(parsed.notes).substring(0, 500) : null,
      user.is_pro ? image_base64 : null,
      Math.min(1, Math.max(0, parseFloat(parsed.confidence) || 0.5))
    );

    res.json({ item_id: itemId, room: room.name, ...parsed, estimated_value: value, is_pro: !!user.is_pro });
  } catch(e) {
    console.error('Scan:', e.message);
    res.status(500).json({ error: 'Scan failed. Please try again.' });
  }
});

module.exports = router;
