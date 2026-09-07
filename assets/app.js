/* Static notebook: public JSON, safe Markdown rendering, and explicit local drafts. */
(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const DRAFT_KEY = 'aging-notebook:draft:v1';
  const PREF_KEY = 'aging-notebook:reading:v1';
  const state = { panel: 'board', view: 'board', query: '', tag: '', status: '', column: '' };
  const palette = [
    { bg: '#f4f5f0', label: '#e5e9dc', accent: '#808e6d' },
    { bg: '#f4f4f9', label: '#e8e4f0', accent: '#9280a8' },
    { bg: '#f1f5f7', label: '#e0eaf0', accent: '#7c98a7' },
    { bg: '#f8f5ef', label: '#ede5d5', accent: '#a7956b' }
  ];
  const panelNames = { board: '지식 보드', direction: '연구 방향', reports: '리포트 아카이브', updates: '진행 기록', bookmarks: '저장한 노트' };
  let baseData, data, currentDetail = null, returnHash = '#board', detailFocus = null;
  let isDraft = false, draftPersisted = true, editorSession = null, editorInitial = '';
  let server = { enabled: false, revision: '' }, busyPublishing = false, toastTimer;
  let preferences = { bookmarks: [], read: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    if (saved && Array.isArray(saved.bookmarks) && Array.isArray(saved.read)) preferences = { bookmarks: saved.bookmarks.filter(x => typeof x === 'string'), read: saved.read.filter(x => typeof x === 'string') };
  } catch { /* Reading preferences are optional. */ }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }
  function icon(name) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('class', 'icon'); node.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`); node.append(use); return node;
  }
  function button(text, className, handler, iconName) {
    const node = el('button', className); node.type = 'button';
    if (iconName) node.append(icon(iconName));
    node.append(document.createTextNode(text));
    if (handler) node.addEventListener('click', handler);
    return node;
  }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function formatDate(value) {
    if (!value) return '날짜 미기록';
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[1]}.${match[2]}.${match[3]}` : String(value);
  }
  function shortDate(value) { const formatted = formatDate(value); return /^\d{4}\./.test(formatted) ? formatted.slice(5) : formatted; }
  function searchable(value) { return (typeof value === 'string' ? value : JSON.stringify(value || '')).toLocaleLowerCase(); }
  function matchesSearch(value) { const haystack = searchable(value); return state.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(term => haystack.includes(term)); }
  function safeURL(value, allowLocal = false) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, location.href);
      if (['https:', 'http:'].includes(url.protocol) && (allowLocal || /^https?:\/\//i.test(value))) return url.href;
    } catch { /* Reject malformed links. */ }
    return null;
  }
  function link(text, url, className = '', allowLocal = false) {
    const href = safeURL(url, allowLocal);
    if (!href) return el('span', className, text);
    const node = el('a', className, text); node.href = href;
    node.target = '_blank'; node.rel = 'noopener noreferrer'; return node;
  }
  function columnFor(id) { return data.columns.find(column => column.id === id); }
  function colorsFor(column) {
    const index = Math.max(0, data.columns.findIndex(item => item.id === column?.id));
    const named = { green: 0, sage: 0, purple: 1, lavender: 1, blue: 2, sand: 3, yellow: 3, orange: 3 };
    return palette[named[column?.color] ?? index % palette.length];
  }
  function tint(node, column) {
    const colors = colorsFor(column);
    node.style.setProperty('--column-bg', colors.bg); node.style.setProperty('--column-label', colors.label); node.style.setProperty('--column-accent', colors.accent);
    return node;
  }
  function sourceText(source) { return typeof source === 'string' ? source : [source.title, source.url, source.note].filter(Boolean).join(' '); }
  function itemKey(kind, id) { return `${kind}:${id}`; }
  function isSaved(kind, id) { return preferences.bookmarks.includes(itemKey(kind, id)); }
  function isRead(kind, id) { return preferences.read.includes(itemKey(kind, id)); }
  function savePreferences() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(preferences)); }
    catch { toast('브라우저 저장소를 사용할 수 없어 이번 방문에서만 유지됩니다.'); }
  }
  function togglePreference(name, kind, id) {
    const key = itemKey(kind, id), list = preferences[name];
    preferences[name] = list.includes(key) ? list.filter(item => item !== key) : [...list, key];
    savePreferences(); render(); if (currentDetail) renderDetail();
  }
  function toast(message) {
    clearTimeout(toastTimer); const node = $('#toast'); node.textContent = message; node.classList.add('show');
    toastTimer = setTimeout(() => node.classList.remove('show'), 4200);
  }

  // Markdown is built from text nodes; imported HTML and unsafe link protocols are never executed.
  function appendInline(parent, text, depth = 0) {
    if (depth > 5) { parent.append(document.createTextNode(text)); return; }
    const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\((?:https?:\/\/[^\s)]+|\.?\.?\/[^\s)]+|#[^\s)]+)(?:\s+"[^"]*")?\)|\*[^*\n]+\*)/g;
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index > cursor) appendPlain(parent, text.slice(cursor, match.index));
      const token = match[0];
      if (token.startsWith('`')) parent.append(el('code', '', token.slice(1, -1)));
      else if (token.startsWith('**') || token.startsWith('__')) { const strong = el('strong'); appendInline(strong, token.slice(2, -2), depth + 1); parent.append(strong); }
      else if (token.startsWith('*')) { const em = el('em'); appendInline(em, token.slice(1, -1), depth + 1); parent.append(em); }
      else {
        const parsed = token.match(/^\[([^\]]+)\]\((\S+?)(?:\s+"[^"]*")?\)$/);
        if (parsed) {
          if (parsed[2].startsWith('#')) { const a = el('a', '', parsed[1]); a.href = parsed[2]; if (/^#source-\d+$/.test(parsed[2])) a.addEventListener('click', event => { const target = document.getElementById(parsed[2].slice(1)); if (target) { event.preventDefault(); target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }); parent.append(a); }
          else parent.append(link(parsed[1], parsed[2], '', true));
        } else parent.append(document.createTextNode(token));
      }
      cursor = match.index + token.length;
    }
    if (cursor < text.length) appendPlain(parent, text.slice(cursor));
  }
  function appendPlain(parent, text) {
    const pattern = /https?:\/\/[^\s<>]+/g; let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      parent.append(document.createTextNode(text.slice(cursor, match.index)));
      const url = match[0].replace(/[.,;，。)\]]+$/, '');
      parent.append(link(url, url)); parent.append(document.createTextNode(match[0].slice(url.length)));
      cursor = match.index + match[0].length;
    }
    parent.append(document.createTextNode(text.slice(cursor)));
  }
  function markdown(text) {
    const root = el('div', 'prose'), lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let index = 0;
    const tableCells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
    const startsBlock = line => /^(#{1,6}\s|\s*```|\s*>|\s*[-*+]\s|\s*\d+[.)]\s|\s*([-*_])\1\1+\s*$)/.test(line);
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { index++; continue; }
      if (/^\s*```/.test(line)) {
        const body = []; index++;
        while (index < lines.length && !/^\s*```/.test(lines[index])) body.push(lines[index++]);
        const pre = el('pre'); pre.append(el('code', '', body.join('\n'))); root.append(pre); if (index < lines.length) index++; continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) { const node = el(`h${Math.min(4, Math.max(2, heading[1].length))}`); appendInline(node, heading[2]); root.append(node); index++; continue; }
      if (/^\s*([-*_])\1\1+\s*$/.test(line)) { root.append(el('hr')); index++; continue; }
      if (line.includes('|') && index + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1])) {
        const wrapper = el('div', 'markdown-table-wrap'), table = el('table'), head = el('thead'), tr = el('tr');
        for (const cell of tableCells(line)) { const th = el('th'); appendInline(th, cell); tr.append(th); }
        head.append(tr); table.append(head); const tbody = el('tbody'); index += 2;
        while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
          const row = el('tr'); for (const cell of tableCells(lines[index++])) { const td = el('td'); appendInline(td, cell); row.append(td); } tbody.append(row);
        }
        table.append(tbody); wrapper.append(table); root.append(wrapper); continue;
      }
      if (/^\s*>/.test(line)) {
        const body = []; while (index < lines.length && /^\s*>/.test(lines[index])) body.push(lines[index++].replace(/^\s*>\s?/, ''));
        const quote = el('blockquote'); quote.append(markdown(body.join('\n'))); root.append(quote); continue;
      }
      const listMatch = line.match(/^\s*([-*+]|\d+[.)])\s+(.+)$/);
      if (listMatch) {
        const ordered = /^\d/.test(listMatch[1]), list = el(ordered ? 'ol' : 'ul');
        if (ordered) list.start = Number.parseInt(listMatch[1], 10);
        while (index < lines.length) {
          const item = lines[index].match(/^\s*([-*+]|\d+[.)])\s+(.+)$/);
          if (!item || /^\d/.test(item[1]) !== ordered) break;
          const li = el('li'); appendInline(li, item[2]); list.append(li); index++;
          while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !startsBlock(lines[index])) { li.append(el('br')); appendInline(li, lines[index++].trim()); }
        }
        root.append(list); continue;
      }
      const paragraph = el('p'); appendInline(paragraph, line); index++;
      while (index < lines.length && lines[index].trim() && !startsBlock(lines[index])) {
        if (lines[index].includes('|') && index + 1 < lines.length && /\|?\s*:?-{3,}/.test(lines[index + 1])) break;
        paragraph.append(el('br')); appendInline(paragraph, lines[index++]);
      }
      root.append(paragraph);
    }
    return root;
  }

  function validateData(value) {
    const fail = message => { throw new Error(message); };
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('최상위 데이터가 JSON 객체여야 합니다.');
    if (!value.meta || typeof value.meta.title !== 'string') fail('meta.title이 필요합니다.');
    for (const field of ['columns', 'cards', 'reports', 'updates']) if (!Array.isArray(value[field])) fail(`${field} 배열이 필요합니다.`);
    if (!value.columns.length) fail('최소 하나의 칼럼이 필요합니다.');
    const textFields = (item, fields, label) => fields.forEach(field => { if (item[field] !== undefined && typeof item[field] !== 'string') fail(`${label}: ${field}는 문자열이어야 합니다.`); });
    const allIds = new Set();
    const identifiers = (items, label) => {
      const ids = new Set();
      for (const item of items) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim() || typeof item.title !== 'string' || !item.title.trim()) fail(`${label}에는 id와 title이 필요합니다.`);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(item.id)) fail(`${label}의 id는 영문·숫자·밑줄·하이픈으로 구성되어야 합니다.`);
        if (allIds.has(item.id)) fail(`${label}의 id가 중복되었습니다: ${item.id}`);
        ids.add(item.id); allIds.add(item.id);
      }
      return ids;
    };
    const columnIds = identifiers(value.columns, '칼럼'); identifiers(value.cards, '노트'); identifiers(value.reports, '리포트');
    for (const column of value.columns) textFields(column, ['color', 'description'], '칼럼');
    const validateSources = (sources, label) => {
      if (!Array.isArray(sources) || sources.some(source => !source || typeof source !== 'object' || typeof source.title !== 'string' || !source.title.trim() || typeof source.url !== 'string' || !safeURL(source.url) || (source.note !== undefined && typeof source.note !== 'string'))) fail(`${label}의 sources 형식이 올바르지 않습니다. 출처에는 제목과 http(s) 주소가 필요합니다.`);
    };
    const requireText = (item, fields, label) => fields.forEach(field => { if (typeof item[field] !== 'string') fail(`${label}: ${field} 문자열이 필요합니다.`); });
    const validDate = (value, label) => { const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(NaN); if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail(`${label}: YYYY-MM-DD 날짜를 입력해 주세요.`); };
    for (const card of value.cards) {
      if (!columnIds.has(card.column)) fail(`노트 '${card.title}'의 칼럼이 존재하지 않습니다.`);
      textFields(card, ['column', 'type', 'status', 'evidence', 'summary', 'updatedAt'], '노트');
      for (const field of ['tags', 'related']) if (card[field] !== undefined && (!Array.isArray(card[field]) || card[field].some(item => typeof item !== 'string'))) fail(`노트의 ${field}는 문자열 배열이어야 합니다.`);
      if (card.sections !== undefined && (!Array.isArray(card.sections) || card.sections.some(section => !section || typeof section.heading !== 'string' || typeof section.body !== 'string'))) fail('노트의 sections 형식이 올바르지 않습니다.');
      validateSources(card.sources, '노트');
      requireText(card, ['type', 'status', 'evidence', 'summary'], '노트'); validDate(card.updatedAt, '노트 updatedAt');
      if (!Array.isArray(card.tags) || !Array.isArray(card.related) || !Array.isArray(card.sections)) fail('노트에 tags, related, sections 배열이 필요합니다.');
      if (card.tags.some(tag => !tag.trim())) fail('태그는 비어 있을 수 없습니다.');
    }
    const cardIds = new Set(value.cards.map(card => card.id));
    for (const card of value.cards) if (card.related.some(id => !cardIds.has(id))) fail(`노트 '${card.title}'에 존재하지 않는 관련 노트가 있습니다.`);
    for (const report of value.reports) {
      textFields(report, ['date', 'period', 'summary', 'body', 'file', 'verification'], '리포트'); validateSources(report.sources, '리포트');
      requireText(report, ['period', 'summary', 'body', 'verification'], '리포트'); validDate(report.date, '리포트 date');
      if (report.file && !/^reports\/[a-zA-Z0-9_-]+\.md$/.test(report.file)) fail('원본 리포트 파일 경로는 reports/ 안의 Markdown 파일이어야 합니다.');
    }
    for (const update of value.updates) {
      if (!update || typeof update !== 'object' || typeof update.title !== 'string') fail('진행 기록에는 title이 필요합니다.');
      textFields(update, ['date', 'body', 'kind'], '진행 기록');
      if (update.cardIds !== undefined && (!Array.isArray(update.cardIds) || update.cardIds.some(id => typeof id !== 'string'))) fail('진행 기록의 cardIds는 문자열 배열이어야 합니다.');
      requireText(update, ['body', 'kind'], '진행 기록'); validDate(update.date, '진행 기록 date');
      if (!Array.isArray(update.cardIds) || update.cardIds.some(id => !cardIds.has(id))) fail('진행 기록의 cardIds에는 존재하는 노트만 연결할 수 있습니다.');
    }
    textFields(value.meta, ['title', 'description', 'updatedAt', 'repoUrl', 'siteUrl'], 'meta');
    requireText(value.meta, ['description'], 'meta'); if (!value.meta.description.trim()) fail('노트 설명을 입력해 주세요.');
    validDate(value.meta.updatedAt, 'meta.updatedAt');
    if (!safeURL(value.meta.repoUrl) || !safeURL(value.meta.siteUrl)) fail('meta에 저장소와 사이트의 http(s) 주소가 필요합니다.');
    if (/\uE200|\uE201|\uE202/.test(JSON.stringify(value))) fail('외부에서 열 수 없는 내부 인용 표식이 있습니다. 공개 출처 링크로 바꿔 주세요.');
    return value;
  }
  function normalizeData(value) {
    const normalized = clone(value);
    for (const card of normalized.cards) { card.tags ||= []; card.sections ||= []; card.sources ||= []; card.related ||= []; }
    for (const report of normalized.reports) report.sources ||= [];
    return normalized;
  }
  function updateMetadata() {
    document.title = `${data.meta.title} · 연구 공간`;
    const title = $('#page-title'); title.replaceChildren(el('span', 'title-emoji', '🧬'), document.createTextNode(data.meta.title)); title.firstChild.setAttribute('aria-hidden', 'true');
    $('#page-description').textContent = data.meta.description || '인간의 정상 유지와 노화를 이해하고, 검증 가능한 제어점을 찾기 위한 연구 기록.';
    $('#meta-updated').textContent = `마지막 기록 ${formatDate(data.meta.updatedAt)}`;
    $('#meta-count').textContent = `${data.cards.length}개의 노트 · ${data.reports.length}개의 리포트`;
    $('#nav-card-count').textContent = data.cards.length; $('#nav-report-count').textContent = data.reports.length;
    $('#nav-bookmark-count').textContent = data.cards.filter(card => isSaved('card', card.id)).length + data.reports.filter(report => isSaved('report', report.id)).length;
    const repoUrl = safeURL(data.meta.repoUrl) || 'https://github.com/superantichrist/aging-research-notebook';
    $('#repo-sidebar').href = repoUrl; $('#edit-github').href = `${repoUrl.replace(/\/$/, '')}/edit/main/data/research.json`;
    const columns = $('#sidebar-columns'); columns.replaceChildren();
    for (const column of data.columns) { const item = tint(el('a', 'topic-link'), column); item.href = `#column/${encodeURIComponent(column.id)}`; item.append(el('span', 'topic-dot'), document.createTextNode(column.title)); columns.append(item); }
    populateFilter($('#tag-filter'), [...new Set(data.cards.flatMap(card => card.tags))].sort((a, b) => a.localeCompare(b, 'ko')), state.tag);
    populateFilter($('#status-filter'), [...new Set(data.cards.map(card => card.status).filter(Boolean))], state.status);
    $('#draft-bar').hidden = !isDraft;
    $('#draft-message').textContent = draftPersisted ? '이 기기에 저장된 편집 초안 · 공개본에는 아직 반영되지 않음' : '저장 공간을 사용할 수 없습니다 · 창을 닫기 전에 변경 파일을 내보내세요';
    $('#draft-bar').classList.toggle('storage-warning', !draftPersisted);
    $('#publish-draft').hidden = !server.enabled;
    $('#publish-draft').disabled = busyPublishing;
    $('#publish-draft').textContent = busyPublishing ? '게시하는 중…' : 'GitHub에 게시';
    $('#reset-data').disabled = !isDraft;
    $('#new-page').disabled = busyPublishing; $('#import-data').disabled = busyPublishing;
    if (busyPublishing) $('#reset-data').disabled = true;
  }
  function populateFilter(select, values, current) {
    const first = el('option', '', '전체'); first.value = ''; select.replaceChildren(first);
    for (const value of values) { const option = el('option', '', value); option.value = value; select.append(option); }
    select.value = values.includes(current) ? current : '';
  }
  function cardMatches(card) {
    if (state.tag && !card.tags.includes(state.tag)) return false;
    if (state.status && card.status !== state.status) return false;
    if (state.column && card.column !== state.column) return false;
    return matchesSearch([card.title, card.summary, card.type, card.status, card.evidence, card.tags, card.sections, card.sources.map(sourceText)]);
  }
  function directionCard(card) {
    return /direction|roadmap|plan|next|research/i.test(card.column) || ['aim-state-machine', 'normal-dynamics'].includes(card.id) || /연구 방향|실행 계획|연구 계획|실험 계획|방향성/.test([card.type, ...card.tags].join(' '));
  }
  function visibleCards() {
    return data.cards.filter(card => cardMatches(card) && (state.query || (state.panel !== 'bookmarks' || isSaved('card', card.id))) && (state.query || state.panel !== 'direction' || directionCard(card)));
  }
  function visibleReports() {
    if (state.tag || state.status || state.column) return [];
    return data.reports.filter(report => matchesSearch([report.title, report.summary, report.body, report.period, report.verification, report.sources.map(sourceText)]) && (state.query || state.panel !== 'bookmarks' || isSaved('report', report.id))).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  function render() {
    if (!data) return;
    updateMetadata();
    $$('.primary-nav a').forEach(node => { const active = node.dataset.nav === state.panel; node.classList.toggle('active', active); if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current'); });
    $('#breadcrumb-current').textContent = panelNames[state.panel] || panelNames.board;
    $$('.view-tab').forEach(node => { const active = node.dataset.view === state.view; node.classList.toggle('active', active); node.setAttribute('aria-pressed', String(active)); });
    const searching = Boolean(state.query.trim()), cards = visibleCards(), reports = visibleReports();
    const showViews = searching || !['reports', 'updates'].includes(state.panel);
    $('.view-tabs').hidden = !showViews;
    $('.filters').hidden = !showViews;
    $('#clear-filters').hidden = !(state.query || state.tag || state.status || state.column);
    const settings = {
      board: ['THE KNOWLEDGE BOARD', '이해를 쌓고, 다음 질문을 찾기', '답이 바뀌면, 기록도 함께 바뀝니다.'],
      direction: ['RESEARCH DIRECTION', '어떤 질문에 다음 시간을 쓸 것인가', '목표에서 출발해, 검증 가능한 연구로.'],
      reports: ['THE REPORT ARCHIVE', '읽어온 리포트를 한곳에', '이전 기록의 맥락과 출처를 이어갑니다.'],
      updates: ['RESEARCH LOG', '질문과 이해가 바뀐 순간들', '새롭게 배운 것과 달라진 방향을 기록합니다.'],
      bookmarks: ['SAVED FOR LATER', '다시 돌아올 생각들', '이 브라우저에만 저장되는 개인 북마크입니다.']
    };
    const headings = searching ? ['SEARCH THE NOTEBOOK', `“${state.query.trim()}” 검색 결과`, '제목, 본문, 태그, 출처에서 함께 찾습니다.'] : settings[state.panel] || settings.board;
    $('#section-kicker').textContent = headings[0]; $('#section-title').textContent = headings[1]; $('#section-note').textContent = headings[2];
    const content = $('#content'); content.replaceChildren(); content.setAttribute('aria-busy', 'false');
    if (searching) {
      $('#result-count').textContent = `노트 ${cards.length} · 리포트 ${reports.length}`;
      if (cards.length) content.append(renderCards(cards));
      if (reports.length) { content.append(el('h3', 'search-group-title', '리포트 아카이브')); content.append(renderReports(reports)); }
      if (!cards.length && !reports.length) content.append(emptyState('검색 결과가 없습니다', '다른 단어나 더 넓은 주제로 검색해 보세요.', true));
    } else if (state.panel === 'reports') {
      $('#result-count').textContent = `${reports.length}개의 리포트`;
      content.append(el('p', 'archive-note', '기존 리포트를 원문의 맥락과 함께 보존합니다. 각 문서의 작성일과 검증 상태를 확인하고, 최신 이해는 연결된 지식 노트에서 이어서 살펴보세요.'));
      content.append(reports.length ? renderReports(reports) : emptyState('아직 등록된 리포트가 없습니다', '새 페이지에서 리포트를 추가할 수 있습니다.'));
    } else if (state.panel === 'updates') {
      const updates = [...data.updates].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      $('#result-count').textContent = `${updates.length}개의 기록`; content.append(renderUpdates(updates));
    } else {
      $('#result-count').textContent = state.panel === 'bookmarks' ? `노트 ${cards.length} · 리포트 ${reports.length}` : `${cards.length}개의 노트`;
      if (state.panel === 'direction') content.append(el('p', 'direction-note', '목표는 인간의 정상 유지 원리를 이해하고, 노화에 개입할 수 있는 제어점을 찾는 것입니다. 아래의 계획과 열린 질문은 확정된 결론이 아니라, 근거를 통해 고쳐 나갈 연구 방향입니다.'));
      if (state.panel === 'bookmarks') content.append(el('p', 'local-note', '북마크와 읽음 표시는 이 브라우저에만 저장됩니다. 다른 기기 또는 공개 사이트의 원본에는 반영되지 않습니다.'));
      if (cards.length || state.panel === 'board') content.append(renderCards(cards));
      if (state.panel === 'bookmarks' && reports.length) { content.append(el('h3', 'search-group-title', '저장한 리포트')); content.append(renderReports(reports)); }
      if (!cards.length && (state.panel !== 'bookmarks' || !reports.length) && state.panel !== 'board') content.append(emptyState(state.panel === 'bookmarks' ? '저장한 노트가 없습니다' : '조건에 맞는 노트가 없습니다', state.panel === 'bookmarks' ? '카드의 북마크를 누르면 여기에서 다시 볼 수 있습니다.' : '필터를 바꾸거나 새 페이지를 추가해 보세요.', Boolean(state.tag || state.status || state.column)));
    }
  }
  function emptyState(title, text, reset = false) {
    const node = el('div', 'empty-state'); node.append(icon('search'), el('h3', '', title), el('p', '', text));
    if (reset) node.append(button('검색과 필터 초기화', '', resetFilters)); return node;
  }
  function renderCards(cards) {
    if (state.view === 'table') return renderTable(cards);
    if (state.view === 'gallery') { const gallery = el('div', 'gallery'); cards.forEach(card => gallery.append(renderCard(card))); return cards.length ? gallery : emptyState('조건에 맞는 노트가 없습니다', '검색어나 필터를 바꿔 보세요.', true); }
    const board = el('div', 'board');
    const columns = state.column ? data.columns.filter(column => column.id === state.column) : data.columns;
    for (const column of columns) {
      const items = cards.filter(card => card.column === column.id), node = tint(el('section', 'board-column'), column);
      const header = el('div', 'column-header'), title = el('h3', 'column-title'); title.append(el('span', 'topic-dot'), document.createTextNode(column.title));
      header.append(title, el('span', 'column-count', items.length)); node.append(header, el('p', 'column-description', column.description || ''));
      const list = el('div', 'card-list'); items.forEach(card => list.append(renderCard(card)));
      if (!items.length) list.append(el('div', 'column-empty', '이 칼럼에 표시할 노트가 없습니다.'));
      node.append(list, button('새 페이지', 'column-add', () => openEditor('card', null, column.id), 'file'));
      board.append(node);
    }
    return board;
  }
  function renderCard(card) {
    const wrapper = el('article', 'note-card'); wrapper.dataset.cardId = card.id;
    const open = button('', 'card-open', () => navigateDetail('card', card.id)); open.setAttribute('aria-label', `${card.title} 상세 보기`);
    const top = el('div', 'card-topline'), type = el('span', 'card-type'); type.append(icon('file'), document.createTextNode(card.type || '연구 노트'));
    if (isRead('card', card.id)) { const mark = el('span', 'read-dot'); mark.title = '읽음'; type.append(mark); }
    top.append(type); open.append(top, el('h4', 'card-title', card.title), el('p', 'card-summary', card.summary || '내용을 열어 살펴보세요.'));
    const tags = el('div', 'card-tags'); card.tags.slice(0, 3).forEach(tag => tags.append(el('span', 'tag', tag))); open.append(tags);
    const bottom = el('div', 'card-bottom'), status = el('span', 'status-badge'); status.append(el('span', 'status-dot'), document.createTextNode(card.status || '기록 중'));
    bottom.append(status, el('span', '', shortDate(card.updatedAt))); open.append(bottom); wrapper.append(open, bookmarkButton('card', card.id, card.title)); return wrapper;
  }
  function bookmarkButton(kind, id, title) {
    const saved = isSaved(kind, id), node = button('', `card-bookmark${saved ? ' saved' : ''}`, event => { event.stopPropagation(); togglePreference('bookmarks', kind, id); }, 'bookmark');
    node.setAttribute('aria-label', `${title} ${saved ? '북마크 해제' : '북마크 저장'}`); node.setAttribute('aria-pressed', String(saved)); node.title = saved ? '북마크 해제' : '북마크 저장'; return node;
  }
  function renderTable(cards) {
    if (!cards.length) return emptyState('조건에 맞는 노트가 없습니다', '검색어나 필터를 바꿔 보세요.', true);
    const wrapper = el('div', 'table-wrap'), table = el('table', 'notes-table'), thead = el('thead'), header = el('tr');
    ['노트', '연구의 축', '상태', '주제', '업데이트', '저장'].forEach(text => header.append(el('th', '', text))); thead.append(header); table.append(thead);
    const tbody = el('tbody');
    cards.forEach(card => {
      const row = el('tr'), name = el('td'), column = columnFor(card.column), columnCell = el('td'), status = el('td'), tags = el('td'), bookmark = el('td');
      name.append(button(card.title, 'table-title', () => navigateDetail('card', card.id), 'file')); columnCell.append(tint(el('span', 'column-title', column?.title || card.column), column)); status.append(el('span', 'status-badge', card.status || '기록 중'));
      const tagList = el('div', 'table-tags'); card.tags.slice(0, 2).forEach(tag => tagList.append(el('span', 'tag', tag))); tags.append(tagList); bookmark.append(bookmarkButton('card', card.id, card.title));
      row.append(name, columnCell, status, tags, el('td', 'table-date', formatDate(card.updatedAt)), bookmark); tbody.append(row);
    }); table.append(tbody); wrapper.append(table); return wrapper;
  }
  function renderReports(reports) {
    const list = el('div', 'report-list');
    reports.forEach(report => {
      const node = button('', 'report-card', () => navigateDetail('report', report.id));
      const mark = el('span', 'report-icon'); mark.append(icon('file')); const body = el('div', 'report-body'), meta = el('div', 'report-meta');
      meta.append(el('span', '', formatDate(report.date)), el('span', '', report.period || '리포트'));
      if (isRead('report', report.id)) meta.append(el('span', '', '· 읽음'));
      body.append(meta, el('h3', '', report.title), el('p', '', report.summary || '리포트 원문과 출처를 살펴보세요.'));
      const arrow = icon('arrow'); arrow.classList.add('report-arrow'); node.append(mark, body, arrow); list.append(node);
    }); return list;
  }
  function renderUpdates(updates) {
    if (!updates.length) return emptyState('아직 진행 기록이 없습니다', '노트를 편집하면 변경 기록이 여기에 쌓입니다.');
    const timeline = el('div', 'timeline');
    updates.forEach(update => {
      const entry = el('article', 'timeline-entry'), time = el('time', '', formatDate(update.date)); if (update.date) time.dateTime = update.date;
      entry.append(time, el('h3', '', update.title), el('p', '', update.body || ''));
      const links = el('div', 'timeline-links'); (update.cardIds || []).forEach(id => { const card = data.cards.find(item => item.id === id); if (card) links.append(button(card.title, '', () => navigateDetail('card', id))); });
      if (links.children.length) entry.append(links); timeline.append(entry);
    }); return timeline;
  }

  function navigateDetail(kind, id) {
    if (!$('#detail-dialog').open) { returnHash = location.hash || '#board'; detailFocus = document.activeElement; }
    location.hash = `${kind}/${encodeURIComponent(id)}`;
  }
  function renderDetail() {
    if (!currentDetail) return;
    const { kind, id } = currentDetail, item = (kind === 'card' ? data.cards : data.reports).find(record => record.id === id);
    if (!item) { closeDetail(); toast('이 기록을 찾을 수 없습니다.'); return; }
    const root = $('#detail-content'); root.replaceChildren();
    const column = kind === 'card' ? columnFor(item.column) : null;
    $('#detail-breadcrumb').textContent = kind === 'card' ? `지식 보드 / ${column?.title || '연구 노트'}` : '리포트 아카이브';
    const eyebrow = el('div', 'detail-eyebrow'); eyebrow.append(el('span', '', kind === 'card' ? item.type || '연구 노트' : item.period || '리포트'), el('span', '', formatDate(kind === 'card' ? item.updatedAt : item.date)));
    if (kind === 'card' && item.status) eyebrow.append(el('span', 'status-badge', item.status));
    const title = el('h1', 'detail-title', item.title); title.id = 'detail-title'; root.append(eyebrow, title);
    if (item.summary) root.append(el('p', 'detail-summary', item.summary));
    if (kind === 'card') { const tags = el('div', 'detail-tags'); item.tags.forEach(tag => tags.append(el('span', 'tag', tag))); root.append(tags); }
    const actions = el('div', 'detail-actions');
    actions.append(button(isSaved(kind, id) ? '저장됨' : '북마크', `small-button${isSaved(kind, id) ? ' selected' : ''}`, () => togglePreference('bookmarks', kind, id), 'bookmark'));
    actions.append(button(isRead(kind, id) ? '읽음' : '읽음으로 표시', `small-button${isRead(kind, id) ? ' selected' : ''}`, () => togglePreference('read', kind, id), 'check'));
    actions.append(button('편집', 'small-button', () => openEditor(kind, id), 'file'));
    if (kind === 'card') {
      const move = el('select', 'move-select'); move.setAttribute('aria-label', '이 노트를 다른 칼럼으로 이동');
      data.columns.forEach(candidate => { const option = el('option', '', `이동: ${candidate.title}`); option.value = candidate.id; move.append(option); }); move.value = item.column;
      move.disabled = busyPublishing;
      move.addEventListener('change', () => { if (busyPublishing) { move.value = item.column; return; } const destination = move.value; item.column = destination; item.updatedAt = today(); recordUpdate(`노트 이동: ${item.title}`, `${column?.title || ''} → ${columnFor(destination)?.title || destination}`, [id]); persistDraft(); render(); renderDetail(); toast('칼럼을 변경하고 이 기기에 저장했습니다.'); }); actions.append(move);
    }
    if (kind === 'report' && item.file) actions.append(link('가져온 원본 파일', item.file, 'small-button', true));
    root.append(actions);
    const evidence = kind === 'card' ? item.evidence : item.verification;
    if (evidence) { const note = el('div', 'evidence-note'); note.append(el('strong', '', kind === 'card' ? '근거와 확실성' : '리포트 검증 상태'), document.createTextNode(evidence)); root.append(note); }
    if (kind === 'card') for (const section of item.sections) { const node = el('section', 'detail-section'); if (section.heading) node.append(el('h2', '', section.heading)); node.append(markdown(section.body)); root.append(node); }
    else root.append(markdown(item.body || '아직 본문이 등록되지 않았습니다.'));
    if (item.sources?.length) root.append(renderSources(item.sources));
    if (kind === 'card') {
      const related = item.related.map(relatedId => data.cards.find(card => card.id === relatedId)).filter(Boolean);
      if (related.length) { const section = el('section', 'related-section'), list = el('div', 'related-list'); section.append(el('h2', '', '이어서 읽기')); related.forEach(card => { const node = button(card.title, 'related-link', () => navigateDetail('card', card.id)); node.append(icon('arrow')); list.append(node); }); section.append(list); root.append(section); }
    }
    const note = el('p', 'detail-local-notice', '북마크·읽음·편집 초안은 이 브라우저에 저장됩니다. 공개본 변경에는 별도 게시가 필요합니다.'); root.append(note);
  }
  function renderSources(sources) {
    const section = el('section', 'source-section'), list = el('ol', 'source-list'); section.append(el('h2', '', `출처와 참고 자료 (${sources.length})`));
    sources.forEach((source, index) => {
      const row = el('li', 'source-item'); row.id = `source-${index + 1}`; row.append(el('span', 'source-index', String(index + 1).padStart(2, '0')));
      const body = el('div'), anchor = link(source.title || source.url, source.url); anchor.append(icon('external')); body.append(anchor);
      const url = safeURL(source.url); if (url) body.append(el('span', 'source-domain', new URL(url).hostname.replace(/^www\./, '')));
      if (source.note) body.append(el('p', '', source.note)); row.append(body); list.append(row);
    }); section.append(list); return section;
  }
  function closeDetail(changeHash = true) {
    const dialog = $('#detail-dialog'); currentDetail = null;
    if (dialog.open) dialog.close();
    if (changeHash && /^(#card\/|#report\/)/.test(location.hash)) history.replaceState(null, '', returnHash.startsWith('#card/') || returnHash.startsWith('#report/') ? '#board' : returnHash);
    if (detailFocus?.isConnected) detailFocus.focus();
  }
  function route() {
    if (!data) return;
    let hash = location.hash.slice(1), type, id;
    try { const slash = hash.indexOf('/'); type = slash === -1 ? hash : hash.slice(0, slash); id = slash === -1 ? '' : decodeURIComponent(hash.slice(slash + 1)); } catch { type = 'board'; id = ''; }
    if (type === 'card' || type === 'report') {
      if (!$('#detail-dialog').open) { detailFocus ||= document.activeElement; render(); }
      currentDetail = { kind: type, id }; renderDetail();
      if (currentDetail) { if (!$('#detail-dialog').open) $('#detail-dialog').showModal(); $('#detail-dialog').scrollTop = 0; $('#close-dialog').focus(); }
      return;
    }
    closeDetail(false); state.column = type === 'column' && columnFor(id) ? id : '';
    state.panel = panelNames[type] ? type : 'board'; state.query = ''; state.tag = ''; state.status = ''; $('#search').value = '';
    returnHash = location.hash || '#board'; render();
    $('#sidebar').classList.remove('open'); $('#menu-toggle').setAttribute('aria-expanded', 'false');
  }
  function resetFilters() { state.query = ''; state.tag = ''; state.status = ''; state.column = ''; $('#search').value = ''; render(); }

  function confirmAction(title, message, label = '계속') {
    const dialog = $('#confirm-dialog'); $('#confirm-title').textContent = title; $('#confirm-message').textContent = message; $('#confirm-ok').textContent = label;
    return new Promise(resolve => {
      const finish = value => { dialog.close(); $('#confirm-ok').removeEventListener('click', yes); $('#confirm-cancel').removeEventListener('click', no); dialog.removeEventListener('cancel', cancel); resolve(value); };
      const yes = () => finish(true), no = () => finish(false), cancel = event => { event.preventDefault(); finish(false); };
      $('#confirm-ok').addEventListener('click', yes); $('#confirm-cancel').addEventListener('click', no); dialog.addEventListener('cancel', cancel); dialog.showModal(); $('#confirm-cancel').focus();
    });
  }
  function field(name, labelText, value = '', options = {}) {
    const wrapper = el('label', `editor-field${options.full ? ' full' : ''}`); wrapper.append(el('span', 'editor-label', labelText));
    let input;
    if (options.options) { input = el('select'); for (const optionData of options.options) { const option = el('option', '', typeof optionData === 'string' ? optionData : optionData.label); option.value = typeof optionData === 'string' ? optionData : optionData.value; input.append(option); } }
    else if (options.multiline) { input = el('textarea'); input.rows = options.rows || 3; }
    else { input = el('input'); input.type = options.type || 'text'; }
    input.name = name; input.value = value || ''; if (options.required) input.required = true; if (options.placeholder) input.placeholder = options.placeholder;
    if (options.maxLength) input.maxLength = options.maxLength;
    wrapper.append(input); if (options.hint) wrapper.append(el('span', 'editor-field-hint', options.hint)); return wrapper;
  }
  function openEditor(kind = 'card', id = null, column = '') {
    if (!data || busyPublishing) return;
    const existing = id ? (kind === 'card' ? data.cards : data.reports).find(item => item.id === id) : null;
    if (id && !existing) return;
    editorSession = { kind, id, column: column || data.columns[0].id };
    $('#editor-title').textContent = existing ? '페이지 편집' : '새 페이지'; $('#editor-error').textContent = ''; $('#delete-page').hidden = !existing;
    renderEditorFields(existing || {}); $('#editor-dialog').showModal(); $('input[name="title"]', $('#editor-form')).focus(); editorInitial = formSnapshot();
  }
  function renderEditorFields(item) {
    const root = $('#editor-fields'); root.replaceChildren();
    const kind = editorSession.kind;
    if (!editorSession.id) {
      const kindField = field('kind', '페이지 종류', kind, { options: [{ value: 'card', label: '연구 노트' }, { value: 'report', label: '리포트' }], full: true });
      $('select', kindField).addEventListener('change', event => {
        const previous = new FormData($('#editor-form')); editorSession.kind = event.target.value;
        renderEditorFields({ title: previous.get('title') || '', summary: previous.get('summary') || '', body: previous.get('body') || '', sections: [{ heading: '', body: previous.get('body') || '' }] });
        editorInitial = formSnapshot();
      }); root.append(kindField);
    }
    root.append(field('title', '제목', item.title, { required: true, full: true, placeholder: '지금 탐구하는 질문이나 기록의 제목', maxLength: 250 }));
    root.append(field('summary', '요약', item.summary, { multiline: true, full: true, rows: 2, hint: '보드 카드에 표시될 짧은 설명입니다.' }));
    if (kind === 'card') {
      root.append(field('column', '칼럼', item.column || editorSession.column, { options: data.columns.map(column => ({ value: column.id, label: column.title })) }));
      root.append(field('type', '기록 종류', item.type || '연구 노트', { placeholder: '개념 정리, 열린 질문, 연구 방향…' }));
      root.append(field('status', '상태', item.status || '작성 중', { placeholder: '검토 중, 확인됨, 열린 질문…' }));
      root.append(field('tags', '주제 태그', (item.tags || []).join(', '), { placeholder: '전사 조절, AlphaFold, 정상 유지' }));
      root.append(field('evidence', '근거와 확실성', item.evidence, { multiline: true, full: true, rows: 2, placeholder: '실험으로 확인된 사실인지, 해석이나 가설인지 구분해 주세요.' }));
    } else {
      root.append(field('date', '작성일', item.date || today(), { type: 'date', required: true })); root.append(field('period', '기간 또는 분류', item.period, { placeholder: '2026년 9월, 주간 리포트…' }));
      root.append(field('verification', '검증 상태', item.verification, { multiline: true, full: true, rows: 2, placeholder: '원문 보존, 출처 확인 완료, 재검토 필요…' }));
    }
    const body = kind === 'card' ? (item.sections || []).map(section => `${section.heading ? `## ${section.heading}\n\n` : ''}${section.body}`).join('\n\n') : item.body || '';
    root.append(field('body', '본문', body, { multiline: true, full: true, rows: 14, placeholder: '질문, 현재의 이해, 근거와 다음 확인 사항을 적어 주세요.', hint: 'Markdown 지원: ## 소제목, **강조**, - 목록, [출처](https://…), 표. HTML은 실행되지 않습니다.' }));
    root.append(field('sources', '출처와 참고 자료', (item.sources || []).map(source => [source.title, source.url, source.note || ''].join(' | ')).join('\n'), { multiline: true, full: true, rows: 4, placeholder: '논문 제목 | https://example.org/paper | 이 자료가 뒷받침하는 내용', hint: '한 줄에 한 자료를 입력하세요. 형식: 제목 | URL | 설명 (설명은 생략 가능)' }));
  }
  function formSnapshot() { return JSON.stringify([...new FormData($('#editor-form')).entries()]); }
  async function closeEditor() {
    if (formSnapshot() !== editorInitial && !await confirmAction('편집을 닫을까요?', '아직 저장하지 않은 편집 내용이 사라집니다.', '저장하지 않고 닫기')) return;
    $('#editor-dialog').close(); editorSession = null;
  }
  function sectionsFromMarkdown(text) {
    const sections = []; let heading = '', lines = [], inFence = false;
    const flush = () => { if (heading || lines.join('\n').trim()) sections.push({ heading, body: lines.join('\n').trim() }); };
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
      if (/^\s*```/.test(line)) inFence = !inFence;
      const match = !inFence && line.match(/^##\s+(.+)$/);
      if (match) { flush(); heading = match[1].trim(); lines = []; } else lines.push(line);
    }
    flush(); return sections;
  }
  function parseSources(text) {
    return text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      const pieces = line.split('|').map(piece => piece.trim()), title = pieces.shift(), url = pieces.shift();
      if (!title || !url || !safeURL(url)) throw new Error(`출처 ${index + 1}행을 확인하세요. 제목 | https://URL | 설명 형식이어야 합니다.`);
      return { title, url, note: pieces.join(' | ') };
    });
  }
  function recordUpdate(title, body, cardIds = []) { data.updates.unshift({ date: today(), title, body, cardIds, kind: 'note' }); }
  function persistDraft() {
    data.meta.updatedAt = today(); isDraft = true; draftPersisted = true;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, baseUpdatedAt: baseData.meta.updatedAt || '', savedAt: new Date().toISOString(), data })); }
    catch { draftPersisted = false; }
  }
  function saveEditor(event) {
    event.preventDefault(); if (!editorSession) return;
    try {
      const form = new FormData($('#editor-form')), get = name => String(form.get(name) || '').trim();
      const { kind, id } = editorSession, collection = kind === 'card' ? data.cards : data.reports, existing = collection.find(item => item.id === id);
      const title = get('title'); if (!title) throw new Error('제목을 입력하세요.');
      const sources = parseSources(get('sources')), next = existing ? clone(existing) : { id: `${kind}-${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}` };
      Object.assign(next, { title, summary: get('summary'), sources });
      if (kind === 'card') Object.assign(next, { column: get('column'), type: get('type') || '연구 노트', status: get('status') || '작성 중', evidence: get('evidence'), tags: [...new Set(get('tags').split(/[,，]/).map(tag => tag.trim()).filter(Boolean))], sections: sectionsFromMarkdown(get('body')), updatedAt: today(), related: existing?.related || [] });
      else Object.assign(next, { date: get('date') || today(), period: get('period'), verification: get('verification'), body: get('body') });
      if (existing) collection[collection.indexOf(existing)] = next; else collection.unshift(next);
      recordUpdate(`${existing ? '편집' : '새 기록'}: ${title}`, `${kind === 'card' ? '연구 노트' : '리포트'}를 ${existing ? '수정' : '추가'}했습니다.`, kind === 'card' ? [next.id] : []);
      persistDraft(); $('#editor-dialog').close(); editorSession = null; render();
      currentDetail = { kind, id: next.id }; if (location.hash === `#${kind}/${encodeURIComponent(next.id)}`) renderDetail(); else navigateDetail(kind, next.id);
      toast(draftPersisted ? '이 기기에 저장했습니다. 공개본에는 아직 반영되지 않았습니다.' : '저장 공간이 부족합니다. 변경 파일을 내보내 주세요.');
    } catch (error) { $('#editor-error').textContent = error.message || '저장 중 오류가 발생했습니다.'; }
  }
  async function deletePage() {
    if (!editorSession?.id) return;
    const { kind, id } = editorSession, list = kind === 'card' ? data.cards : data.reports, item = list.find(record => record.id === id);
    if (!item || !await confirmAction('페이지를 삭제할까요?', `“${item.title}” 페이지를 이 기기의 초안에서 삭제합니다. 공개 원본은 게시 전까지 바뀌지 않습니다.`, '페이지 삭제')) return;
    if (kind === 'card') { data.cards = data.cards.filter(card => card.id !== id); data.cards.forEach(card => { card.related = card.related.filter(relatedId => relatedId !== id); }); data.updates.forEach(update => { update.cardIds = (update.cardIds || []).filter(cardId => cardId !== id); }); }
    else data.reports = data.reports.filter(report => report.id !== id);
    recordUpdate(`삭제: ${item.title}`, `${kind === 'card' ? '연구 노트' : '리포트'}를 삭제했습니다.`); persistDraft(); $('#editor-dialog').close(); editorSession = null; closeDetail(); render(); toast('초안에서 페이지를 삭제했습니다.');
  }
  function exportData() {
    if (!data) return;
    const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json;charset=utf-8' }), url = URL.createObjectURL(blob), anchor = el('a');
    anchor.href = url; anchor.download = `research-${today()}.json`; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('현재 기록 전체를 JSON 파일로 내보냈습니다.');
  }
  async function importFile(event) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file || busyPublishing) return;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('20MB 이하의 JSON 파일을 선택해 주세요.');
      const imported = normalizeData(validateData(JSON.parse(await file.text())));
      if (!await confirmAction('이 파일의 기록으로 바꿀까요?', `노트 ${imported.cards.length}개와 리포트 ${imported.reports.length}개를 가져옵니다. 현재 이 기기의 초안을 덮어씁니다. 필요한 경우 취소하고 먼저 JSON을 내보내세요. 공개본은 그대로 유지됩니다.`, '가져오기')) return;
      data = imported; resetFilters(); persistDraft(); closeDetail(); render(); toast(draftPersisted ? '가져온 기록을 이 기기의 초안으로 저장했습니다.' : '가져왔지만 브라우저에 저장하지 못했습니다. 파일을 보관해 주세요.');
    } catch (error) { toast(`가져오기 실패: ${error.message}`); }
  }
  async function resetData() {
    if (busyPublishing || !isDraft || !await confirmAction('공개 원본으로 되돌릴까요?', '이 기기에 저장된 편집 초안이 삭제됩니다. 북마크와 읽음 표시는 유지됩니다. 필요한 초안은 먼저 JSON으로 내보내 주세요.', '원본으로 되돌리기')) return;
    try { localStorage.removeItem(DRAFT_KEY); } catch { toast('저장소 접근이 차단되어 초안을 삭제하지 못했습니다. 브라우저의 사이트 데이터를 확인해 주세요.'); return; }
    data = clone(baseData); isDraft = false; draftPersisted = true; closeDetail(); resetFilters(); render(); toast('불러온 공개 원본으로 되돌렸습니다.');
  }
  async function publishDraft() {
    if (!isDraft || !server.enabled || busyPublishing) return;
    if (!await confirmAction('연구 노트를 GitHub에 게시할까요?', '현재 편집 내용 전체가 저장소에 반영되어 공개 사이트에 표시됩니다. 개인 정보와 공개하지 않을 자료가 없는지 확인해 주세요.', 'GitHub에 게시')) return;
    busyPublishing = true; render(); if (currentDetail) renderDetail();
    try {
      const response = await fetch('./api/publish', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notebook-Request': 'publish' }, body: JSON.stringify({ data, revision: server.revision }) });
      let result; try { result = await response.json(); } catch { throw new Error('게시 서버 응답을 읽을 수 없습니다. 초안은 보존되어 있습니다.'); }
      if (typeof result.revision === 'string') server.revision = result.revision;
      if (!response.ok) throw new Error(response.status === 409 ? '공개 원본이 변경되었습니다. 초안을 JSON으로 내보낸 뒤 새로고침하고 변경 내용을 다시 반영하세요.' : result.error || result.message || '게시하지 못했습니다. 초안은 보존되어 있습니다.');
      if (!result.ok) throw new Error(result.error || '게시 결과를 확인하지 못했습니다. 초안은 보존되어 있습니다.');
      server.revision = result.revision || server.revision; baseData = clone(data); isDraft = false; draftPersisted = true;
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* The source is already saved; retaining a matching draft is harmless. */ }
      toast('GitHub에 게시했습니다. 사이트 반영까지 잠시 걸릴 수 있습니다.');
    } catch (error) { toast(error.message || '게시 중 오류가 발생했습니다. 초안은 유지됩니다.'); }
    finally { busyPublishing = false; render(); if (currentDetail) renderDetail(); }
  }

  $$('.view-tab').forEach(node => node.addEventListener('click', () => { state.view = node.dataset.view; render(); }));
  $('#search').addEventListener('input', event => { state.query = event.target.value; render(); });
  $('#tag-filter').addEventListener('change', event => { state.tag = event.target.value; render(); });
  $('#status-filter').addEventListener('change', event => { state.status = event.target.value; render(); });
  $('#clear-filters').addEventListener('click', resetFilters);
  $('#close-dialog').addEventListener('click', () => closeDetail());
  $('#detail-dialog').addEventListener('cancel', event => { event.preventDefault(); closeDetail(); });
  $('#detail-dialog').addEventListener('click', event => { if (event.target === $('#detail-dialog')) { const rect = event.target.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeDetail(); } });
  $('#copy-link').addEventListener('click', async () => { try { await navigator.clipboard.writeText(location.href); toast('이 기록의 링크를 복사했습니다.'); } catch { toast('링크를 자동 복사할 수 없습니다. 주소창의 주소를 복사해 주세요.'); } });
  $('#menu-toggle').addEventListener('click', () => { const open = $('#sidebar').classList.toggle('open'); $('#menu-toggle').setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', event => { if ($('#sidebar').classList.contains('open') && !$('#sidebar').contains(event.target) && !$('#menu-toggle').contains(event.target)) { $('#sidebar').classList.remove('open'); $('#menu-toggle').setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('keydown', event => { if (event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { event.preventDefault(); $('#search').focus(); } if (event.key === 'Escape') { $('#sidebar').classList.remove('open'); $('#menu-toggle').setAttribute('aria-expanded', 'false'); } });
  $('#new-page').addEventListener('click', () => openEditor(state.panel === 'reports' ? 'report' : 'card', null, state.column));
  $('#close-editor').addEventListener('click', closeEditor); $('#cancel-editor').addEventListener('click', closeEditor);
  $('#editor-dialog').addEventListener('cancel', event => { event.preventDefault(); closeEditor(); });
  $('#editor-form').addEventListener('submit', saveEditor); $('#delete-page').addEventListener('click', deletePage);
  $('#export-data').addEventListener('click', exportData); $('#export-draft').addEventListener('click', exportData);
  $('#import-data').addEventListener('click', () => $('#import-file').click()); $('#import-file').addEventListener('change', importFile);
  $('#reset-data').addEventListener('click', resetData); $('#publish-draft').addEventListener('click', publishDraft);
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', event => { if ((!draftPersisted && isDraft) || (editorSession && formSnapshot() !== editorInitial)) { event.preventDefault(); event.returnValue = ''; } });
  async function initialize() {
    try {
      const response = await fetch('./data/research.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`연구 데이터 응답 ${response.status}`);
      baseData = normalizeData(validateData(await response.json())); data = clone(baseData);
      try {
        const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
        if (draft?.version === 1 && draft.data) { data = normalizeData(validateData(draft.data)); isDraft = true; if (draft.baseUpdatedAt !== baseData.meta.updatedAt) toast('공개 원본이 갱신되었습니다. 이 기기의 편집 초안을 표시하고 있습니다.'); }
      } catch { toast('저장된 초안을 읽지 못해 공개 원본을 표시합니다.'); }
      route();
      // Only the optional loopback editor provides this endpoint. Public Pages remains fully static.
      if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
        try { const editorResponse = await fetch('./api/editor', { cache: 'no-store' }); if (editorResponse.ok) { const editor = await editorResponse.json(); if (editor.enabled === true && typeof editor.revision === 'string') { server = editor; render(); } } } catch { /* Static local preview needs no editor API. */ }
      }
    } catch (error) {
      $('#content').setAttribute('aria-busy', 'false'); $('#content').replaceChildren(emptyState('연구 기록을 불러오지 못했습니다', '네트워크 상태를 확인한 뒤 새로고침해 주세요. 로컬에서는 웹 서버를 통해 이 페이지를 열어 주세요.'));
      $('#meta-updated').textContent = '데이터 연결을 확인해 주세요'; $('#result-count').textContent = error.message || '불러오기 오류'; $('#new-page').disabled = true;
    }
  }
  initialize();
})();
