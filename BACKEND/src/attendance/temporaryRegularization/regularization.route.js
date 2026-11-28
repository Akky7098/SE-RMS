const express = require('express');
const path = require('path');
const { rateLimit } = require('express-rate-limit');
const controller = require('./regularization.controller');
const Request = require('./regularization.model');
const router = express.Router();
let indexReady;
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use('/api', rateLimit({ windowMs: 60000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
router.get('/api/employee/:code', controller.employee);
router.get('/api/requests', controller.list);
router.get('/api/requests/:id', controller.detail);
router.post('/api/requests',
  rateLimit({ windowMs: 15 * 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }),
  // Ensure duplicate-date protection exists before accepting any submissions.
  async (req, res, next) => { try { indexReady ||= Request.createIndexes().catch(error => { indexReady = null; throw error; }); await indexReady; next(); } catch (error) { next(error); } },
  controller.create);
router.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
router.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', redirect: false }));
module.exports = router;
