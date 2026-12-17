const express = require('express');
const router = express.Router();
const retraitController = require('../controllers/retraitController');

// Stock réel : retrait des sachets d'un bon et retours (accès : autorise('stock.scanner') dans app.js)
router.get('/index', retraitController.index);
router.post('/enlever', retraitController.enlever);
router.post('/retour', retraitController.retour);

module.exports = router;
