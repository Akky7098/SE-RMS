const router = require('express').Router();
const service = require('./holiday.service');
router.get('/', async (req, res, next) => { try { res.json({ success: true, data: await service.list(req.user, req.query.year) }); } catch (error) { next(error); } });
router.post('/', async (req, res, next) => { try { res.status(201).json({ success: true, data: await service.create(req.user, req.body) }); } catch (error) { next(error); } });
router.patch('/:id', async (req, res, next) => { try { res.json({ success: true, data: await service.update(req.user, req.params.id, req.body) }); } catch (error) { next(error); } });
module.exports = router;
