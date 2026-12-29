/** Splits a CSV into rows. Not every CSV uses commas, so it works out which mark this one uses first. */
export function fromCsv(text: string): string[][] {
  const start = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), sep = start.match(/^sep=(.)\n/i), body = sep ? start.slice(start.indexOf('\n') + 1) : start;
  const mark = sep?.[1] ?? likely(body), rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i], row = rows[rows.length - 1];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === mark || c === '\n') { row.push(cell); cell = ''; if (c === '\n') rows.push([]); } else cell += c;
  }
  rows[rows.length - 1].push(cell);
  while (rows.length > 1 && rows[rows.length - 1].every((c) => !c)) rows.pop();
  return rows;
}

/** The right mark splits the first lines into the same number of pieces each time. */
function likely(text: string) {
  const lines = text.replace(/"[^"]*"/g, '').split('\n').filter(Boolean).slice(0, 20);
  const score = (m: string) => { const n = lines.map((l) => l.split(m).length - 1), most = Math.max(...n, 0); return most ? n.filter((x) => x === n[0]).length / n.length + Math.min(most, 9) / 100 : 0; };
  return [',', ';', '\t', '|'].map((m) => [m, score(m)] as const).sort((a, b) => b[1] - a[1])[0][0];
}
