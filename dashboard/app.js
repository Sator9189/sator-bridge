// The page of SATOR BRIDGE. Works from file://: data arrives as script files, there is no server.
// One page, two sizes: the window, and the card under the menu bar icon (?view=card, only inside the Mac app).
'use strict';
(() => {
  const TEXT = {
    en: {
      idle: 'All agents are free', waiting: 'Waiting for data', now: (n) => `${n} ${n === 1 ? 'task is' : 'tasks are'} running`, starting: 'starting', you: 'You',
      today: 'Today', week: '7 days', all: 'All time', sum: { today: 'new tokens today', week: 'new tokens in 7 days', all: 'new tokens in total' }, tokens: 'tokens',
      tasks: 'Tasks', recent: 'Recent tasks', running: 'Now', yesterday: 'Yesterday', earlier: 'Earlier', byDay: 'By day', units: { 1: 'tokens', 1e3: 'thousand tokens', 1e6: 'million tokens' }, costly: 'Most expensive tasks', expand: 'Open the window', settings: 'Settings', back: 'Done',
      done: 'Tasks completed', of: (a, b) => `${a} of ${b}`, cache: 'Read from cache, much cheaper', time: 'Average time', partial: 'Totals are incomplete: the history was damaged once.',
      asked: (to, from) => `${to} for ${from}`, askedYou: (to) => `${to} for you`, search: 'Search', anyAgent: 'All agents', anyStatus: 'Any status', anyProject: 'All projects', read: 'reading', write: 'writing',
      st: { queued: 'starting', running: 'running', completed: 'done', failed: 'failed', cancelled: 'cancelled', timed_out: 'timed out', lost: 'lost' },
      why: {
        rate_limit: 'The plan limit of this agent is used up. Wait for the reset or give the task to another one.', auth: 'The agent asks you to sign in again.', timeout: 'The agent did not finish in the time it had.',
        lost: 'The process of the task disappeared before it finished. This happens after a restart or a shutdown.', no_cli: 'The program of the agent was not found or does not start.', denied: 'The agent was missing a permission.', empty: 'The agent finished without an answer.',
        account: 'The account of this agent does not work right now. Check it on the website of the service.', model: 'The agent does not know this model.', tools: 'The agent lost its tools and could not do the task.', no_protection: 'Codex did not turn on the protection of key files, so the task was not started.',
      },
      none: 'Nothing matches.', emptyTitle: 'No tasks yet', emptyText: 'Open a new chat in Claude Code, Codex or Antigravity and ask it to pass something on. The task shows up here at once.', emptyQuote: 'Ask Codex to check README.md for mistakes',
      stop: 'Stop', sure: 'Really stop?', sureShort: 'Sure?', stopping: 'Stopping', stopFailed: 'Could not stop', finder: 'Show in Finder',
      act: { read: 'reads', search: 'searches the project', edit: 'edits', diff: 'looks at the changes', test: 'runs tests', build: 'builds and checks', web: 'looks on the web', run: 'runs a command', wait: 'waits for a command', tool: 'uses a tool' },
      changes: 'What this task changed', undo: 'Take back', redo: 'Put in again', undoSure: 'Really take back?', redoSure: 'Really put in again?', undoing: 'Working', undone: 'The changes of this task were taken back.', commit: 'The agent made a commit, so the changes cannot be taken back here.',
      undoFailed: 'That did not work, check the files yourself.', later: (f) => `Nothing was touched: these files were edited after the task: ${f}`, binary: 'not text',
      copy: 'Copy', copied: 'Copied', notCopied: 'Could not copy', resume: 'Continue in CLI', resumeCopied: 'Command copied', draft: 'Written before the failure', more: 'Details', close: 'Close', prompt: 'Request', course: 'Steps', answer: 'Answer', raw: 'Full record', noSteps: 'No steps yet.', noAnswer: 'No answer yet.', loading: 'Loading', gone: 'The record was removed: only the newest ones are kept.',
      f: { project: 'Project', model: 'Model', mode: 'Mode', status: 'Status', took: 'Time', steps: 'Steps', tokens: 'Tokens', files: 'Changed files', tree: 'Separate copy', exit: 'Exit code' },
      notNamed: 'not reported by the agent', tok: (n) => `${n.fresh} new (request ${n.input}, written to cache ${n.written}, answer ${n.output}, of it thinking ${n.thinking}) and ${n.cached} from cache`, sec: 's', min: 'min', other: 'RU',
      set: { notch: 'Panel at the camera notch', side: 'Tab at the edge of the screen', notify: 'Tell me when a task is finished', login: 'Start with the Mac' }, denied: 'macOS blocks the messages. Allow them: System Settings, Notifications, SATOR BRIDGE.',
    },
    ru: {
      idle: 'Все агенты свободны', waiting: 'Жду данные', now: (n) => `В работе: ${n}`, starting: 'запускается', you: 'Ты',
      today: 'Сегодня', week: '7 дней', all: 'Всё время', sum: { today: 'новых токенов сегодня', week: 'новых токенов за 7 дней', all: 'новых токенов за всё время' }, tokens: 'токенов',
      tasks: 'Задачи', recent: 'Последние задачи', running: 'Сейчас', yesterday: 'Вчера', earlier: 'Раньше', byDay: 'По дням', units: { 1: 'токены', 1e3: 'тыс. токенов', 1e6: 'млн токенов' }, costly: 'Самые дорогие задачи', expand: 'Развернуть', settings: 'Настройки', back: 'Готово',
      done: 'Выполнено задач', of: (a, b) => `${a} из ${b}`, cache: 'Из кэша, намного дешевле', time: 'Среднее время', partial: 'Итоги неполные: история однажды была повреждена.',
      asked: (to, from) => `${to} по просьбе ${from}`, askedYou: (to) => `${to} по твоей просьбе`, search: 'Поиск', anyAgent: 'Все агенты', anyStatus: 'Любой статус', anyProject: 'Все проекты', read: 'чтение', write: 'запись',
      st: { queued: 'запуск', running: 'работает', completed: 'готово', failed: 'ошибка', cancelled: 'отменена', timed_out: 'не успел', lost: 'потеряна' },
      why: {
        rate_limit: 'Закончился лимит подписки этого агента. Дождись обновления лимита или передай задачу другому.', auth: 'Агент просит войти в аккаунт заново.', timeout: 'Агент не уложился в отведённое время.',
        lost: 'Процесс задачи пропал, не закончив работу. Так бывает после перезагрузки или выключения.', no_cli: 'Программа агента не найдена или не запускается.', denied: 'Агенту не хватило разрешений.', empty: 'Агент закончил без ответа.',
        account: 'Аккаунт этого агента сейчас не работает. Проверь его на сайте сервиса.', model: 'Агент не знает такой модели.', tools: 'Агент остался без своих инструментов и не смог выполнить задачу.', no_protection: 'Codex не включил защиту файлов с ключами, поэтому задача не запущена.',
      },
      none: 'Ничего не нашлось.', emptyTitle: 'Задач пока нет', emptyText: 'Открой новый чат в Claude Code, Codex или Antigravity и попроси передать что-нибудь другому агенту. Задача сразу появится здесь.', emptyQuote: 'Попроси Codex проверить README.md на ошибки',
      stop: 'Остановить', sure: 'Точно остановить?', sureShort: 'Точно?', stopping: 'Останавливаю', stopFailed: 'Не удалось остановить', finder: 'Показать в Finder',
      act: { read: 'читает', search: 'ищет по проекту', edit: 'правит', diff: 'смотрит изменения', test: 'гоняет тесты', build: 'собирает и проверяет', web: 'смотрит в интернете', run: 'выполняет команду', wait: 'ждёт, пока закончится команда', tool: 'пользуется инструментом' },
      changes: 'Что изменила эта задача', undo: 'Отменить правки', redo: 'Вернуть правки', undoSure: 'Точно отменить?', redoSure: 'Точно вернуть?', undoing: 'Минуту', undone: 'Правки этой задачи отменены.', commit: 'Агент сделал коммит (сохранил версию в git), поэтому отменить правки отсюда нельзя.',
      undoFailed: 'Не получилось, файлы проверь сам.', later: (f) => `Ничего не тронуто: эти файлы менялись уже после задачи: ${f}`, binary: 'не текст',
      copy: 'Скопировать', copied: 'Скопировано', notCopied: 'Не удалось', resume: 'Продолжить в CLI', resumeCopied: 'Команда скопирована', draft: 'Что агент успел написать', more: 'Подробнее', close: 'Закрыть', prompt: 'Запрос', course: 'Ход работы', answer: 'Ответ', raw: 'Полная запись', noSteps: 'Шагов пока нет.', noAnswer: 'Ответа пока нет.', loading: 'Загружаю', gone: 'Запись удалена: хранятся только последние.',
      f: { project: 'Проект', model: 'Модель', mode: 'Режим', status: 'Статус', took: 'Время', steps: 'Шаги', tokens: 'Токены', files: 'Изменённые файлы', tree: 'Отдельная копия', exit: 'Код выхода' },
      notNamed: 'агент не сообщает', tok: (n) => `${n.fresh} новых (запрос ${n.input}, запись в кэш ${n.written}, ответ ${n.output}, из них размышления ${n.thinking}) и ${n.cached} из кэша`, sec: 'с', min: 'мин', other: 'EN',
      set: { notch: 'Панель у выреза камеры', side: 'Плашка у края экрана', notify: 'Сообщать, когда задача готова', login: 'Запускать при включении Mac' }, denied: 'macOS блокирует сообщения. Разреши их: Системные настройки, Уведомления, SATOR BRIDGE.',
    },
  };
  const AGENTS = ['claude', 'codex', 'antigravity'];
  const RESUME_CLI = { claude: 'claude --resume', codex: 'codex resume', antigravity: 'agy --resume' };
  const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  const GLYPHS = { claude: 'M12 4v16M5 8l14 8M19 8 5 16', codex: 'm5 7 5 5-5 5M12.5 17.5H19', antigravity: 'M12 16V4M7 9l5-5 5 5M6 20h12', other: 'M12 4a4 4 0 1 0 .01 0M4 20c1-5 4-7 8-7s7 2 8 7' };
  const LETTERS = {
    S: 'M17 3H8A4.5 4.5 0 0 0 8 12H12.5A4.5 4.5 0 0 1 12.5 21H3', A: 'M3 21V10A7 7 0 0 1 17 10V21M3 14.5H17', T: 'M2 3H18M10 3V21', O: 'M10 3A7 7 0 0 1 17 10V14A7 7 0 0 1 3 14V10A7 7 0 0 1 10 3Z',
    R: 'M4 21V3H12A4.5 4.5 0 0 1 12 12H4M11 12 17 21', B: 'M4 12V3H11.5A4.5 4.5 0 0 1 11.5 12H4V21H12.5A4.5 4.5 0 0 0 12.5 12', I: 'M4 3V21', D: 'M4 3H9A9 9 0 0 1 9 21H4Z', G: 'M16.3 7A7 7 0 0 0 3 10V14A7 7 0 0 0 17 14V13H11.5', E: 'M17 3H4V21H17M4 12H14',
  };
  const ACTIVE = ['queued', 'running'];
  const BAD = ['failed', 'timed_out', 'lost'];
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const native = window.webkit?.messageHandlers?.app;
  const card = query.get('view') === 'card';
  const post = (message) => native?.postMessage(message);
  const stored = (key, value) => {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch { /* storage may be off */ }
    return null;
  };
  document.body.classList.toggle('card', card);
  document.body.classList.toggle('native', Boolean(native));

  let lang = (native ? null : stored('lang')) || query.get('lang') || navigator.language.slice(0, 2);
  if (!TEXT[lang]) lang = 'en';
  let T = TEXT[lang];
  let state = null;
  let period = 'today';
  let expanded = null; // the task whose answer is open in the list
  let selected = null; // the task in the side panel
  let settings = null;
  const stopping = new Map(); // job id -> 'sure', 'stopping' or 'stopFailed', the word on its button
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const records = new Map(); // job id -> full record or null when it is gone

  /** Text always goes in as text, never as HTML: it comes from models. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'color') node.style.setProperty('--c', `var(--${v})`);
      else if (k === 'data') Object.assign(node.dataset, v);
      else if (k.includes('-') || k === 'role') node.setAttribute(k, v);
      else node[k] = v;
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }
  function svg(tag, props = {}, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
    node.append(...children);
    return node;
  }
  const glyph = (name) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: GLYPHS[name] }));
  function wordmark() {
    let x = 0;
    const paths = [];
    for (const c of 'SATOR BRIDGE') {
      if (c !== ' ') paths.push(svg('path', { transform: `translate(${x} 0)`, d: LETTERS[c] }));
      x += c === ' ' ? 20 : c === 'I' ? 17 : 30;
    }
    return svg('svg', { viewBox: `0 0 ${x - 8} 24`, role: 'img', 'aria-label': 'SATOR BRIDGE' }, ...paths);
  }

  const locale = () => (lang === 'ru' ? 'ru-RU' : 'en-GB');
  const compact = (n) => new Intl.NumberFormat(locale(), n < 10000 ? { maximumFractionDigits: 0 } : { notation: 'compact', maximumSignificantDigits: 3 }).formatToParts(n);
  const num = (n) => compact(n).map((p) => p.value).join('');
  const time = (ms) => (ms < 59500 ? `${Math.max(0, Math.round(ms / 1000))} ${T.sec}` : `${Math.floor(Math.round(ms / 1000) / 60)} ${T.min} ${Math.round(ms / 1000) % 60} ${T.sec}`);
  const clock = (iso, seconds) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const place = (name) => (AGENTS.includes(name) ? name : 'other');
  const asked = (r) => (AGENTS.includes(r.caller) ? T.asked(NAMES[r.target], NAMES[r.caller]) : r.caller === 'user' ? T.askedYou(NAMES[r.target]) : NAMES[r.target]);
  const fresh = (t) => (t ? t.total - t.cache_read : 0);
  const tookMs = (r) => r.duration_ms ?? Date.now() - Date.parse(r.started_at);
  const titleOf = (r) => r.prompt_preview.replace(/\s+/g, ' ').trim();
  const allRuns = () => [...state.active, ...state.recent];

  // --- data ---

  function loadScript(src) {
    return new Promise((resolve) => {
      const tag = el('script', { src: `${src}?t=${Date.now()}` });
      const done = (ok) => { tag.remove(); resolve(ok); };
      tag.onload = () => done(true);
      tag.onerror = () => done(false);
      document.head.append(tag);
    });
  }

  let loading = false;
  async function poll() {
    if (loading) return;
    loading = true;
    try {
      const ok = await loadScript('./state.js');
      const next = (ok && window.__SATOR_BRIDGE_STATE__) || null;
      if (next ? next.generated_at !== state?.generated_at : state?.generated_at !== null) {
        const before = state;
        for (const id of stopping.keys()) if (!next?.active.some((r) => r.job_id === id)) stopping.delete(id);
        state = next ?? { generated_at: null, active: [], recent: [], totals: { all: null, by_target: {}, by_pair: {}, by_day: {} } };
        if (!before) enter();
        render();
        if (before) celebrate(before, state);
        for (const id of new Set([expanded, selected])) if (id) await loadRecord(id);
      }
    } finally {
      loading = false;
    }
  }

  async function loadRecord(id) {
    const summary = allRuns().find((r) => r.job_id === id);
    const known = records.get(id);
    if (known && known.updated_at === summary?.updated_at) return;
    const ok = await loadScript(`./runs/${id}.js`);
    records.set(id, (ok && window.__SATOR_BRIDGE_RUNS__?.[id]) || null);
    if (window.__SATOR_BRIDGE_RUNS__) delete window.__SATOR_BRIDGE_RUNS__[id];
    if (expanded === id) renderLists();
    if (selected === id) renderInspector();
  }

  // --- the bridge ---

  const SIZE = card ? { r: 23, span: 120, top: 26, foot: 118, sag: 36, you: 152, youR: 10 } : { r: 36, span: 380, top: 74, foot: 230, sag: 52, you: 288, youR: 17 };
  const wires = new Map(); // "a>b" -> { path, length, from, to }
  let spots = {};

  function layout() {
    const box = $('scene').getBoundingClientRect();
    if (!box.width) return;
    const canvas = $('sparks');
    canvas.width = box.width * devicePixelRatio;
    canvas.height = box.height * devicePixelRatio;
    const mid = box.width / 2;
    const span = Math.min(SIZE.span, box.width * (card ? 0.4 : 0.36));
    spots = { claude: [mid - span, SIZE.foot], antigravity: [mid, SIZE.top], codex: [mid + span, SIZE.foot], other: [mid, SIZE.you] };
    const { r } = SIZE;
    const lean = r * 0.8;
    const via = { 'antigravity,claude': [mid - span + lean, SIZE.top], 'antigravity,codex': [mid + span - lean, SIZE.top], 'claude,codex': [mid, SIZE.foot + SIZE.sag], 'claude,other': [mid - span / 2, SIZE.you], 'codex,other': [mid + span / 2, SIZE.you], 'antigravity,other': [mid + span * 0.62, (SIZE.top + SIZE.you) / 2] };
    const line = (from, to) => `M${spots[from]}Q${via[[from, to].sort()]} ${spots[to]}`;
    const root = $('wires');
    root.replaceChildren();
    wires.clear();
    const active = state?.active ?? [];
    for (const pair of [['claude', 'antigravity'], ['antigravity', 'codex'], ['claude', 'codex']]) root.append(svg('path', { d: line(...pair) }));
    const defs = svg('defs');
    root.append(defs);
    for (const { caller, target } of active) {
      const from = place(caller);
      const key = `${from}>${target}`;
      if (wires.has(key)) continue;
      const [[x1, y1], [x2, y2]] = [spots[from], spots[target]];
      const id = `flow-${from}-${target}`;
      defs.append(svg('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1, y1, x2, y2 }, svg('stop', { style: `stop-color:var(--${from})` }), svg('stop', { offset: 1, style: `stop-color:var(--${target})` })));
      const path = svg('path', { d: line(from, target), class: 'busy', style: `stroke:url(#${id})` });
      root.append(path, arrow(path, target));
      wires.set(key, { path, length: path.getTotalLength(), from, to: target });
    }
    const lit = active[0]?.target;
    const { style } = document.body;
    style.setProperty('--gc', lit ? `var(--${lit})` : 'transparent');
    if (lit) for (const [k, v] of [['--gx', spots[lit][0]], ['--gy', spots[lit][1]]]) style.setProperty(k, `${v}px`);

    const { all, by_target } = state ? aggregate() : { by_target: {} };
    document.body.style.setProperty('--turn', `-${Date.now() % 1500}ms`); // the lights go on turning where they were
    const names = active.some((x) => place(x.caller) === 'other') ? [...AGENTS, 'other'] : AGENTS;
    $('nodes').replaceChildren(...names.map((name) => {
      const mine = active.filter((x) => x.target === name);
      const [run] = mine;
      const tokens = `${num(fresh(by_target[name]?.tokens))}${card ? '' : ` ${T.tokens}`}`;
      const lines = name === 'other' ? [] : card ? [`${NAMES[name]} ${tokens}`] : run ? [titleOf(run)] : [tokens];
      const node = el('div', { className: `node${run ? ' busy' : ''}${name === 'other' ? ' other' : ''}`, color: name }, el('div', { className: 'orb' }, glyph(name)), el('b', {}, NAMES[name] ?? T.you, run && !card && name === 'antigravity' ? el('time', { data: { since: run.started_at, more: mine.length > 1 ? ` +${mine.length - 1}` : '' } }) : null), ...lines.map((text) => el('span', { title: text }, text)));
      // Under Antigravity stands the big number, so its time stands beside the name and only the feet of the arch have room for the live line.
      if (run && !card && name !== 'antigravity') node.append(el('span', { className: 'step', data: { since: run.started_at, more: mine.length > 1 ? ` +${mine.length - 1}` : '', event: doing(run) } }));
      node.style.setProperty('--share', fresh(by_target[name]?.tokens) / (fresh(all?.tokens) || 1));
      [node.style.left, node.style.top] = spots[name].map((v) => `${v}px`);
      return node;
    }));
    countTo(state ? fresh(all?.tokens) : 0);
    $('live').textContent = !state ? T.waiting : active.length ? T.now(active.length) : T.idle;
    tick();
  }

  /** The big number runs to its new value. */
  let shown = 0;
  let counting = 0;
  function countTo(goal) {
    cancelAnimationFrame(counting);
    const [from, start] = [shown, performance.now()];
    const write = (n) => {
      shown = n;
      const parts = compact(Math.round(n));
      const unit = parts.filter((p) => p.type === 'compact').map((p) => p.value).join('');
      $('sum').firstElementChild.textContent = parts.filter((p) => p.type !== 'compact').map((p) => p.value).join('').trim();
      $('sum').lastElementChild.textContent = `${unit} ${T.sum[card ? 'today' : period]}`.trim();
    };
    if (calm.matches || document.hidden || from === goal) return write(goal);
    const move = (now) => {
      const t = Math.min(1, Math.max(0, now - start) / 700);
      write(from + (goal - from) * (1 - (1 - t) ** 4));
      if (t < 1) counting = requestAnimationFrame(move);
    };
    counting = requestAnimationFrame(move);
    return undefined;
  }

  /** Plays the entrance of the page once. */
  let entering = 0;
  function enter() {
    document.body.classList.add('enter');
    clearTimeout(entering);
    entering = setTimeout(() => document.body.classList.remove('enter'), 1000);
  }

  /** Points at the agent that does the task, so the direction is clear without the moving seeds. */
  function arrow(path, target) {
    const size = card ? 5 : 8;
    const [x, y] = spots[target];
    let at = path.getTotalLength();
    const gap = SIZE.r + (card ? 8 : 14);
    for (let p = path.getPointAtLength(at); at > 0 && Math.hypot(p.x - x, p.y - y) < gap; p = path.getPointAtLength(at)) at -= 1;
    const [tip, tail] = [path.getPointAtLength(at), path.getPointAtLength(at - size)];
    const angle = (Math.atan2(tip.y - tail.y, tip.x - tail.x) * 180) / Math.PI;
    return svg('path', { class: 'arrow', d: `M0 0L${-size * 1.7} ${-size}V${size}Z`, transform: `translate(${tip.x} ${tip.y}) rotate(${angle})`, style: `fill:var(--${target})` });
  }

  /** Everything that changes every second. */
  function tick() {
    for (const node of document.querySelectorAll('[data-since]')) {
      const { since, more = '', event } = node.dataset;
      node.textContent = `${time(Date.now() - Date.parse(since))}${more}${event ? `, ${event}` : ''}`;
    }
  }

  // Seeds fly from the caller to the agent at work and scatter around it. The loop stops when nothing moves.
  const scale = card ? 0.62 : 1;
  let seeds = [];
  let frame = 0;
  let last = 0;

  const colorOf = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  function sow(wire, back = false) {
    seeds.push({ wire, back, t: 0, speed: 0.3 + Math.random() * 0.3, side: (Math.random() - 0.5) * 18 * scale, r: (1.2 + Math.random() * 2.2) * scale, color: colorOf(Math.random() < 0.5 ? wire.from : wire.to) });
  }
  /** A finished task flies home. */
  function celebrate(before, after) {
    if (calm.matches || document.hidden) return;
    for (const r of before.active) {
      if (after.recent.find((a) => a.job_id === r.job_id)?.status !== 'completed') continue;
      const [from, to] = [place(r.caller), r.target];
      const [a, b] = [spots[from], spots[to]];
      const pair = [from, to].includes('antigravity') ? [from === 'antigravity' ? b[0] : a[0], SIZE.top] : [(a[0] + b[0]) / 2, SIZE.foot + SIZE.sag];
      const path = svg('path', { d: `M${a}Q${pair} ${b}` });
      const wire = { path, length: path.getTotalLength(), from, to };
      for (let i = 0; i < 70; i++) sow(wire, true);
    }
    run();
  }
  function run() {
    if (!frame && !calm.matches) {
      last = performance.now();
      frame = requestAnimationFrame(step);
    }
  }
  function step(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const w of wires.values()) if (Math.random() < dt * (card ? 9 : 17)) sow(w);
    const canvas = $('sparks');
    const g = canvas.getContext('2d');
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const born = [];
    seeds = seeds.filter((s) => {
      s.t += dt * s.speed;
      if (s.free) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        g.globalAlpha = Math.max(0, 1 - s.t);
      } else {
        const { path, length } = s.wire;
        const at = (t) => path.getPointAtLength(length * (s.back ? 1 - t : t));
        const p = at(Math.min(1, s.t));
        const q = at(Math.min(1, s.t + 0.01));
        const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const spread = s.side * Math.sin(Math.PI * Math.min(1, s.t * 0.9 + 0.1));
        s.x = p.x + ((q.y - p.y) / d) * spread;
        s.y = p.y - ((q.x - p.x) / d) * spread;
        g.globalAlpha = Math.min(1, s.t * 6);
        if (s.t >= 1) {
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * Math.PI * 2;
            const v = (30 + Math.random() * 38) * scale;
            const [cos, sin] = [Math.cos(a), Math.sin(a)];
            born.push({ free: true, t: 0, speed: 0.8, x: p.x + cos * SIZE.r, y: p.y + sin * SIZE.r, vx: cos * v, vy: sin * v, r: s.r * 0.8, color: s.color });
          }
        }
      }
      g.fillStyle = s.color;
      g.beginPath();
      g.arc(s.x, s.y, s.r, 0, 7);
      g.fill();
      return s.t < 1;
    });
    seeds.push(...born);
    frame = wires.size || seeds.length ? requestAnimationFrame(step) : 0;
    if (!frame) g.clearRect(0, 0, canvas.width, canvas.height);
  }

  // --- usage ---

  function aggregate() {
    const { totals } = state;
    const span = card ? 'today' : period;
    if (span === 'all') return { all: totals.all, by_target: totals.by_target };
    const sum = { all: null, by_target: {} };
    const add = (a, b) => {
      const r = a ?? { runs: 0, duration_ms: 0, by_status: {}, tokens: {} };
      for (const k of ['runs', 'duration_ms']) r[k] += b[k];
      for (const [k, v] of Object.entries(b.tokens)) r.tokens[k] = (r.tokens[k] ?? 0) + v;
      for (const [k, v] of Object.entries(b.by_status)) r.by_status[k] = (r.by_status[k] ?? 0) + v;
      return r;
    };
    for (const key of lastDays(span === 'today' ? 1 : 7)) {
      const day = totals.by_day[key];
      if (!day) continue;
      sum.all = add(sum.all, day.all);
      for (const t of AGENTS) if (day.by_target[t]) sum.by_target[t] = add(sum.by_target[t], day.by_target[t]);
    }
    return sum;
  }
  function lastDays(n) {
    return Array.from({ length: n }, (_, i) => {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - (n - 1 - i));
      return dayKey(d);
    });
  }

  function renderUsage() {
    const { all } = aggregate();
    const pairs = all?.runs ? [[T.done, T.of(all.by_status.completed ?? 0, all.runs)], [T.time, time(all.duration_ms / all.runs)], [T.cache, num(all.tokens.cache_read)]] : [];
    $('figures').replaceChildren(...pairs.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
    $('partial').textContent = T.partial;
    $('partial').hidden = !state.totals_partial;

    const days = lastDays(7);
    const value = (key, a) => fresh(state.totals.by_day[key]?.by_target[a]?.tokens);
    const sums = days.map((d) => AGENTS.reduce((s, a) => s + value(d, a), 0));
    const peak = Math.max(...sums, 1);
    const unit = peak >= 1e6 ? 1e6 : peak >= 1e4 ? 1e3 : 1; // one unit for all bars, or the numbers cannot be compared
    $('days-title').textContent = `${T.byDay}, ${T.units[unit]}`;
    $('days').replaceChildren(...days.map((key, i) => {
      const date = new Date(`${key}T12:00`);
      const lines = [date.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }), ...AGENTS.map((a) => `${NAMES[a]}: ${num(value(key, a))}`), `${T.tasks}: ${state.totals.by_day[key]?.all.runs ?? 0}`];
      const bars = el('div', { className: 'bars' }, el('span', {}, sums[i] ? (sums[i] / unit).toLocaleString(locale(), { maximumFractionDigits: unit > 1 && sums[i] < 100 * unit ? 1 : 0 }) : ''), ...AGENTS.filter((a) => value(key, a) > 0).map((a) => {
        const bar = el('i', { color: a });
        bar.style.height = `${(value(key, a) / peak) * 80}px`;
        return bar;
      }));
      const day = el('div', { className: 'day', style: `--i:${i}`, tabIndex: 0, role: 'img', 'aria-label': lines.join(', ') }, bars, String(date.getDate()));
      const show = () => {
        const tip = $('tip');
        const at = day.getBoundingClientRect();
        tip.textContent = lines.join('\n');
        tip.hidden = false;
        tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, at.left + at.width / 2 - tip.offsetWidth / 2))}px`;
        tip.style.top = `${at.top - tip.offsetHeight - 6}px`;
      };
      const hide = () => { $('tip').hidden = true; };
      for (const [name, fn] of [['pointerenter', show], ['focus', show], ['pointerleave', hide], ['blur', hide]]) day.addEventListener(name, fn);
      return day;
    }));
    $('tip').hidden = true;
    $('legend').replaceChildren(...AGENTS.map((a) => el('span', {}, el('i', { className: 'dot', color: a }), NAMES[a])));

    const since = period === 'all' ? '' : lastDays(period === 'today' ? 1 : 7)[0];
    const costly = state.recent.filter((r) => r.tokens && dayKey(new Date(r.finished_at)) >= since).sort((a, b) => fresh(b.tokens) - fresh(a.tokens)).slice(0, 3);
    $('costly').replaceChildren(...(costly.length ? [el('h3', {}, T.costly)] : []), ...costly.map((r) => el('button', { type: 'button', className: 'row', data: { inspect: r.job_id } }, el('span', { className: 'dot', color: r.target }), el('span', { className: 'grow' }, el('b', {}, titleOf(r))), el('span', { className: 'end' }, num(fresh(r.tokens))))));
  }

  // --- tasks ---

  function row(r) {
    const active = ACTIVE.includes(r.status);
    const open = expanded === r.job_id;
    const started = new Date(r.started_at);
    const old = dayKey(started) < lastDays(2)[0];
    const at = old ? started.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : clock(r.started_at);
    const end = active ? el('span', { className: 'end', data: { since: r.started_at } }) : el('span', { className: `end${BAD.includes(r.status) ? ' bad' : ''}` }, r.status === 'completed' ? (r.tokens ? num(fresh(r.tokens)) : '') : T.st[r.status]);
    const line = el(
      'button', { type: 'button', className: `row${active ? ' busy' : ''}`, 'aria-expanded': String(open), data: { id: r.job_id } },
      el('span', { className: 'ava', color: r.target }, glyph(r.target)),
      el('span', { className: 'grow' }, el('b', {}, titleOf(r)), el('small', {}, active ? [doing(r), r.changed_count ? `${T.f.files.toLowerCase()}: ${r.changed_count}` : ''].filter(Boolean).join(', ') : card ? `${at}${AGENTS.includes(r.caller) || r.caller === 'user' ? `, ${asked(r).slice(NAMES[r.target].length + 1)}` : ''}` : `${asked(r)}, ${at}, ${r.project_name}`)),
      card ? null : tag(r), end,
    );
    return open ? [line, answer(r)] : [line];
  }

  /** Reading is the usual case, so only writing is marked. */
  const tag = (r) => (r.mode === 'write' ? el('span', { className: 'tag' }, T.write) : null);

  /** The reason in plain words, then the original message when it says more: what to run, when a limit resets. */
  function explain(r) {
    const plain = T.why[r.error_code];
    return plain && ['timeout', 'lost', 'empty'].includes(r.error_code) ? [plain] : [...new Set([plain ?? r.error, r.error])];
  }

  // --- stopping a task, only in the Mac app: a page alone cannot start programs ---

  function stopButton(r) {
    if (!native || !ACTIVE.includes(r.status)) return null;
    const word = stopping.get(r.job_id) ?? 'stop';
    // The card is narrow: a sign instead of the word.
    const face = !card ? T[word] : { sure: T.sureShort, stopping: '…', stopFailed: '!' }[word] ?? svg('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, svg('rect', { x: 1.5, y: 1.5, width: 9, height: 9, rx: 2 }));
    return el('button', { type: 'button', className: `pill${word === 'stop' ? '' : ' bad'}${card ? ' stop' : ''}`, title: T[word], 'aria-label': T[word], disabled: word === 'stopping', data: { stop: r.job_id } }, face);
  }
  function setStop(id, word, resetAfter) {
    if (word) stopping.set(id, word);
    else stopping.delete(id);
    renderLists();
    if (selected === id) renderInspector();
    if (resetAfter) setTimeout(() => { if (stopping.get(id) === word) setStop(id, null); }, resetAfter);
  }
  /** The first click asks, the second one stops: the work done so far cannot be taken back. */
  function stop(id) {
    if (stopping.get(id) !== 'sure') return setStop(id, 'sure', 4000);
    setStop(id, 'stopping');
    return post({ do: 'stop', id });
  }

  function answer(r) {
    const full = records.get(r.job_id);
    const text = full === undefined ? T.loading : full === null ? T.gone : full.response ?? full.events.findLast((e) => e.kind === 'say')?.summary ?? (full.events.length ? doing(r) : T.noAnswer);
    // The reason of a failure comes first, a half-finished answer must not hide it.
    const parts = full?.error ? [...explain(full).map((line, i) => el('p', { className: i ? 'muted' : 'bad' }, line)), ...(full.response ? [el('p', { className: 'muted' }, `${T.draft}:`), el('p', {}, full.response)] : [])] : [text];
    const copy = full?.response ? el('button', { type: 'button', className: 'pill', data: { copy: r.job_id } }, T.copy) : null;
    return el('div', { className: 'answer' }, el('div', { className: 'text' }, ...parts), undoProblem(r), el('div', { className: 'actions' }, stopButton(r), copy, resumeButton(full), undoButton(r), el('button', { type: 'button', className: 'pill', data: { inspect: r.job_id } }, T.more), ACTIVE.includes(r.status) ? null : el('span', { className: 'muted' }, time(tookMs(r)))));
  }

  /** Redraws only on a real change: otherwise the selection and the scroll position inside an answer are lost. */
  function put(root, key, build) {
    const mark = JSON.stringify([lang, expanded, [...stopping], [...undoing], records.get(expanded)?.updated_at ?? records.has(expanded), key]);
    if (root.dataset.mark === mark) return;
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset : null;
    const scroll = root.querySelector('.answer .text')?.scrollTop ?? 0;
    root.replaceChildren(...build());
    root.dataset.mark = mark;
    const text = root.querySelector('.answer .text');
    if (text) text.scrollTop = scroll;
    if (focused?.id) root.querySelector(`[data-id="${focused.id}"]`)?.focus({ preventScroll: true });
    tick();
  }

  function options(select, first, items) {
    const { value } = select;
    const wanted = JSON.stringify([first, items]);
    if (select.dataset.items === wanted) return;
    select.dataset.items = wanted;
    select.replaceChildren(el('option', { value: '' }, first), ...items.map(([v, label]) => el('option', { value: v }, label)));
    select.value = items.some(([v]) => v === value) ? value : '';
  }

  const essence = (runs) => runs.map((r) => [r.job_id, r.status, r.updated_at]);

  function renderLists() {
    if (!state) return;
    if (card) {
      put($('now'), essence(state.active), () => (state.active.length ? state.active.map((r) => el('div', { className: 'now' }, el('span', { className: 'ava', color: r.target }, glyph(r.target)), el('span', { className: 'grow' }, el('b', {}, NAMES[r.target]), el('span', { className: 'muted' }, asked(r).slice(NAMES[r.target].length)), el('p', {}, titleOf(r)), el('p', { className: 'muted' }, doing(r))), el('span', { className: 'side' }, el('span', { className: 'muted', data: { since: r.started_at } }), tag(r)), stopButton(r))) : [el('p', {}, T.idle)]));
      const shown = state.recent.slice(0, state.active.length > 2 ? 3 : 4);
      $('recent-title').hidden = !shown.length;
      put($('recent'), [essence(shown), lastDays(1)], () => (shown.length ? shown.flatMap(row) : state.active.length ? [] : [el('div', { className: 'empty' }, T.emptyText, el('q', {}, T.emptyQuote))]));
      return;
    }
    const runs = allRuns();
    options($('f-target'), T.anyAgent, AGENTS.map((a) => [a, NAMES[a]]));
    options($('f-status'), T.anyStatus, Object.entries(T.st));
    options($('f-project'), T.anyProject, [...new Set(runs.map((r) => r.project_name))].sort().map((p) => [p, p]));
    $('filters').hidden = !runs.length;
    const [target, status, project] = ['target', 'status', 'project'].map((k) => $(`f-${k}`).value);
    const text = $('f-text').value.trim().toLowerCase();
    const shown = runs.filter((r) => (!target || r.target === target) && (!status || r.status === status) && (!project || r.project_name === project)
      && (!text || `${r.prompt_preview} ${r.project_name} ${r.job_id} ${r.error ?? ''}`.toLowerCase().includes(text)));
    const [yesterday, today] = lastDays(2);
    put($('list'), [essence(shown), today], () => {
      if (!runs.length) return [el('div', { className: 'empty' }, el('b', {}, T.emptyTitle), T.emptyText, el('q', {}, T.emptyQuote))];
      if (!shown.length) return [el('p', { className: 'empty' }, T.none)];
      const groups = [[T.running, []], [T.today, []], [T.yesterday, []], [T.earlier, []]];
      for (const r of shown) {
        const day = dayKey(new Date(r.started_at));
        groups[ACTIVE.includes(r.status) ? 0 : day === today ? 1 : day === yesterday ? 2 : 3][1].push(r);
      }
      return groups.filter(([, list]) => list.length).flatMap(([name, list]) => [el('h3', {}, name), ...list.flatMap(row)]);
    });
  }

  // --- what a task did, in plain words ---

  const phrase = ({ act, on }) => `${T.act[act] ?? T.act.tool}${on ? ` ${on}` : ''}`;
  const doing = (r) => (r.now ? phrase(r.now) : r.last_event ?? T.starting);

  /** Every file of the task with its lines, closed until asked for. */
  function changes(r) {
    if (!r.diff_stat?.length) return [];
    const parts = (r.diff ?? '').split(/^(?=diff --git )/m);
    const files = r.diff_stat.map(({ file, added, removed }, i) => {
      const text = (parts[i] ?? '').split('\n').slice(1).filter((l) => !/^(index |--- |\+\+\+ |new file|deleted file|old mode|new mode)/.test(l));
      return el('details', { className: 'file', data: { file } },
        el('summary', {}, el('span', { className: 'grow' }, file), added === null ? T.binary : el('span', {}, el('ins', {}, `+${added}`), ' ', el('del', {}, `-${removed}`))),
        el('pre', { className: 'raw' }, ...text.map((l) => el('span', { className: l[0] === '+' ? 'plus' : l[0] === '-' ? 'minus' : '' }, `${l}\n`))));
    });
    return [el('h3', {}, T.changes), r.undone_at ? el('p', { className: 'muted' }, T.undone) : null, r.undo?.committed ? el('p', { className: 'muted' }, T.commit) : null, ...files].filter(Boolean);
  }

  const undoing = new Map(); // job id -> 'sure', 'undoing' or { failed: reason }
  function undoButton(r) {
    if (!native || !r.undo || r.undo.committed) return null;
    const kind = r.undone_at ? 'redo' : 'undo';
    const now = undoing.get(r.job_id);
    const word = now === 'undoing' ? T.undoing : now === 'sure' ? T[`${kind}Sure`] : T[kind];
    return el('button', { type: 'button', className: `pill${now === 'sure' ? ' bad' : ''}`, disabled: now === 'undoing', data: { undo: r.job_id, redo: kind === 'redo' ? '1' : '' } }, word);
  }
  function undoProblem(r) {
    const { failed } = undoing.get(r.job_id) ?? {};
    if (failed === undefined) return null;
    const files = /changed after the task: (.*)\.$/s.exec(failed)?.[1];
    return el('div', { className: 'problem' }, files ? T.later(files) : T.undoFailed, files || !failed ? null : el('p', { className: 'muted' }, failed));
  }
  function setUndo(id, value, resetAfter) {
    if (value) undoing.set(id, value);
    else undoing.delete(id);
    renderLists();
    if (selected === id) renderInspector();
    if (resetAfter) setTimeout(() => { if (undoing.get(id) === value) setUndo(id, null); }, resetAfter);
  }
  function undo(id, redo) {
    if (undoing.get(id) !== 'sure') return setUndo(id, 'sure', 4000);
    setUndo(id, 'undoing');
    return post({ do: 'undo', id, redo });
  }

  const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  function resumeCommand(r) {
    if (!r || ACTIVE.includes(r.status) || !RESUME_CLI[r.target] || !/^[\w.:-]+$/.test(r.session_id ?? '')) return null;
    const folder = r.worktree_path ?? r.cwd;
    return folder ? `cd ${shellQuote(folder)} && ${RESUME_CLI[r.target]} ${r.session_id}` : null;
  }
  function resumeButton(r) {
    const cmd = resumeCommand(r);
    return cmd ? el('button', { type: 'button', className: 'pill', title: cmd, data: { resume: r.job_id } }, T.resume) : null;
  }

  /** Resolves to whether the text is in the clipboard. */
  async function copyText(text) {
    if (native) {
      post({ do: 'copy', text });
      return true;
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { // a page opened from disk may not have the clipboard
      const field = el('textarea', { value: text, readOnly: true, style: 'position:fixed;opacity:0' });
      document.body.append(field);
      field.select();
      const done = document.execCommand('copy');
      field.remove();
      return done;
    }
  }

  // --- side panel with everything about one task ---

  function inspect(id) {
    if (card) return post({ do: 'open', id });
    selected = id;
    $('inspector').hidden = false;
    renderInspector();
    $('inspector').scrollTop = 0;
    $('inspector').focus();
    return loadRecord(id);
  }
  function close() {
    const id = selected;
    selected = null;
    $('inspector').hidden = true;
    $('list').querySelector(`[data-id="${id}"]`)?.focus({ preventScroll: true });
  }

  function renderInspector() {
    const root = $('inspector');
    const button = el('button', { type: 'button', className: 'pill', onclick: close }, T.close);
    const r = records.get(selected);
    if (!r) {
      root.replaceChildren(el('header', {}, el('h2', { id: 'i-title' }, r === null ? T.gone : T.loading), button));
      return;
    }
    const wasOpen = root.querySelector('details.record')?.open ?? false;
    const openFiles = new Set([...root.querySelectorAll('.file[open]')].map((n) => n.dataset.file));
    const scroll = root.scrollTop;
    const t = r.tokens;
    const active = ACTIVE.includes(r.status);
    const facts = [
      [T.f.status, el('span', { className: BAD.includes(r.status) ? 'bad' : '' }, T.st[r.status])],
      [T.f.took, active ? el('span', { data: { since: r.started_at } }) : time(tookMs(r))],
      [T.f.project, r.cwd], [T.f.mode, T[r.mode]], [T.f.model, r.actual_model ?? T.notNamed], [T.f.steps, String(r.steps)],
      t ? [T.f.tokens, T.tok({ fresh: num(fresh(t)), input: num(t.input_uncached), written: num(t.cache_write), output: num(t.output), thinking: num(t.thinking), cached: num(t.cache_read) })] : null,
      r.changed_files?.length && !r.diff_stat?.length ? [T.f.files, el('pre', {}, r.changed_files.join('\n'))] : null,
      r.worktree_path ? [T.f.tree, r.worktree_path] : null,
      r.exit_code ? [T.f.exit, String(r.exit_code)] : null,
    ].filter(Boolean);
    const problems = [...(r.error ? [explain(r)] : []), ...(r.warnings ?? []).map((w) => [w])];
    const finder = native ? el('button', { type: 'button', className: 'pill', onclick: () => post({ do: 'reveal', folder: r.worktree_path ?? r.cwd, files: r.changed_files ?? [] }) }, T.finder) : null;
    root.replaceChildren(
      el('header', {}, el('h2', { id: 'i-title' }, `${asked(r)}, ${clock(r.started_at)}`), button),
      ...problems.map(([main, detail]) => el('div', { className: 'problem' }, main, detail ? el('p', { className: 'muted' }, detail) : null)),
      el('dl', {}, ...facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      el('div', { className: 'actions' }, stopButton(r), undoButton(r), resumeButton(r), finder), undoProblem(r) ?? '',
      ...changes(r),
      el('h3', {}, T.prompt), el('pre', {}, r.prompt),
      ...(r.response || active ? [el('h3', {}, r.error && r.response ? T.draft : T.answer), r.response ? el('pre', {}, r.response) : el('p', { className: 'muted' }, T.noAnswer)] : []),
      ...(r.response ? [el('p', {}, el('button', { type: 'button', className: 'pill', style: 'margin-top:10px', data: { copy: r.job_id } }, T.copy))] : []),
      el('h3', {}, T.course), r.events.length ? el('ol', {}, ...r.events.map((e) => el('li', { className: e.kind }, el('time', {}, clock(e.ts, true)), el('span', {}, e.act ? phrase(e) : e.summary, e.act ? el('small', { title: e.summary }, e.summary) : null)))) : el('p', { className: 'muted' }, T.noSteps),
      el('h3', {}, T.raw), el('details', { className: 'record', open: wasOpen }, el('summary', {}, r.job_id), el('pre', { className: 'raw' }, JSON.stringify(r, null, 2))),
    );
    for (const node of root.querySelectorAll('.file')) node.open = openFiles.has(node.dataset.file);
    root.scrollTop = scroll;
    tick();
  }

  // --- settings, only in the Mac app ---

  function renderSettings() {
    $('settings').replaceChildren(
      el('h2', {}, T.settings),
      ...['notch', 'side', 'notify', 'login'].flatMap((key) => [
        el('label', {}, T.set[key], el('input', { type: 'checkbox', role: 'switch', checked: Boolean(settings?.[key]), onchange: (e) => post({ do: 'set', key, value: e.target.checked }) })),
        key === 'notify' && settings?.notify && settings.denied ? el('p', {}, T.denied) : null,
      ]).filter(Boolean),
      el('button', { type: 'button', className: 'main', onclick: () => showSettings(false) }, T.back),
    );
  }
  function showSettings(on) {
    $('settings').hidden = !on;
    for (const id of ['scene', 'card', 'gear']) $(id).hidden = on;
    if (on) renderSettings();
    else if (state) render();
  }

  // --- page ---

  function renderStatic() {
    document.documentElement.lang = lang;
    for (const [id, text] of [['lang', T.other], ['gear', T.settings], ['tasks-title', T.tasks], ['recent-title', T.recent], ['expand', T.expand]]) $(id).textContent = text;
    $('f-text').placeholder = T.search;
    for (const [id, label] of [['f-text', T.search], ['f-target', T.anyAgent], ['f-status', T.anyStatus], ['f-project', T.anyProject], ['period', T.tokens]]) $(id).setAttribute('aria-label', label);
    $('period').replaceChildren(...['today', 'week', 'all'].map((p) => el('button', { type: 'button', 'aria-pressed': String(p === period), onclick: () => { period = p; enter(); renderStatic(); if (state) render(); } }, T[p])));
  }
  function render() {
    layout();
    if (!card) {
      document.querySelector('.usage').hidden = !state.totals.all?.runs; // zeros say nothing, the hint does
      renderUsage();
    }
    renderLists();
    run();
  }

  $('word').append(wordmark());
  $('lang').onclick = () => {
    lang = lang === 'ru' ? 'en' : 'ru';
    T = TEXT[lang];
    stored('lang', lang);
    post({ do: 'set', key: 'lang', value: lang });
    renderStatic();
    if (state) render();
    if (selected) renderInspector();
  };
  $('gear').onclick = () => showSettings(true);
  $('expand').onclick = () => post({ do: 'open' });
  document.addEventListener('click', (e) => {
    const { id, copy, resume, inspect: more, stop: job, undo: edits, redo } = e.target.closest('[data-id], [data-copy], [data-resume], [data-inspect], [data-stop], [data-undo]')?.dataset ?? {};
    if (job) stop(job);
    else if (edits) undo(edits, Boolean(redo));
    else if (more) inspect(more);
    else if (resume) {
      const button = e.target;
      const cmd = resumeCommand(records.get(resume));
      if (cmd) copyText(cmd).then((done) => {
        button.textContent = done ? T.resumeCopied : T.notCopied;
        setTimeout(() => { button.textContent = T.resume; }, 1500);
      });
    } else if (copy) {
      const button = e.target;
      copyText(records.get(copy)?.response ?? '').then((done) => {
        button.textContent = done ? T.copied : T.notCopied;
        setTimeout(() => { button.textContent = T.copy; }, 1500);
      });
    } else if (id) {
      expanded = expanded === id ? null : id;
      renderLists();
      if (expanded) loadRecord(id).then(() => document.querySelector('.answer')?.scrollIntoView({ block: 'nearest' }));
    }
  });
  $('filters').oninput = renderLists;
  $('filters').onsubmit = (e) => e.preventDefault();
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (selected) close();
    else if (card) post({ do: 'close' });
  });
  addEventListener('resize', () => { seeds = []; if (state) layout(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  // The Mac app calls these.
  window.satorBridge = {
    poll,
    inspect,
    undoDone: ({ id, error }) => setUndo(id, error === null ? null : { failed: error }),
    stopFailed: (id) => setStop(id, 'stopFailed', 4000),
    settings(next) {
      settings = next;
      if (next.lang && next.lang !== lang && TEXT[next.lang]) {
        lang = next.lang;
        T = TEXT[lang];
        renderStatic();
        if (state) render();
      }
      if (!$('settings').hidden) renderSettings();
    },
    openSettings: () => showSettings(true),
    reset() {
      expanded = null;
      enter();
      showSettings(false);
      poll();
    },
  };

  if (card) new ResizeObserver(() => post({ do: 'height', value: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body);
  renderStatic();
  layout();
  post({ do: 'ready' });
  poll();
  setInterval(() => { if (!document.hidden) poll(); }, 2000);
  setInterval(() => { if (!document.hidden && state?.active.length) tick(); }, 1000);
})();
