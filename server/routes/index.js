var express = require('express');
var router = express.Router();

/* GET home page. */
router.get('/', function(req, res, next) {
  // Page d'accueil : aussi la page de repli des « Accès refusé » et des erreurs (message affiché en haut)
  res.render('partials/index', { title: 'Express', message: req.flash('message')[0] || null });
});

module.exports = router;
