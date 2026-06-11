const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const { userQ, roomQ, itemQ } = require('../utils/database');
const router = express.Router();

// GET /inventory - full summary
router.get('/', requireAuth, (req, res) => {
  try {
    const rooms = roomQ.byUser.all(req.user.id);
    const summary = itemQ.totalValue.get(req.user.id);
    const byCategory = itemQ.byCategory.all(req.user.id);
    const result = rooms.map(r => ({ ...r, items: itemQ.byRoom.all(r.id, req.user.id) }));
    res.json({ rooms: result, total_value: summary?.total || 0, total_items: summary?.count || 0, by_category: byCategory });
  } catch(e) { res.status(500).json({ error: 'Failed' }); }
});

// POST /inventory/rooms
router.post('/rooms', requireAuth, (req, res) => {
  try {
    const { name, icon } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    const VALID_ICONS = ['living-room','bedroom','kitchen','bathroom','garage','office','basement','attic','dining','outdoor','home'];
    const safeIcon = VALID_ICONS.includes(icon) ? icon : 'home';
    const id = uuidv4();
    roomQ.create.run(id, req.user.id, String(name).substring(0, 50), safeIcon);
    res.json({ id, name, icon: safeIcon });
  } catch(e) { res.status(500).json({ error: 'Failed' }); }
});

// DELETE /inventory/rooms/:id
router.delete('/rooms/:id', requireAuth, (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid room ID' });
    roomQ.delete.run(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Failed' }); }
});

// PATCH /inventory/items/:id
router.patch('/items/:id', requireAuth, (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid item ID' });
    const existing = itemQ.byId.get(req.params.id, req.user.id);
    if (!existing) return res.status(404).json({ error: 'Item not found' });
    const { name, brand, model, serial_number, estimated_value, purchase_price, purchase_date, category, condition, notes } = req.body;
    itemQ.update.run(
      name ?? existing.name, brand ?? existing.brand, model ?? existing.model,
      serial_number ?? existing.serial_number,
      estimated_value !== undefined ? parseFloat(estimated_value) : existing.estimated_value,
      purchase_price !== undefined ? parseFloat(purchase_price) : existing.purchase_price,
      purchase_date ?? existing.purchase_date,
      category ?? existing.category, condition ?? existing.condition,
      notes ?? existing.notes,
      req.params.id, req.user.id
    );
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Failed' }); }
});

// DELETE /inventory/items/:id
router.delete('/items/:id', requireAuth, (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid item ID' });
    itemQ.delete.run(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: 'Failed' }); }
});

// GET /inventory/export - insurance report
router.get('/export', requireAuth, (req, res) => {
  try {
    const user = userQ.byId.get(req.user.id);
    if (!user.is_pro) return res.status(403).json({ error: 'Export requires Pro', code: 'PRO_REQUIRED' });
    const items = itemQ.byUser.all(req.user.id);
    const total = items.reduce((s, i) => s + (i.estimated_value || 0), 0);
    const rows = [
      ['Item','Brand','Model','Serial Number','Category','Condition','Estimated Value','Purchase Price','Purchase Date','Notes','Room'].join(','),
      ...items.map(i => [
        `"${(i.name||'').replace(/"/g,'""')}"`,
        `"${(i.brand||'').replace(/"/g,'""')}"`,
        `"${(i.model||'').replace(/"/g,'""')}"`,
        `"${(i.serial_number||'').replace(/"/g,'""')}"`,
        `"${(i.category||'').replace(/"/g,'""')}"`,
        `"${(i.condition||'').replace(/"/g,'""')}"`,
        i.estimated_value || 0,
        i.purchase_price || '',
        i.purchase_date || '',
        `"${(i.notes||'').replace(/"/g,'""')}"`,
        i.room_id,
      ].join(','))
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="homevault-inventory.csv"');
    res.send(rows);
  } catch(e) { res.status(500).json({ error: 'Export failed' }); }
});

module.exports = router;
