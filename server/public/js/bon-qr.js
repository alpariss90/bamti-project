// Cadre « Bon d'enlèvement » (stock réel) pour les papiers imprimés : QR + numéro en clair + sachets.
// Utilisé par le Bon de réservation (views/reservations/index.ejs et non-livrees.ejs).
// Le QR est dessiné par le serveur (/ventes/bon-qr/<code>) et ne contient que le code du bon.
(function () {
  function echapper(valeur) {
    return String(valeur ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // bon : { code, quantite_due, quantite_enlevee, statut } ou null (ancien système : rien n'est affiché)
  window.cadreBonQr = function (bon) {
    if (!bon || bon.statut === 'annule') return '';
    const code = String(bon.code);
    const reste = Math.max(Number(bon.quantite_due) - Number(bon.quantite_enlevee), 0);
    let etat;
    if (reste === 0) etat = '<strong style="color:#b02a37">ENTIÈREMENT RETIRÉ</strong>';
    else if (Number(bon.quantite_enlevee) > 0) etat = `Retirés : ${echapper(bon.quantite_enlevee)} — <strong>Reste : ${echapper(reste)}</strong>`;
    else etat = `Sachets à retirer : <strong>${echapper(reste)}</strong>`;

    return `
      <div style="display:flex;align-items:center;gap:14px;border:1.5px dashed #1f4e8c;border-radius:6px;padding:8px 12px;margin-top:20px;break-inside:avoid">
        <img src="${window.location.origin}/ventes/bon-qr/${encodeURIComponent(code)}" alt="QR du bon"
             style="width:30mm;height:30mm;padding:2mm;background:#fff;flex-shrink:0">
        <div style="font-size:14px">
          <div style="font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.04em">Bon d'enlèvement</div>
          <div style="font-family:Consolas,monospace;font-size:20px;color:#1f4e8c;letter-spacing:.05em;margin:2px 0">
            N° ${echapper(code.slice(0, 5))} ${echapper(code.slice(5))}
          </div>
          <div>${etat}</div>
          <div style="font-size:12px;color:#666;margin-top:4px">À présenter au magasin pour la sortie des sachets.</div>
        </div>
      </div>`;
  };
})();
