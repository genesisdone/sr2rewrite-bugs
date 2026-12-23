'use strict';

// Every bug is an issue in this repository. The page only reads; people write on GitHub with their own account.
const REPO = 'genesisdone/sr2rewrite-bugs';
const GITHUB = `https://github.com/${REPO}`;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const API = LOCAL ? null : `https://api.github.com/repos/${REPO}`;
const CACHE = 'sr2-bugs-cache';
const DRAFT = 'sr2-bugs-draft';
const FRESH_MS = 60_000;
const MAX_URL = 7500; // GitHub refuses much longer addresses

const STATES = {
  open: { name: 'Free to claim', about: 'Nobody works on these yet. Open one to claim it.', none: 'No free bugs right now.' },
  claimed: { name: 'Being fixed', about: 'Somebody is working on these.', none: 'Nobody has claimed a bug right now.' },
  testing: { name: 'Needs testing', about: 'These should be fixed. Try them in a new version and say if it worked.', none: 'Nothing waits for a test.' },
  fixed: { name: 'Fixed', about: 'Fixed and tested.', none: 'No bug is fixed yet.' },
  closed: { name: 'Closed', about: '', none: '' },
};
const ALL = { about: 'Every report, with duplicates and things that are not a bug.', none: 'No bugs reported yet.' };

const FIELDS = [
  { id: 'what', heading: 'What happens', kind: 'textarea', required: true, max: 2000 },
  { id: 'should', heading: 'What should happen', kind: 'textarea', max: 1000 },
  { id: 'steps', heading: 'How to make it happen', kind: 'textarea', required: true, max: 2000, hint: 'Step by step, from starting the game.' },
  { id: 'where', heading: 'Where in the game', kind: 'input', max: 150, hint: 'Mission, activity, shop or part of the map.' },
  { id: 'area', heading: 'Area', kind: 'select', required: true, pair: 'start' },
  { id: 'severity', heading: 'How bad is it', kind: 'select', required: true, pair: 'end' },
  { id: 'original', heading: 'In the original game', kind: 'select', required: true, pair: 'start' },
  { id: 'often', heading: 'How often', kind: 'select', required: true, pair: 'end' },
  { id: 'version', heading: 'Version', kind: 'input', required: true, max: 80, hint: 'The commit (git rev-parse --short HEAD) or the date you got the build.' },
  { id: 'pc', heading: 'PC', kind: 'input', max: 200, hint: 'Graphics card, processor, memory, Windows or Linux.' },
  { id: 'log', heading: 'Log', kind: 'textarea', max: 3000, log: true, hint: 'The last lines before it went wrong.' },
];

const $ = id => document.getElementById(id);
const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
let options;
let bugs = [];
let loadedAt = 0;
let loading = null;
let lastList = 'open';

/** Makes an element. Text goes in as text, never as HTML. */
function make(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(child => child !== null));
  return node;
}

function ago(date) {
  const days = Math.floor((Date.now() - new Date(date)) / 86_400_000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ---- Reading from GitHub ----

async function get(path) {
  const response = await fetch(API + path, { headers: { Accept: 'application/vnd.github.full+json' } });
  if (response.ok) return response.json();
  if (response.status === 403 || response.status === 429) {
    const reset = +response.headers.get('x-ratelimit-reset') * 1000;
    const when = reset ? `after ${new Date(reset).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'in an hour';
    throw new Error(`GitHub allows only so many visits per hour. Try again ${when}.`);
  }
  throw new Error(`GitHub answered with error ${response.status}.`);
}

async function fetchIssues() {
  if (LOCAL) return (await fetch('tests/demo.json')).json();
  const issues = [];
  for (let page = 1; ; page++) {
    const batch = await get(`/issues?state=all&per_page=100&page=${page}`);
    issues.push(...batch);
    if (batch.length < 100) return issues;
  }
}

function stateOf(issue, labels) {
  if (issue.state === 'closed') return issue.state_reason === 'completed' ? 'fixed' : 'closed';
  if (labels.includes('needs testing')) return 'testing';
  return issue.assignees.length ? 'claimed' : 'open';
}

function toBug(issue) {
  const labels = issue.labels.map(label => label.name);
  const labelled = prefix => labels.find(name => name.startsWith(prefix))?.slice(prefix.length) ?? '';
  return {
    number: issue.number,
    title: issue.title,
    html: issue.body_html ?? '',
    words: `#${issue.number} ${issue.title} ${issue.body ?? ''} ${issue.user.login} ${issue.assignees.map(a => a.login).join(' ')}`.toLowerCase(),
    state: stateOf(issue, labels),
    area: labelled('area: '),
    severity: labelled('severity: '),
    confirmed: labels.includes('confirmed'),
    duplicate: labels.includes('duplicate'),
    reporter: issue.user.login,
    holders: issue.assignees.map(person => person.login),
    comments: issue.comments,
    created: issue.created_at,
    updated: issue.updated_at,
    closed: issue.closed_at,
  };
}

function showProblem(text) {
  $('problem').hidden = !text;
  $('problem').replaceChildren();
  if (text) $('problem').append(text + ' ', make('a', { href: `${GITHUB}/issues`, textContent: 'See the bugs on GitHub' }));
}

function readCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE));
    if (!saved) return;
    bugs = saved.bugs;
    loadedAt = saved.at;
  } catch { /* no storage or an old format: load again */ }
}

