// Étape 2, fonctionnalité 8 : chaque réponse JSON de l'API de scan porte l'heure du serveur et son fuseau
// (minutes d'écart avec UTC, ex. 60 pour Niamey). L'application « BAMTI Usine » refuse la connexion, puis bloque
// la saisie, si la date, l'heure ou le fuseau de la tablette sont faux (plus de 5 minutes d'écart).
const { timezone } = require('../services/rapport/periode');

// Écart en minutes entre le fuseau donné et UTC à l'instant donné
function decalageMinutes(fuseau, date = new Date()) {
  const parties = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuseau, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map(p => [p.type, p.value])
  );
  const commeUtc = Date.UTC(+parties.year, +parties.month - 1, +parties.day, +parties.hour, +parties.minute, +parties.second);
  return Math.round((commeUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

function heureServeur(_req, res, next) {
  const json = res.json.bind(res);
  res.json = corps => {
    if (corps && typeof corps === 'object' && !Array.isArray(corps) && corps.heure_serveur === undefined) {
      const maintenant = new Date();
      corps = { ...corps, heure_serveur: maintenant.toISOString(), fuseau_minutes: decalageMinutes(timezone(), maintenant) };
    }
    return json(corps);
  };
  next();
}

module.exports = { heureServeur, decalageMinutes };
