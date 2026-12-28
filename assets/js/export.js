// Downloads of the lists that the atlas shows: CSV, text (tab-separated), Excel, JSON, XML, RIS, BibTeX and Word.
// A list is { title, columns: [[key, label], ...], rows: [object, ...] }; several lists go into one file (a column
// "list" in CSV and text, one sheet each in Excel, one section each elsewhere). The atlas lists datasets and records
// with links to their sources; it does not hold the data themselves.

export const FORMATS = [['csv', 'CSV'], ['xlsx', 'Excel'], ['txt', 'Text (tab-separated)'], ['json', 'JSON'], ['xml', 'XML'],
  ['ris', 'RIS (reference managers)'], ['bib', 'BibTeX'], ['docx', 'Word']];
const MIME = { csv: 'text/csv;charset=utf-8', txt: 'text/plain;charset=utf-8', json: 'application/json', xml: 'application/xml',
  ris: 'application/x-research-info-systems', bib: 'application/x-bibtex',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

const xesc = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const val = v => (Array.isArray(v) ? v.join('; ') : v ?? '');
export const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'list';
const today = () => new Date().toISOString().slice(0, 10);

export function save(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

function table(lists, sep) {
  const cols = [];
  for (const l of lists) for (const [k, label] of l.columns) if (!cols.some(c => c[0] === k)) cols.push([k, label]);
  const cell = v => {
    let s = String(val(v));
    // text that a spreadsheet would run as a formula gets a leading apostrophe (numbers such as -33.4 stay numbers)
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) s = "'" + s;
    if (sep === '\t') return s.replace(/[\t\r\n]+/g, ' ');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [['list', ...cols.map(c => c[1])].map(cell).join(sep)];
  for (const l of lists) for (const r of l.rows) lines.push([l.title, ...cols.map(c => r[c[0]])].map(cell).join(sep));
  return lines.join('\r\n') + '\r\n';
}

function json(lists, meta) {
  return JSON.stringify({ ...meta, lists: lists.map(l => ({ title: l.title, rows: l.rows.map(r => Object.fromEntries(l.columns.map(([k]) => [k, r[k] ?? '']))) })) }, null, 1);
}

function xml(lists, meta) {
  const out = [`<?xml version="1.0" encoding="UTF-8"?>\n<geobioAtlas generated="${xesc(meta.generated)}" source="${xesc(meta.source)}">`];
  for (const l of lists) {
    out.push(` <list title="${xesc(l.title)}" count="${l.rows.length}">`);
    for (const r of l.rows) out.push('  <item>' + l.columns.map(([k, label]) => `<field name="${xesc(k)}" label="${xesc(label)}">${xesc(val(r[k]))}</field>`).join('') + '</item>');
    out.push(' </list>');
  }
  out.push('</geobioAtlas>\n');
  return out.join('\n');
}

// Reference formats: rows that carry a title and a link or DOI (datasets and papers).
const cites = lists => lists.flatMap(l => l.rows.filter(r => r.title && (r.doi || r.url)));
const authorsOf = r => (Array.isArray(r.authors) ? r.authors : String(r.creators || '').split(';')).map(s => s.trim().replace(/\s*\bet al\.?$/i, '').trim()).filter(Boolean);
function ris(lists) {
  return cites(lists).map(r => {
    const lines = [`TY  - ${r.kind === 'paper' ? 'JOUR' : 'DATA'}`, `TI  - ${r.title}`, ...authorsOf(r).map(a => `AU  - ${a}`)];
    if (r.year) lines.push(`PY  - ${r.year}`);
    if (r.journal) lines.push(`JO  - ${r.journal}`);
    if (r.volume) lines.push(`VL  - ${r.volume}`);
    if (r.pages) lines.push(`SP  - ${r.pages}`);
    if (r.host || r.publisher) lines.push(`PB  - ${r.host || r.publisher}`);
    if (r.doi) lines.push(`DO  - ${r.doi}`);
    lines.push(`UR  - ${r.doi ? 'https://doi.org/' + r.doi : r.url}`);
    if (r.id) lines.push(`N1  - GeoBio Atlas ${r.id}`);
    return lines.join('\r\n') + '\r\nER  - \r\n';
  }).join('\r\n');
}
function bib(lists) {
  const used = new Set();
  const tex = s => String(s).replace(/[{}\\]/g, '').replace(/[&%$#_]/g, m => '\\' + m);
  return cites(lists).map(r => {
    const first = (authorsOf(r)[0] || 'anon').split(',')[0].normalize('NFKD').replace(/[^A-Za-z]/g, '') || 'anon';
    let key = `${first}${r.year || ''}`, k = 1;
    while (used.has(key)) key = `${first}${r.year || ''}${String.fromCharCode(96 + ++k)}`;
    used.add(key);
    const f = [['title', `{${tex(r.title)}}`], ['author', authorsOf(r).map(tex).join(' and ')], ['year', r.year], ['journal', r.journal && tex(r.journal)],
      ['volume', r.volume], ['pages', r.pages], ['publisher', (r.host || r.publisher) && tex(r.host || r.publisher)], ['doi', r.doi],
      ['url', r.doi ? '' : r.url], ['note', r.id ? `GeoBio Atlas ${r.id}` : '']].filter(([, v]) => v);
    return `@${r.kind === 'paper' ? 'article' : 'misc'}{${key},\n${f.map(([k2, v]) => `  ${k2} = {${v}}`).join(',\n')}\n}\n`;
  }).join('\n');
}

// Word: a heading per list and one paragraph per row (the first column in bold, the rest after it, links live).
function docx(lists, meta) {
  const { zipSync, strToU8 } = globalThis.fflate;
  const rels = [];
  const link = (url, text) => { const id = `rL${rels.length + 1}`; rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xesc(url)}" TargetMode="External"/>`); return `<w:hyperlink r:id="${id}"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t xml:space="preserve">${xesc(text)}</w:t></w:r></w:hyperlink>`; };
  const run = (t, bold = false) => `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
  const para = (inner, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${inner}</w:p>`;
  const body = [para(run('GeoBio Atlas'), 'Title'), para(run(`${meta.title}. Lists made on ${meta.generated} from ${meta.source}. The atlas lists datasets and records with links to their sources; the data are held there.`))];
  for (const l of lists) {
    body.push(para(run(`${l.title} (${l.rows.length})`), 'Heading1'));
    l.rows.forEach((r, k) => {
      const [first, ...rest] = l.columns.filter(([key]) => !/url|doi|link/i.test(key));
      const parts = [run(`${k + 1}. `), run(String(val(r[first[0]])), true)];
      const extra = rest.map(([key, label]) => (val(r[key]) !== '' ? `${label}: ${val(r[key])}` : '')).filter(Boolean).join('; ');
      if (extra) parts.push(run(`. ${extra}`));
      const url = r.doi ? `https://doi.org/${r.doi}` : r.url || r.link || '';
      if (url) parts.push(run('. '), link(url, url));
      body.push(para(parts.join('')));
    });
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/_rels/document.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rS1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`),
    'word/document.xml': strToU8(doc), 'word/styles.xml': strToU8(styles),
  };
  return new Blob([zipSync(files, { level: 6 })], { type: MIME.docx });
}

// Excel: one sheet per list, a bold header row; numbers stay numbers.
function xlsx(lists, meta) {
  const { zipSync, strToU8 } = globalThis.fflate;
  const colName = k => { let s = ''; for (k++; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s; return s; };
  const names = new Set();
  const sheets = [{ title: 'About', columns: [['about', 'GeoBio Atlas']], rows: [{ about: meta.title }, { about: `Made on ${meta.generated} from ${meta.source}` },
    { about: 'The atlas lists datasets and records with links to their sources; the data are held there.' }] }, ...lists];
  const files = {};
  const sheetXml = l => {
    const rows = [l.columns.map(c => c[1]), ...l.rows.map(r => l.columns.map(([k]) => val(r[k])))];
    const xmlRows = rows.map((cells, i) => `<row r="${i + 1}">${cells.map((v, j) => {
      const ref = `${colName(j)}${i + 1}`;
      if (i && typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${i ? '' : ' s="1"'}><is><t xml:space="preserve">${xesc(String(v).slice(0, 32000))}</t></is></c>`;
    }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`;
  };
  const entries = sheets.map((l, k) => {
    let name = String(l.title).replace(/:\s*/g, ' - ').replace(/[[\]*?/\\]/g, ' ').replace(/\s+/g, ' ').slice(0, 28).trim() || `List ${k}`;
    while (names.has(name)) name = name.slice(0, 26) + ' ' + k;
    names.add(name);
    files[`xl/worksheets/sheet${k + 1}.xml`] = strToU8(sheetXml(l));
    return { name, k: k + 1 };
  });
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${entries.map(e => `<Override PartName="/xl/worksheets/sheet${e.k}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${entries.map(e => `<sheet name="${xesc(e.name)}" sheetId="${e.k}" r:id="rId${e.k}"/>`).join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(e => `<Relationship Id="rId${e.k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${e.k}.xml"/>`).join('')}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  files['xl/styles.xml'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  return new Blob([zipSync(files, { level: 6 })], { type: MIME.xlsx });
}

// Write lists in a format and offer the file. title names the file and the document.
export function exportLists(lists, format, title) {
  const meta = { title, generated: today(), source: location.href };
  const base = `geobio-atlas-${slug(title)}-${meta.generated}`;
  const data = format === 'csv' ? '\ufeff' + table(lists, ',') : format === 'txt' ? table(lists, '\t') : format === 'json' ? json(lists, meta)
    : format === 'xml' ? xml(lists, meta) : format === 'ris' ? ris(lists) : format === 'bib' ? bib(lists) : format === 'docx' ? docx(lists, meta) : xlsx(lists, meta);
  save(`${base}.${format}`, data, MIME[format]);
}

// A small form: format choice and a button; get() returns the lists (it may fetch records first).
export function downloadBox(el, { title, get, note = '' }) {
  el.innerHTML = `<div class="dlbox"><label>Download <select aria-label="File format">${FORMATS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <button type="button" class="btn sm">Download</button><span class="small muted dlnote">${note}</span></div>`;
  const btn = el.querySelector('button'), sel = el.querySelector('select'), msg = el.querySelector('.dlnote');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = 'Preparing…';
    try {
      const lists = await get(n => { btn.textContent = `Preparing… ${n}`; });
      const fmt = sel.value;
      if ((fmt === 'ris' || fmt === 'bib') && !cites(lists).length) msg.textContent = 'These lists hold no datasets or papers to cite; choose another format.';
      else { exportLists(lists, fmt, title); msg.textContent = note; }
    } catch (e) { msg.textContent = `The lists could not be prepared (${e.message}).`; }
    btn.disabled = false;
    btn.textContent = old;
  });
}