function load() {
  if (loading || Date.now() - loadedAt < FRESH_MS) return loading;
  loading = (async () => {
    try {
      const issues = await fetchIssues();
      bugs = issues.filter(issue => !issue.pull_request).map(toBug);
      loadedAt = Date.now();
      showProblem('');
      try { localStorage.setItem(CACHE, JSON.stringify({ at: loadedAt, bugs })); } catch { /* full or blocked */ }
    } catch (error) {
      const offline = error instanceof TypeError;
      showProblem((offline ? 'Could not reach GitHub.' : error.message) + (bugs.length ? ` This list is from ${new Date(loadedAt).toLocaleString()}.` : ''));
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// ---- Lists ----

function stateMark(bug) {
  const mark = make('span', { className: 'state', textContent: bug.duplicate ? 'Duplicate' : STATES[bug.state].name });
  mark.style.setProperty('--c', `var(--${bug.state})`);
  return mark;
}

function facts(bug) {
  const parts = [make('span', { textContent: `#${bug.number}` })];
  const add = (text, className = '') => parts.push(make('span', { textContent: text, className }));
  if (bug.severity) add(options.severities[bug.severity] ?? bug.severity, ['crash', 'blocker'].includes(bug.severity) ? 'bad' : '');
  if (bug.area) add(bug.area);
  if (bug.state === 'fixed') add(`fixed ${ago(bug.closed)}${bug.holders.length ? ' by ' + bug.holders.join(', ') : ''}`);
  else {
    add(`reported ${ago(bug.created)} by ${bug.reporter}`);
    if (bug.holders.length) add(`${bug.state === 'testing' ? 'fixed by' : 'held by'} ${bug.holders.join(', ')}`);
  }
  if (bug.confirmed) add('happens to others too');
  if (bug.comments) add(plural(bug.comments, 'comment'));
  return parts;
}

function drawList() {
  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean).map(word => word.replace(/^@/, ''));
  const area = $('area').value;
  const severity = $('severity').value;
  const rank = Object.keys(options.severities);
  const badness = bug => (rank.indexOf(bug.severity) + 1 || rank.length + 1);
  const order = {
    bad: (a, b) => badness(a) - badness(b) || b.confirmed - a.confirmed || b.number - a.number,
    new: (a, b) => b.number - a.number,
    old: (a, b) => a.number - b.number,
    active: (a, b) => b.updated.localeCompare(a.updated),
  }[$('sort').value];

  const inTab = bugs.filter(bug => lastList === 'all' || bug.state === lastList);
  const shown = inTab
    .filter(bug => (!area || bug.area === area) && (!severity || bug.severity === severity) && words.every(word => bug.words.includes(word)))
    .sort(order);

  $('about').textContent = (STATES[lastList] ?? ALL).about;
  $('bugs').replaceChildren(...shown.map(bug => make('li', {},
    make('a', { href: `#bug/${bug.number}` },
      make('b', { textContent: bug.title }), stateMark(bug), make('span', { className: 'meta' }, ...facts(bug))))));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = !loadedAt ? ($('problem').hidden ? 'Loading…' : '')
    : inTab.length ? 'No bug here matches your search.' : (STATES[lastList] ?? ALL).none;
  for (const span of document.querySelectorAll('[data-count]')) {
    const state = span.dataset.count;
    span.textContent = loadedAt ? bugs.filter(bug => state === 'all' || bug.state === state).length : '';
  }
}

// ---- One bug ----

const ACTIONS = {
  open: [['Claim this bug', '/claim'], ['It happens to me too', '/metoo']],
  claimed: [['I fixed it', '/fixed in '], ['Give it back', '/unclaim'], ['It happens to me too', '/metoo']],
  testing: [['It works now', '/works'], ['Still broken', '/broken'], ['Give it back', '/unclaim']],
  fixed: [['It came back', '/broken']],
  closed: [],
};
const WHO = {
  '/fixed in ': 'Add the commit after it. This is for the person who claimed the bug.',
  '/unclaim': 'This is for the person who claimed the bug.',
  '/works': 'The reporter or a maintainer decides. Others can say in a comment how it went.',
  '/broken': 'The reporter or a maintainer decides. Others can say in a comment how it went.',
};

/** Shows the command for an action, copied, with the way to the comment box on GitHub. */
async function showStep(bug, command) {
  let copied = true;
  try { await navigator.clipboard.writeText(command); } catch { copied = false; }
  $('step').hidden = false;
  $('step').replaceChildren(
    make('p', {},
      copied ? 'Copied: ' : 'Copy this: ', make('code', { textContent: command.trim() }),
      '. Paste it as a comment on GitHub and send it. The bot answers in about a minute. ', WHO[command] ?? ''),
    make('a', { className: 'b main', href: `${GITHUB}/issues/${bug.number}#issue-comment-box`, target: '_blank', rel: 'noopener', textContent: 'Open the comment box' }));
  $('step').querySelector('a').focus();
}

/** Text that GitHub has already turned into safe HTML. The page's security policy also blocks any script in it. */
function rendered(html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  parsed.querySelectorAll('script, style, iframe, form, object, embed, link, meta, base').forEach(node => node.remove());
  parsed.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  parsed.querySelectorAll('[style]').forEach(node => node.removeAttribute('style'));
  parsed.querySelectorAll('a').forEach(link => { link.target = '_blank'; link.rel = 'noopener'; });
  for (const p of parsed.querySelectorAll('p')) if (p.textContent.trim() === 'No response') p.textContent = 'Not filled in.';
  return make('div', { className: 'text' }, ...parsed.body.childNodes);
}

async function showBug(number) {
  const bug = bugs.find(item => item.number === number);
  $('bug-title').textContent = bug ? bug.title : `Bug #${number}`;
  $('bug-meta').replaceChildren(...(bug ? [stateMark(bug), ...facts(bug)] : []));
  if (!bug) {
    $('bug-body').replaceChildren(make('p', {}, loadedAt ? 'This number is not in the list. ' : 'The list could not be loaded. ',
      make('a', { href: `${GITHUB}/issues/${number}`, textContent: 'Look on GitHub' })));
    if (!$('dialog').open) $('dialog').showModal();
    return;
  }

  const actions = make('div', { className: 'acts' }, ...ACTIONS[bug.state].map(([label, command], index) =>
    make('button', { type: 'button', className: index ? 'b' : 'b main', textContent: label, onclick: () => showStep(bug, command) })),
  make('a', { className: 'b', href: `${GITHUB}/issues/${number}`, target: '_blank', rel: 'noopener', textContent: 'Open on GitHub' }));
  const comments = make('section', { id: 'comments', hidden: !bug.comments }, make('h2', { textContent: 'Comments' }), make('p', { className: 'soft', textContent: 'Loading…' }));
  $('bug-body').replaceChildren(actions, make('div', { id: 'step', role: 'status', hidden: true }), rendered(bug.html), comments);
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
  if (!bug.comments) return;

  try {
    const list = LOCAL ? [] : await get(`/issues/${number}/comments?per_page=100`);
    comments.lastChild.remove();
    comments.append(...list.map(comment => make('article', { className: 'comment' },
      make('p', { className: 'meta' }, make('span', { textContent: comment.user.login }), make('span', { textContent: ago(comment.created_at) })),
      rendered(comment.body_html))));
    if (bug.comments > list.length) {
      comments.append(make('a', { href: `${GITHUB}/issues/${number}`, textContent: 'Read all comments on GitHub' }));
    }
  } catch (error) {
    comments.lastChild.textContent = error instanceof TypeError ? 'Could not reach GitHub.' : error.message;
  }
}

// ---- The report form ----

function choicesFor(id) {
  return { area: options.areas, severity: Object.values(options.severities), original: options.original, often: options.often }[id];
}

function fieldNode(field) {
  const props = { id: `f-${field.id}`, name: field.id, required: Boolean(field.required) };
  if (field.hint) props['aria-describedby'] = `h-${field.id}`;
  if (field.max) props.maxLength = field.max;
  const control = make(field.kind, props);
  if (field.log) { control.className = 'log'; control.spellcheck = false; }
  if (field.kind === 'select') {
    control.append(make('option', { value: '', textContent: 'Choose…' }), ...choicesFor(field.id).map(text => make('option', { value: text, textContent: text })));
  }
  return make('div', { className: 'field' },
    make('label', { htmlFor: props.id, textContent: field.heading + (field.required ? '' : ' (optional)') }),
    field.hint ? make('small', { id: `h-${field.id}`, textContent: field.hint }) : null,
    control);
}

function buildForm() {
  const form = $('form');
  form.append(fieldNode({ id: 'title', heading: 'Short title', kind: 'input', required: true, max: 120, hint: 'For example: Tow truck falls through the bridge.' }), make('div', { id: 'similar' }));
  let pair;
  for (const field of FIELDS) {
    if (field.pair === 'start') form.append(pair = make('div', { className: 'pair' }));
    (field.pair ? pair : form).append(fieldNode(field));
  }
  form.append(
    make('div', { className: 'field' },
      make('div', { className: 'check' },
        make('input', { type: 'checkbox', id: 'f-clean', name: 'clean', required: true }),
        make('label', { htmlFor: 'f-clean', textContent: 'This contains no game files and nothing private. I know that everybody can read it.' }))),
    make('button', { className: 'b main', type: 'submit', textContent: 'Continue on GitHub' }),
    make('div', { id: 'sent', role: 'status' }));

  try {
    for (const [id, value] of Object.entries(JSON.parse(localStorage.getItem(DRAFT)) ?? {})) {
      if (form.elements[id]) form.elements[id].value = value;
    }
  } catch { /* no draft */ }
  form.addEventListener('input', event => {
    clearError(event.target);
    if (event.target.name === 'title') showSimilar();
    try { localStorage.setItem(DRAFT, JSON.stringify(draft())); } catch { /* storage blocked */ }
  });
  form.addEventListener('submit', sendReport);
}

const draft = () => Object.fromEntries(['title', ...FIELDS.map(field => field.id)].map(id => [id, $('form').elements[id].value]));

function clearError(control) {
  control.removeAttribute('aria-invalid');
  control.closest('.field')?.querySelector('.error')?.remove();
}

function showSimilar() {
  const words = $('form').elements.title.value.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const scored = bugs
    .map(bug => ({ bug, hits: words.filter(word => bug.title.toLowerCase().includes(word)).length }))
    .filter(({ hits }) => hits && hits >= Math.min(2, words.length))
    .sort((a, b) => b.hits - a.hits).slice(0, 4);
  $('similar').replaceChildren(...(scored.length ? [
    make('b', { textContent: 'Is it one of these?' }),
    make('ul', {}, ...scored.map(({ bug }) => make('li', {}, make('a', { href: `#bug/${bug.number}`, textContent: bug.title }), ` (${STATES[bug.state].name.toLowerCase()})`))),
  ] : []));
}

/** The same layout that GitHub makes from its own form, so that the bot reads both. */
function reportBody(values) {
  return FIELDS.map(field => {
    const value = values[field.id].trim();
    const fence = '`'.repeat(Math.max(3, ...(value.match(/`+/g) ?? []).map(run => run.length + 1)));
    const shown = !value ? '_No response_' : field.log ? `${fence}text\n${value}\n${fence}` : value;
    return `### ${field.heading}\n\n${shown}`;
  }).join('\n\n');
}

async function sendReport(event) {
  event.preventDefault();
  const form = $('form');
  const missing = [...form.elements].filter(control => control.required && !(control.type === 'checkbox' ? control.checked : control.value.trim()));
  for (const control of form.elements) if (control.name) clearError(control);
  for (const control of missing) {
    control.setAttribute('aria-invalid', 'true');
    control.closest('.field').append(make('p', { className: 'error', textContent: control.type === 'checkbox' ? 'Please confirm this.' : control.tagName === 'SELECT' ? 'Please choose one.' : 'Please fill this in.' }));
  }
  if (missing.length) { missing[0].focus(); return; }

  const values = draft();
  const title = values.title.trim();
  const body = reportBody(values);
  const address = text => `${GITHUB}/issues/new?${new URLSearchParams({ title, body: text })}`;
  let url = address(body);
  let next = 'Your report is filled in on GitHub. Drag your pictures into the text there, then press Create.';
  if (url.length > MAX_URL) {
    url = address('Delete this line and paste the report here (Ctrl+V).');
    next = 'Your report is too long to hand over, so it was copied. On GitHub, paste it into the text field, add your pictures, then press Create.';
    try { await navigator.clipboard.writeText(body); } catch {
      $('sent').replaceChildren(make('p', { className: 'error', textContent: 'The report is too long and could not be copied. Please shorten the log.' }));
      return;
    }
  }
  if (!LOCAL) window.open(url, '_blank', 'noopener');
  $('sent').replaceChildren(
    make('p', { textContent: next }),
    make('div', { className: 'acts' },
      make('a', { className: 'b', href: url, target: '_blank', rel: 'noopener', textContent: 'Open GitHub again' }),
      make('button', { className: 'b', type: 'button', textContent: 'Clear the form', onclick: clearForm })));
}

function clearForm() {
  $('form').reset();
  $('sent').replaceChildren();
  $('similar').replaceChildren();
  try { localStorage.removeItem(DRAFT); } catch { /* storage blocked */ }
  $('form').elements.title.focus();
}

// ---- Which part is shown ----

function route() {
  const hash = location.hash.slice(1);
  const number = +(hash.match(/^bug\/(\d+)$/)?.[1] ?? 0);
  if (number) {
    showBug(number);
    return;
  }
  if ($('dialog').open) $('dialog').close();
  const page = ['report', 'help'].includes(hash) ? hash : 'list';
  if (page === 'list') lastList = STATES[hash] || hash === 'all' ? hash : 'open';
  show(page);
}

function show(page) {
  for (const id of ['list', 'report', 'help']) $(id).hidden = id !== page;
  for (const link of $('tabs').children) {
    if (link.hash === `#${page === 'list' ? lastList : page}`) {
      link.setAttribute('aria-current', 'page');
      link.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else link.removeAttribute('aria-current');
  }
  if (page === 'list') drawList();
}

const visiblePage = () => ['list', 'report', 'help'].find(id => !$(id).hidden);

async function refresh() {
  const shown = +(location.hash.match(/^#bug\/(\d+)$/)?.[1] ?? 0);
  const changed = () => bugs.find(bug => bug.number === shown)?.updated;
  const before = changed();
  await load();
  drawList();
  if (shown && changed() !== before) route();
}

async function start() {
  options = await (await fetch('options.json')).json();
  $('area').append(make('option', { value: '', textContent: 'Every area' }), ...options.areas.map(text => make('option', { value: text, textContent: text })));
  $('severity').append(make('option', { value: '', textContent: 'Any severity' }), ...Object.entries(options.severities).map(([value, text]) => make('option', { value, textContent: text })));
  buildForm();
  readCache();
  for (const id of ['search', 'area', 'severity', 'sort']) $(id).addEventListener('input', drawList);

  $('close').addEventListener('click', () => $('dialog').close());
  $('dialog').addEventListener('click', event => { if (event.target === $('dialog')) $('dialog').close(); });
  $('dialog').addEventListener('close', () => {
    if (!/^#bug\//.test(location.hash)) return;
    const page = visiblePage();
    history.replaceState(null, '', `#${page === 'list' ? lastList : page}`);
  });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  show('list');
  if (!/^#bug\//.test(location.hash)) route();
  await load();
  drawList();
  if (/^#bug\//.test(location.hash)) route();
}

start().catch(() => showProblem('The page could not start.'));
