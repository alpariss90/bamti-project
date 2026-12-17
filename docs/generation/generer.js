// Fabrique un document Word à partir d'un texte balisé simple.
// Usage : node generer.js <source.txt> <sortie.docx>
// Balisage :
//   @titre <texte> / @soustitre <texte> / @meta <texte>   (page de garde, en tête du fichier)
//   # Chapitre (nouvelle page)   ## Section   ### Sous-section   #### Intertitre (gras)
//   - puce        "  - " puce de niveau 2        1. liste numérotée (repart à 1 à chaque liste)
//   > encadré info      !> encadré attention      ✓> encadré conseil
//   | a | b |  tableau (1re ligne = en-tête ; ligne |---| ignorée)
//   ===  saut de page      ligne vide = fin de paragraphe
//   en ligne : **gras**, *italique*, `code`
const fs = require('fs');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, LevelFormat, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, PageBreak, Header, Footer, PageNumber, TableOfContents, TabStopType,
} = require('docx');

const [, , source, sortie] = process.argv;
const lignes = fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n').split('\n');

const POLICE = 'Calibri';
const BLEU = '0D4C8B';
const LARGEUR = 9638; // A4 (11906) - marges 2 × 1134

function runs(texte, base = {}) {
  // Espaces insécables : guillemets et ponctuation double (typographie française)
  texte = texte.replace(/« /g, '« ').replace(/ »/g, ' »').replace(/ ([:;!?])/g, ' $1');
  const res = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let i = 0;
  let m;
  while ((m = re.exec(texte))) {
    if (m.index > i) res.push(new TextRun({ text: texte.slice(i, m.index), ...base }));
    const t = m[0];
    if (t.startsWith('**')) res.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }));
    else if (t.startsWith('`')) res.push(new TextRun({ text: t.slice(1, -1), font: 'Consolas', size: 19, color: '7A2E0E', ...base }));
    else res.push(new TextRun({ text: t.slice(1, -1), italics: true, ...base }));
    i = m.index + t.length;
  }
  if (i < texte.length) res.push(new TextRun({ text: texte.slice(i), ...base }));
  return res;
}

const ENCADRES = {
  '>': { fond: 'E8F2FC', bord: '0D4C8B', titre: 'À savoir : ' },
  '!>': { fond: 'FDECEE', bord: 'C2353E', titre: 'Attention : ' },
  '✓>': { fond: 'E7F5EC', bord: '1B7A3D', titre: 'Conseil : ' },
};

function encadre(type, texte) {
  const e = ENCADRES[type];
  return new Paragraph({
    shading: { type: ShadingType.CLEAR, color: 'auto', fill: e.fond },
    border: { left: { style: BorderStyle.SINGLE, size: 24, color: e.bord, space: 8 } },
    spacing: { before: 80, after: 120 },
    indent: { left: 200, right: 200 },
    children: [new TextRun({ text: e.titre, bold: true, color: e.bord }), ...runs(texte)],
  });
}

function tableau(rows) {
  // Ligne « |~ 30 | 70 | » en tête : proportions des colonnes
  let parts = null;
  if (rows.length && rows[0][0].startsWith('~')) parts = rows.shift().map(c => Number(c.replace('~', '').trim()) || 1);
  const n = Math.max(...rows.map(r => r.length));
  const total = parts ? parts.reduce((a, b) => a + b, 0) : n;
  const largeurs = Array.from({ length: n }, (_, k) => Math.floor(LARGEUR * (parts ? (parts[k] || 1) : 1) / total));
  largeurs[n - 1] = LARGEUR - largeurs.slice(0, -1).reduce((a, b) => a + b, 0);
  const bord = { style: BorderStyle.SINGLE, size: 4, color: 'B8C4D4' };
  return new Table({
    width: { size: LARGEUR, type: WidthType.DXA },
    columnWidths: largeurs,
    rows: rows.map((r, ri) => new TableRow({
      tableHeader: ri === 0,
      children: Array.from({ length: n }, (_, ci) => new TableCell({
        width: { size: largeurs[ci], type: WidthType.DXA },
        shading: ri === 0 ? { type: ShadingType.CLEAR, color: 'auto', fill: 'DCE8F5' } : undefined,
        borders: { top: bord, bottom: bord, left: bord, right: bord },
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        children: (r[ci] || '').split(' <br> ').map(t => new Paragraph({ spacing: { after: 0 }, children: runs(t, ri === 0 ? { bold: true } : {}) })),
      })),
    })),
  });
}

// Page de garde
const meta = { titre: '', soustitre: '', meta: [] };
let debut = 0;
for (; debut < lignes.length; debut++) {
  const l = lignes[debut];
  if (l.startsWith('@titre ')) meta.titre = l.slice(7);
  else if (l.startsWith('@soustitre ')) meta.soustitre = l.slice(11);
  else if (l.startsWith('@meta ')) meta.meta.push(l.slice(6));
  else if (l.trim() === '') continue;
  else break;
}

