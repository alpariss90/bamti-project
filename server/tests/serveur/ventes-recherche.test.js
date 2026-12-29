// Liste des ventes (/ventes/index) : barre de recherche (vérifiée et corrigée le 2026-12-29).
// Nom OU prénom, nom ET prénom ensemble (dans n'importe quel ordre), début d'un mot, date seule, nom + date,
// pagination qui garde le filtre. controllers/venteController.js (list), views/ventes/index.ejs.
const { viderBase, connecterWeb, creerClient, db, fermer } = require('../helpers/base');

const { Vente } = db;

let admin;
let ali;
let issa;
let awa;

const ids = async qs => {
  const html = (await admin.agent.get(`/ventes/index${qs}`)).text;
  return [...html.matchAll(/<tr id="vente-(\d+)"/g)].map(m => Number(m[1])).sort((a, b) => a - b);
};

function vente(client, date) {
  return Vente.create({ type_vente: 'usine', quantite: 10, prix_unitaire: 25, montant: 250, type_paiement: 'total',
    date_vente: date, id_client: client.id, user: admin.user.id });
}

let v;

beforeEach(async () => {
  await viderBase();
  admin = await connecterWeb('admin');
  ali = await creerClient({ nom: 'Moussa', prenom: 'Ali' });
  issa = await creerClient({ nom: 'Issa', prenom: 'Moussa' });
  awa = await creerClient({ nom: 'Hamani', prenom: 'Awa' });
  v = {
    ali20: (await vente(ali, '2026-12-20')).id,
    ali21: (await vente(ali, '2026-12-21')).id,
    issa20: (await vente(issa, '2026-12-20')).id,
    awa21: (await vente(awa, '2026-12-21')).id,
  };
});

afterAll(fermer);

describe('recherche dans la liste des ventes', () => {
  test('sans filtre : toutes les ventes', async () => {
    expect(await ids('')).toHaveLength(4);
  });

  test('un nom ou un prénom (majuscules indifférentes) : toutes les ventes des clients qui le portent', async () => {
    expect(await ids('?q=Moussa')).toEqual([v.ali20, v.ali21, v.issa20].sort((a, b) => a - b));
    expect(await ids('?q=ali')).toEqual([v.ali20, v.ali21]);
    expect(await ids('?q=Hamani')).toEqual([v.awa21]);
  });

  test('nom et prénom ensemble, dans les deux ordres : seulement ce client', async () => {
    expect(await ids('?q=Moussa+Ali')).toEqual([v.ali20, v.ali21]);
    expect(await ids('?q=Ali+Moussa')).toEqual([v.ali20, v.ali21]);
    expect(await ids('?q=Issa+Moussa')).toEqual([v.issa20]);
    expect(await ids('?q=Ali+Hamani')).toEqual([]);
  });

  test('début d\'un mot et espaces en trop', async () => {
    expect(await ids('?q=Mous')).toHaveLength(3);
    expect(await ids('?q=++Ham++')).toEqual([v.awa21]);
  });

  test('une date seule : les ventes de ce jour', async () => {
    expect(await ids('?date=2026-12-20')).toEqual([v.ali20, v.issa20].sort((a, b) => a - b));
  });

  test('nom (ou nom + prénom) et date : les ventes de ce client ce jour-là', async () => {
    expect(await ids('?q=Moussa&date=2026-12-21')).toEqual([v.ali21]);
    expect(await ids('?q=Moussa+Ali&date=2026-12-20')).toEqual([v.ali20]);
    expect(await ids('?q=Hamani&date=2026-12-20')).toEqual([]);
  });

  test('caractères spéciaux sans effet de joker ; champ gardé et exemple nigérien', async () => {
    expect(await ids('?q=%25')).toEqual([]);
    expect(await ids('?q=_')).toEqual([]);
    const html = (await admin.agent.get('/ventes/index?q=Moussa+Ali&date=2026-12-20')).text;
    expect(html).toContain('value="Moussa Ali"');
    expect(html).toContain('value="2026-12-20"');
    expect(html).toContain('placeholder="Ex : Moussa, ou Moussa Ali"');
    expect(html).not.toContain('Diallo');
  });

  test('pagination : les liens gardent la recherche', async () => {
    for (let i = 0; i < 20; i++) await vente(ali, '2026-12-22');
    const html = (await admin.agent.get('/ventes/index?q=Moussa+Ali')).text;
    expect(html).toContain('/ventes/index?page=2&amp;q=Moussa%20Ali');
    expect(await ids('?q=Moussa+Ali&page=2')).toHaveLength(22 - 15);
  });
});
