export function validate(data) {
  const errors = [];
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  const string = (v, at, required = false) => { if (typeof v !== 'string' || (required && !v.trim())) errors.push(`${at}: 문자열이 필요합니다.`); };
  const array = (v, at) => { if (!Array.isArray(v)) { errors.push(`${at}: 배열이 필요합니다.`); return []; } return v; };
  const url = (v, at) => { try { if (!['https:', 'http:'].includes(new URL(v).protocol)) throw 0; } catch { errors.push(`${at}: http(s) 출처 주소가 필요합니다.`); } };
  const date = (v, at) => { const parsed = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00.000Z`) : new Date(NaN); if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== v) errors.push(`${at}: YYYY-MM-DD 날짜가 필요합니다.`); };
  const ids = new Set();
  const id = (v, at) => { if (typeof v !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(v) || ids.has(v)) errors.push(`${at}: 고유한 영문/숫자 ID가 필요합니다.`); ids.add(v); };
  const sources = (v, at) => array(v, at).forEach((s, n) => { if (!object(s)) { errors.push(`${at}[${n}]: 출처 형식 오류`); return; } string(s.title, `${at}[${n}].title`, true); url(s.url, `${at}[${n}].url`); if (s.note !== undefined) string(s.note, `${at}[${n}].note`); });
  if (!object(data)) return ['노트 전체를 담은 JSON 객체가 필요합니다.'];
  if (!object(data.meta)) errors.push('meta: 노트 정보가 필요합니다.');
  else { for (const f of ['title', 'description']) string(data.meta[f], `meta.${f}`, true); date(data.meta.updatedAt, 'meta.updatedAt'); for (const f of ['repoUrl', 'siteUrl']) url(data.meta[f], `meta.${f}`); }
  const columns = array(data.columns, 'columns');
  const columnIds = new Set();
  columns.forEach((c, n) => { if (!object(c)) { errors.push(`columns[${n}]: 객체가 필요합니다.`); return; } id(c.id, `columns[${n}].id`); columnIds.add(c.id); string(c.title, `columns[${n}].title`, true); });
  if (!columns.length) errors.push('최소 하나의 보드 분류가 필요합니다.');
  const cards = array(data.cards, 'cards');
  cards.forEach((c, n) => {
    const at = `cards[${n}]`;
    if (!object(c)) { errors.push(`${at}: 객체가 필요합니다.`); return; }
    id(c.id, `${at}.id`);
    for (const f of ['title', 'type', 'status', 'evidence', 'summary']) string(c[f], `${at}.${f}`, f === 'title');
    if (!columnIds.has(c.column)) errors.push(`${at}.column: 없는 분류입니다.`);
    date(c.updatedAt, `${at}.updatedAt`);
    array(c.tags, `${at}.tags`).forEach((t, j) => string(t, `${at}.tags[${j}]`, true));
    array(c.sections, `${at}.sections`).forEach((s, j) => { if (!object(s)) { errors.push(`${at}.sections[${j}]: 객체가 필요합니다.`); return; } string(s.heading, `${at}.sections[${j}].heading`); string(s.body, `${at}.sections[${j}].body`); });
    sources(c.sources, `${at}.sources`);
    array(c.related, `${at}.related`).forEach((r, j) => string(r, `${at}.related[${j}]`, true));
  });
  const cardIds = new Set(cards.filter(object).map(c => c.id));
  cards.filter(object).forEach(c => { if (Array.isArray(c.related)) for (const r of c.related) if (!cardIds.has(r)) errors.push(`${c.id}: 관련 노트 ${r}가 없습니다.`); });
  array(data.reports, 'reports').forEach((r, n) => {
    const at = `reports[${n}]`;
    if (!object(r)) { errors.push(`${at}: 객체가 필요합니다.`); return; }
    id(r.id, `${at}.id`); date(r.date, `${at}.date`);
    for (const f of ['title', 'period', 'summary', 'body', 'verification']) string(r[f], `${at}.${f}`, f === 'title');
    if (r.file && !/^reports\/[a-zA-Z0-9_-]+\.md$/.test(r.file)) errors.push(`${at}.file: reports/ 안의 Markdown 경로만 허용됩니다.`);
    sources(r.sources, `${at}.sources`);
  });
  array(data.updates, 'updates').forEach((u, n) => {
    const at = `updates[${n}]`;
    if (!object(u)) { errors.push(`${at}: 객체가 필요합니다.`); return; }
    date(u.date, `${at}.date`); for (const f of ['title', 'body', 'kind']) string(u[f], `${at}.${f}`);
    array(u.cardIds, `${at}.cardIds`).forEach(r => { if (!cardIds.has(r)) errors.push(`${at}: 연결 노트 ${r}가 없습니다.`); });
  });
  if (/\uE200|\uE201|\uE202/.test(JSON.stringify(data))) errors.push('외부에서 열 수 없는 내부 인용 표식이 있습니다.');
  return errors;
}