const garde = [
  new Paragraph({ spacing: { before: 2600, after: 200 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Entreprise BAMTI', size: 28, color: '4B5A70' })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 300 }, children: [new TextRun({ text: meta.titre, bold: true, size: 56, color: BLEU })] }),
  new Paragraph({
    alignment: AlignmentType.CENTER, spacing: { after: 1200 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: 'B4500F', space: 12 } },
    children: [new TextRun({ text: meta.soustitre, size: 28, color: '14213D' })],
  }),
  ...meta.meta.map(m => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new TextRun({ text: m, size: 22, color: '4B5A70' })] })),
  new Paragraph({ children: [new PageBreak()] }),
  new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: 'Sommaire', bold: true, size: 32, color: BLEU })] }),
  new TableOfContents('Sommaire', { hyperlink: true, headingStyleRange: '1-3' }),
  new Paragraph({ children: [new TextRun({ text: 'Si le sommaire est vide : clic droit dessus → « Mettre à jour les champs ».', italics: true, size: 18, color: '4B5A70' })] }),
];

const corps = [];
let para = [];
let table = null;
let numero = 0; // instance de liste numérotée
let dansNumero = false;
let premierChapitre = true;

const fermerPara = () => {
  if (para.length) corps.push(new Paragraph({ spacing: { before: 60, after: 120 }, children: runs(para.join(' ')) }));
  para = [];
};
const fermerTable = () => { if (table) corps.push(tableau(table), new Paragraph({ spacing: { after: 60 }, children: [] })); table = null; };

for (let i = debut; i < lignes.length; i++) {
  const brut = lignes[i];
  const l = brut.trimEnd();
  if (!/^\s*\d+\.\s/.test(l) && !/^\s+/.test(brut)) dansNumero = /^\s*\d+\.\s/.test(l) ? dansNumero : false;
  if (l.startsWith('|')) {
    fermerPara();
    if (/^\|[\s:-]+\|/.test(l) && /^[|\s:-]+$/.test(l)) continue;
    (table = table || []).push(l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    continue;
  }
  fermerTable();
  if (l === '') { fermerPara(); continue; }
  if (l === '===') { fermerPara(); corps.push(new Paragraph({ children: [new PageBreak()] })); continue; }
  let m;
  if ((m = l.match(/^(#{1,4}) (.*)$/))) {
    fermerPara();
    const niveau = m[1].length;
    if (niveau === 1) {
      corps.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [new TextRun(m[2].replace(/`/g, ''))] }));
      premierChapitre = false;
    } else if (niveau === 4) {
      corps.push(new Paragraph({ keepNext: true, spacing: { before: 160, after: 60 }, children: runs(m[2], { bold: true, color: '14213D' }) }));
    } else {
      corps.push(new Paragraph({ heading: niveau === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3, children: [new TextRun(m[2].replace(/`/g, ''))] }));
    }
    continue;
  }
  if ((m = l.match(/^(!>|✓>|>) ?(.*)$/))) { fermerPara(); corps.push(encadre(m[1], m[2])); continue; }
  if ((m = brut.match(/^(\s*)- (.*)$/))) {
    fermerPara();
    corps.push(new Paragraph({ numbering: { reference: 'puces', level: m[1].length >= 2 ? 1 : 0 }, spacing: { after: 40 }, children: runs(m[2]) }));
    continue;
  }
  if ((m = brut.match(/^(\s*)\d+\. (.*)$/))) {
    fermerPara();
    if (!dansNumero) { numero += 1; dansNumero = true; }
    corps.push(new Paragraph({ numbering: { reference: 'num', level: 0, instance: numero }, spacing: { after: 40 }, children: runs(m[2]) }));
    continue;
  }
  para.push(l.trim());
}
fermerPara();
fermerTable();

const doc = new Document({
  creator: 'Entreprise BAMTI',
  title: meta.titre,
  features: { updateFields: true },
  styles: {
    default: { document: { run: { font: POLICE, size: 22 }, paragraph: { spacing: { line: 276 } } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: POLICE, size: 36, bold: true, color: BLEU },
        paragraph: { spacing: { before: 0, after: 240 }, keepNext: true, outlineLevel: 0,
          border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: 'B4500F', space: 6 } } } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: POLICE, size: 28, bold: true, color: BLEU },
        paragraph: { spacing: { before: 320, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: POLICE, size: 24, bold: true, color: 'B4500F' },
        paragraph: { spacing: { before: 220, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: {
    config: [
      { reference: 'puces', levels: [
        { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 260 } } } },
        { level: 1, format: LevelFormat.BULLET, text: '◦', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1000, hanging: 260 } } } },
      ] },
      { reference: 'num', levels: [
        { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 300 } } } },
      ] },
    ],
  },
  sections: [{
    properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } }, titlePage: true },
    headers: {
      default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `BAMTI — ${meta.titre}`, size: 16, color: '4B5A70' })] })] }),
      first: new Header({ children: [] }),
    },
    footers: {
      default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], size: 16, color: '4B5A70' })] })] }),
      first: new Footer({ children: [] }),
    },
    children: [...garde, ...corps],
  }],
});

Packer.toBuffer(doc).then(b => { fs.writeFileSync(sortie, b); console.log(`ok : ${sortie} (${corps.length} blocs)`); });
