const express = require('express');
const router = express.Router();
const membreController = require('../controllers/membreController');

// Membres de la famille (accès : autorise('membres') dans app.js, admin seulement)
router.get('/index', membreController.list);
router.post('/createOrUpdate', membreController.createOrUpdate);
router.post('/activer/:id', membreController.basculerActif);

module.exports = router;
