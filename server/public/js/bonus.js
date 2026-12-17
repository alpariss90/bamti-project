// Champ « Bonus » d'un formulaire (règle : server/services/bonus.js, vérifiée aussi par le serveur) :
//   - affiché et OBLIGATOIRE à partir de `seuil` sachets (50), sauf pour le client « Anonyme » ;
//   - toujours vide au départ (jamais pré-rempli) : 0 s'il n'y a pas de bonus ;
//   - au plus : moins du dixième de la quantité (100 sachets → 9).
// Utilisation : brancherBonus({ quantite, client, groupe, champ, aide, seuil, anonyme })
(function () {
  const bonusMax = q => Math.max(Math.ceil(q / 10) - 1, 0);

  window.brancherBonus = function ({ quantite, client, groupe, champ, aide, seuil = 50, anonyme = 1 }) {
    if (!quantite || !groupe || !champ) return () => {};

    function maj() {
      const q = parseInt(quantite.value, 10) || 0;
      const visible = q >= seuil && !(client && Number(client.value) === Number(anonyme));
      groupe.classList.toggle('d-none', !visible);
      champ.required = visible;
      champ.min = '0';
      if (visible) {
        champ.max = String(bonusMax(q));
        if (aide) aide.textContent = `0 s’il n’y en a pas — au plus ${bonusMax(q)}`;
      } else {
        champ.removeAttribute('max');
        champ.value = '';
        if (aide) aide.textContent = '';
      }
    }

    quantite.addEventListener('input', maj);
    if (client) {
      client.addEventListener('change', maj);
      // Liste des clients en Select2 : son changement passe par jQuery, chargé en bas de page (partials/footer)
      const viaJQuery = () => { if (window.jQuery) window.jQuery(client).on('change', maj); };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', viaJQuery);
      else viaJQuery();
    }
    maj();
    return maj;
  };
})();
