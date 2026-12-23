// Dashboard of sator-bridge. Works from file://: data arrives as script files, there is no server.
'use strict';
(() => {
  const TEXT = {
    en: {
      title: 'Sator Bridge', idle: 'All agents are free', waiting: 'Waiting for data', now: (n) => `${n} ${n === 1 ? 'task is' : 'tasks are'} running`,
      free: 'free', starting: 'starting', you: 'You', partial: 'Totals are incomplete: the history was damaged once.',
      usage: 'Usage', today: 'Today', week: '7 days', all: 'All time', tasks: 'Tasks', runs: 'Tasks', fresh: 'New tokens', cache: 'Read from cache', time: 'Average time', steps: 'Average steps',
      freshNote: (i, o, t) => `in ${i}, out ${o}, of it thinking ${t}`, cacheNote: 'much cheaper than new ones', done: (n) => `${n} completed`,
      byAgent: 'New tokens by agent', byDay: 'New tokens by day, last 14 days', search: 'Search in tasks', anyAgent: 'Any agent', anyStatus: 'Any status', anyMode: 'Reading and writing', anyProject: 'Any project',
      read: 'reads', write: 'writes', cols: ['Time', 'Who asked whom', 'Task', 'Status', 'Time', 'Steps', 'New tokens'],
      st: { queued: 'starting', running: 'running', completed: 'done', failed: 'failed', cancelled: 'cancelled', timed_out: 'timed out', lost: 'lost' },
      none: 'Nothing matches these filters.', emptyTitle: 'No tasks yet', emptyText: 'Open a new chat in Claude Code, Codex or Antigravity and ask it to pass something on. The task shows up here at once.', emptyQuote: 'Ask Codex to check README.md for mistakes',
      close: 'Close', prompt: 'Request', course: 'Steps', answer: 'Answer', raw: 'Full record', noSteps: 'No steps yet.', noAnswer: 'No answer yet.', loading: 'Loading', gone: 'The record of this task was removed: only the newest ones are kept.',
      f: { project: 'Project', model: 'Model', mode: 'Mode', status: 'Status', took: 'Time', tokens: 'Tokens', files: 'Changed files', tree: 'Separate copy', exit: 'Exit code' },
      notNamed: 'not reported by the agent', tok: (a, b, c) => `${a} new, ${b} from cache, ${c} written to cache`, sec: 's', min: 'min', other: 'RU',
    },
    ru: {
      title: 'Мост агентов', idle: 'Все агенты свободны', waiting: 'Жду данные', now: (n) => `В работе: ${n}`,
      free: 'свободен', starting: 'запускается', you: 'Вы', partial: 'Итоги неполные: история однажды была повреждена.',
      usage: 'Расход', today: 'Сегодня', week: '7 дней', all: 'Всё время', tasks: 'Задачи', runs: 'Задач', fresh: 'Новых токенов', cache: 'Прочитано из кэша', time: 'Среднее время', steps: 'Шагов в среднем',
      freshNote: (i, o, t) => `вход ${i}, выход ${o}, из них размышления ${t}`, cacheNote: 'намного дешевле новых', done: (n) => `выполнено ${n}`,
      byAgent: 'Новые токены по агентам', byDay: 'Новые токены по дням, последние 14', search: 'Поиск по задачам', anyAgent: 'Любой агент', anyStatus: 'Любой статус', anyMode: 'Чтение и запись', anyProject: 'Любой проект',
      read: 'чтение', write: 'запись', cols: ['Когда', 'Кто кому', 'Задача', 'Статус', 'Время', 'Шаги', 'Новых токенов'],
      st: { queued: 'запуск', running: 'работает', completed: 'готово', failed: 'ошибка', cancelled: 'отменена', timed_out: 'не успел', lost: 'потеряна' },
      none: 'Под эти фильтры ничего не подходит.', emptyTitle: 'Задач пока нет', emptyText: 'Открой новый чат в Claude Code, Codex или Antigravity и попроси передать что-нибудь другому агенту. Задача сразу появится здесь.', emptyQuote: 'Попроси Codex проверить README.md на ошибки',
      close: 'Закрыть', prompt: 'Запрос', course: 'Ход работы', answer: 'Ответ', raw: 'Полная запись', noSteps: 'Шагов пока нет.', noAnswer: 'Ответа пока нет.', loading: 'Загружаю', gone: 'Запись этой задачи удалена: хранятся только последние.',
      f: { project: 'Проект', model: 'Модель', mode: 'Режим', status: 'Статус', took: 'Время', tokens: 'Токены', files: 'Изменённые файлы', tree: 'Отдельная копия', exit: 'Код выхода' },
      notNamed: 'агент не сообщает', tok: (a, b, c) => `${a} новых, ${b} из кэша, ${c} записано в кэш`, sec: 'с', min: 'мин', other: 'EN',
    },
  };
  const AGENTS = ['claude', 'codex', 'antigravity'];
  const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  const PLACES = { claude: [0.17, 0.5], codex: [0.83, 0.5], antigravity: [0.5, 0.17], other: [0.5, 0.8] };
  const GLYPHS = {
    claude: 'M18 5v26M6.7 11.5l22.6 13M29.3 11.5l-22.6 13', codex: 'M7 9l9 9-9 9M19 28h11', antigravity: 'M18 24V6M10 13l8-8 8 8M7 31h22', other: 'M18 6a6 6 0 1 0 .01 0M6 31c1-8 6-11 12-11s11 3 12 11',
  };
  const ACTIVE = ['queued', 'running'];
  const $ = (id) => document.getElementById(id);
  const stored = (key, value) => {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch { /* storage may be off */ }
    return null;
  };

  let lang = stored('lang') || new URLSearchParams(location.search).get('lang') || navigator.language.slice(0, 2);
  if (!TEXT[lang]) lang = 'en';
  let T = TEXT[lang];
  let state = null;
  let period = 'today';
  let selected = null;
  let details = null;
  let detailsStamp = null;
  let returnFocus = null;

  /** Text always goes in as text, never as HTML: it comes from models. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'color') node.style.setProperty('--c', `var(--${v})`);
      else if (k.includes('-') || k === 'role') node.setAttribute(k, v);
      else node[k] = v;
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }
  function svg(tag, props = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const locale = () => (lang === 'ru' ? 'ru-RU' : 'en-GB');
  const num = (n) => (n < 10000 ? Math.round(n).toLocaleString(locale()) : new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(n));
  const time = (ms) => (ms < 59500 ? `${ms < 9950 ? (ms / 1000).toLocaleString(locale(), { maximumFractionDigits: 1 }) : Math.round(ms / 1000)} ${T.sec}` : `${Math.floor(Math.round(ms / 1000) / 60)} ${T.min} ${Math.round(ms / 1000) % 60} ${T.sec}`);
  const clock = (iso, seconds) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const when = (iso) => (dayKey(new Date(iso)) === dayKey(new Date()) ? clock(iso) : `${new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })} ${clock(iso)}`);
  const place = (name) => (AGENTS.includes(name) ? name : 'other');
  const nameOf = (name) => NAMES[name] ?? (name === 'user' ? T.you : name);
  const fresh = (t) => (t ? t.total - t.cache_read : 0);
  const tookMs = (r) => r.duration_ms ?? Date.now() - Date.parse(r.started_at);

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
      const next = ok ? window.__SATOR_BRIDGE_STATE__ : null;
      if (ok ? next.generated_at !== state?.generated_at : state?.generated_at !== null) {
        const before = state;
        state = next ?? { generated_at: null, active: [], recent: [], totals: { all: null, by_target: {}, by_pair: {}, by_day: {} } };
        if (before) celebrate(before, state);
        render();
      }
      if (selected) await loadDetails();
    } finally {
      loading = false;
    }
  }

  async function loadDetails() {
    const id = selected;
    const summary = [...state.active, ...state.recent].find((r) => r.job_id === id);
    if (details?.job_id === id && detailsStamp === summary?.updated_at) return;
    const ok = await loadScript(`./runs/${id}.js`);
    if (selected !== id) return;
    details = ok ? window.__SATOR_BRIDGE_RUNS__?.[id] : null;
    if (window.__SATOR_BRIDGE_RUNS__) delete window.__SATOR_BRIDGE_RUNS__[id];
    detailsStamp = details?.updated_at ?? null;
    renderInspector(ok ? null : T.gone);
  }

  // --- scene ---

  const wires = new Map(); // "a>b" -> { path, length, from, to }
  const NODE_R = { other: 26 };

  function layout() {
    const box = $('scene').getBoundingClientRect();
    const canvas = $('sparks');
    canvas.width = box.width * devicePixelRatio;
    canvas.height = box.height * devicePixelRatio;
    const at = (n) => [PLACES[n][0] * box.width, PLACES[n][1] * box.height];
    const root = $('wires');
    root.replaceChildren();
    wires.clear();
    const hasOther = [...(state?.active ?? []), ...(state?.recent ?? [])].some((r) => place(r.caller) === 'other');
    const labels = [];
    for (const from of hasOther ? [...AGENTS, 'other'] : AGENTS) {
      for (const to of AGENTS) {
        if (from === to) continue;
        const [x1, y1] = at(from);
        const [x2, y2] = at(to);
        const d = Math.hypot(x2 - x1, y2 - y1);
        const [ux, uy] = [(x2 - x1) / d, (y2 - y1) / d];
        const bend = from === 'other' ? 0 : Math.min(46, d * 0.13);
        const [cx, cy] = [(x1 + x2) / 2 + uy * bend, (y1 + y2) / 2 - ux * bend];
        const [r1, r2] = [NODE_R[from] ?? 46, from === 'other' && to === 'antigravity' ? 92 : 50]; // below its caption
        const path = svg('path', { d: `M${x1 + ux * r1} ${y1 + uy * r1}Q${cx} ${cy} ${x2 - ux * r2} ${y2 - uy * r2}` });
        path.style.setProperty('--from', `var(--${from})`);
        root.append(path);
        wires.set(`${from}>${to}`, { path, length: path.getTotalLength(), from, to });
        const runs = Object.entries(state?.totals.by_pair ?? {}).filter(([k]) => { const [a, b] = k.split('>'); return place(a) === from && b === to; }).reduce((s, [, v]) => s + v.runs, 0);
        if (runs) {
          path.classList.add('used');
          const p = path.getPointAtLength(path.getTotalLength() * 0.4);
          labels.push(svg('text', { x: p.x, y: p.y }, String(runs)));
        }
      }
    }
    root.append(...labels);

    const nodes = $('nodes');
    nodes.replaceChildren();
    for (const name of hasOther ? [...AGENTS, 'other'] : AGENTS) {
      const glyph = svg('svg', { viewBox: '0 0 36 36' });
      glyph.append(svg('path', { d: GLYPHS[name] }));
      const node = el('div', { className: name === 'other' ? 'node small' : 'node', color: name }, el('div', { className: 'disc' }, glyph), el('b', {}, NAMES[name] ?? T.you), el('span', {}));
      node.dataset.name = name;
      [node.style.left, node.style.top] = at(name).map((v) => `${v}px`);
      nodes.append(node);
    }
    updateScene();
  }

  function updateScene() {
    const active = state?.active ?? [];
    for (const [key, w] of wires) w.path.classList.toggle('busy', active.some((r) => `${place(r.caller)}>${r.target}` === key));
    for (const node of $('nodes').children) {
      const mine = active.filter((r) => r.target === node.dataset.name);
      node.classList.toggle('busy', mine.length > 0);
      if (node.dataset.name === 'other') continue;
      const [r] = mine;
      const extra = mine.length > 1 ? ` +${mine.length - 1}` : '';
      node.lastChild.textContent = r ? `${time(Date.now() - Date.parse(r.started_at))}${extra}, ${r.last_event ?? T.starting}` : T.free;
    }
    $('live').textContent = !state ? T.waiting : active.length ? T.now(active.length) : T.idle;
    window.webkit?.messageHandlers?.badge?.postMessage(active.length);
  }

  // Particles run from the caller to the agent at work and spray around it. The loop stops when nothing moves.
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let sparks = [];
  let frame = 0;
  let last = 0;

  const colorOf = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  function emit(w, reverse = false) {
    sparks.push({ w, reverse, t: 0, speed: 0.35 + Math.random() * 0.35, side: (Math.random() - 0.5) * 15, r: 1.4 + Math.random() * 2, color: colorOf(reverse ? w.to : w.from) });
  }
  function celebrate(before, after) {
    if (calm.matches) return;
    for (const r of before.active) {
      if (after.active.some((a) => a.job_id === r.job_id)) continue;
      if (after.recent.find((a) => a.job_id === r.job_id)?.status !== 'completed') continue;
      setTimeout(() => { // the wires may have just been redrawn
        const w = wires.get(`${place(r.caller)}>${r.target}`);
        if (w) for (let i = 0; i < 60; i++) emit(w, true);
        run();
      }, 50);
    }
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
    const busy = [...wires.values()].filter((w) => w.path.classList.contains('busy'));
    for (const w of busy) if (Math.random() < dt * 34) emit(w);
    const canvas = $('sparks');
    const g = canvas.getContext('2d');
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const born = [];
    sparks = sparks.filter((s) => {
      s.t += dt * s.speed;
      if (s.free) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        g.globalAlpha = Math.max(0, 1 - s.t);
      } else {
        const { path, length } = s.w;
        const at = (t) => path.getPointAtLength(length * (s.reverse ? 1 - t : t));
        const p = at(Math.min(1, s.t));
        const q = at(Math.min(1, s.t + 0.01));
        const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const spread = s.side * (0.4 + Math.sin(Math.PI * Math.min(1, s.t)));
        s.x = p.x + ((q.y - p.y) / d) * spread;
        s.y = p.y - ((q.x - p.x) / d) * spread;
        g.globalAlpha = 0.9;
        if (s.t >= 1 && !s.reverse) {
          for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2;
            const v = 25 + Math.random() * 60;
            born.push({ free: true, t: 0, speed: 1.1, x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: s.r * 0.75, color: s.color });
          }
        }
      }
      g.fillStyle = s.color;
      g.beginPath();
      g.arc(s.x, s.y, s.r, 0, 7);
      g.fill();
      return s.t < 1;
    });
    sparks.push(...born);
    frame = busy.length || sparks.length ? requestAnimationFrame(step) : 0;
    if (!frame) g.clearRect(0, 0, canvas.width, canvas.height);
  }

  // --- usage ---

  function aggregate() {
    const { totals } = state;
    if (period === 'all') return { all: totals.all, by_target: totals.by_target };
    const sum = { all: null, by_target: {} };
    const add = (a, b) => {
      if (!b) return a;
      const r = a ?? { runs: 0, duration_ms: 0, steps: 0, by_status: {}, tokens: {} };
      for (const k of ['runs', 'duration_ms', 'steps']) r[k] += b[k];
      for (const [k, v] of Object.entries(b.tokens)) r.tokens[k] = (r.tokens[k] ?? 0) + v;
      for (const [k, v] of Object.entries(b.by_status)) r.by_status[k] = (r.by_status[k] ?? 0) + v;
      return r;
    };
    for (const key of lastDays(period === 'today' ? 1 : 7)) {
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
    const { all, by_target } = aggregate();
    const runs = all?.runs ?? 0;
    const t = all?.tokens ?? {};
    const figure = (name, value, note) => el('div', {}, el('dt', {}, name), el('dd', {}, value, note ? el('small', {}, note) : null));
    $('figures').replaceChildren(
      figure(T.runs, num(runs), runs ? T.done(all.by_status.completed ?? 0) : null),
      figure(T.fresh, num(all ? fresh(t) : 0), runs ? T.freshNote(num(t.input_uncached + t.cache_write), num(t.output), num(t.thinking)) : null),
      figure(T.cache, num(t.cache_read ?? 0), runs ? T.cacheNote : null),
      figure(T.time, runs ? time(all.duration_ms / runs) : '0'),
      figure(T.steps, runs ? (all.steps / runs).toLocaleString(locale(), { maximumFractionDigits: 1 }) : '0'),
    );
    const max = Math.max(1, ...AGENTS.map((a) => fresh(by_target[a]?.tokens)));
    $('agents').replaceChildren(...AGENTS.map((a) => {
      const value = fresh(by_target[a]?.tokens);
      const bar = el('i', { color: a });
      bar.style.width = `${(value / max) * 100}%`;
      return el('div', { className: 'agent' }, el('span', {}, NAMES[a]), el('div', {}, bar), el('span', {}, num(value)));
    }));
    renderDays();
  }

  function renderDays() {
    const days = lastDays(14);
    const value = (key, a) => fresh(state.totals.by_day[key]?.by_target[a]?.tokens);
    const totals = days.map((d) => AGENTS.reduce((s, a) => s + value(d, a), 0));
    const width = Math.max(280, $('days').clientWidth);
    const [height, base, left] = [170, 146, 44];
    const peak = Math.max(...totals, 1);
    const unit = 10 ** Math.floor(Math.log10(peak));
    const top = peak <= 1 ? 1000 : [1, 2, 5, 10].map((m) => m * unit).find((v) => v >= peak);
    const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': T.byDay });
    for (const part of [0, 0.5, 1]) {
      const y = base - part * (base - 10);
      root.append(svg('line', { class: 'grid', x1: left, x2: width, y1: y, y2: y }), svg('text', { x: left - 8, y: y + 4, 'text-anchor': 'end' }, num(top * part)));
    }
    const slot = (width - left) / days.length;
    days.forEach((key, i) => {
      const date = new Date(`${key}T12:00`);
      let y = base;
      const x = left + slot * i + slot * 0.2;
      for (const a of AGENTS) {
        const h = (value(key, a) / top) * (base - 10);
        if (h < 0.5) continue;
        root.append(svg('rect', { x, y: y - h, width: slot * 0.6, height: Math.max(1, h - 2), rx: 2, fill: `var(--${a})` }));
        y -= h;
      }
      if (i % 2 === 1) root.append(svg('text', { x: x + slot * 0.3, y: height - 6, 'text-anchor': 'middle' }, date.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' })));
      const lines = [date.toLocaleDateString(locale(), { day: 'numeric', month: 'long' }), `${T.runs}: ${state.totals.by_day[key]?.all.runs ?? 0}`, ...AGENTS.map((a) => `${NAMES[a]}: ${num(value(key, a))}`)];
      const hit = svg('rect', { class: 'hit', x: left + slot * i, y: 6, width: slot, height: base - 6, tabindex: 0, role: 'img', 'aria-label': lines.join(', ') });
      const show = () => {
        const tip = $('tip');
        const box = hit.getBoundingClientRect();
        tip.textContent = lines.join('\n');
        tip.hidden = false;
        tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, box.left + box.width / 2 + 10)}px`;
        tip.style.top = `${box.top}px`;
      };
      const hide = () => { $('tip').hidden = true; };
      hit.addEventListener('pointerenter', show);
      hit.addEventListener('focus', show);
      hit.addEventListener('pointerleave', hide);
      hit.addEventListener('blur', hide);
      root.append(hit);
    });
    $('tip').hidden = true;
    $('days').replaceChildren(root, el('div', { className: 'legend' }, ...AGENTS.map((a) => el('span', {}, el('span', { className: 'dot', color: a }), NAMES[a]))));
  }

  // --- tasks ---

  function options(select, first, items) {
    const value = select.value;
    const wanted = JSON.stringify([first, items]);
    if (select.dataset.items === wanted) return;
    select.dataset.items = wanted;
    select.replaceChildren(el('option', { value: '' }, first), ...items.map(([v, label]) => el('option', { value: v }, label)));
    select.value = items.some(([v]) => v === value) ? value : '';
  }

  function renderTasks() {
    const runs = [...state.active, ...state.recent];
    options($('f-target'), T.anyAgent, AGENTS.map((a) => [a, NAMES[a]]));
    options($('f-status'), T.anyStatus, Object.entries(T.st));
    options($('f-mode'), T.anyMode, [['read', T.read], ['write', T.write]]);
    options($('f-project'), T.anyProject, [...new Set(runs.map((r) => r.project_name))].sort().map((p) => [p, p]));
    $('filters').hidden = !runs.length;
    const list = $('list');
    if (!runs.length) {
      list.replaceChildren(el('div', { className: 'empty' }, el('h3', {}, T.emptyTitle), el('p', {}, T.emptyText), el('q', {}, T.emptyQuote)));
      return;
    }
    const [text, target, status, mode, project] = ['text', 'target', 'status', 'mode', 'project'].map((k) => $(`f-${k}`).value.trim().toLowerCase());
    const shown = runs.filter((r) => (!target || r.target === target) && (!status || r.status === status) && (!mode || r.mode === mode)
      && (!project || r.project_name.toLowerCase() === project) && (!text || `${r.prompt_preview} ${r.project_name} ${r.job_id} ${r.error ?? ''}`.toLowerCase().includes(text)));
    const focused = document.activeElement?.dataset?.id;
    const head = el('div', { className: 'row head' }, ...T.cols.map((c, i) => el('span', { className: ['when', 'route', '', '', 'n', 'n steps', 'n'][i] }, c)));
    list.replaceChildren(...(shown.length ? [head] : [el('p', { className: 'empty' }, T.none)]), ...shown.map((r) => {
      const row = el(
        'button', { type: 'button', className: 'row', 'aria-current': String(r.job_id === selected) },
        el('span', { className: 'when' }, when(r.started_at)),
        el('span', { className: 'route' }, el('span', { className: 'dot', color: place(r.caller) }), `${nameOf(r.caller)} → `, el('span', { className: 'dot', color: r.target }), NAMES[r.target]),
        el('span', { className: 'what' }, el('b', {}, r.prompt_preview.replace(/\s+/g, ' ')), el('span', {}, `${r.project_name}, ${T[r.mode]}`)),
        el('span', { className: `status ${r.status}` }, T.st[r.status]),
        el('span', { className: 'n took' }, time(tookMs(r))),
        el('span', { className: 'n steps' }, String(r.steps)),
        el('span', { className: 'n' }, r.tokens ? num(fresh(r.tokens)) : ''),
      );
      row.dataset.id = r.job_id;
      return row;
    }));
    if (focused) list.querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
  }

  // --- inspector ---

  function open(id) {
    returnFocus = id;
    selected = id;
    details = null;
    $('inspector').hidden = false;
    renderInspector(T.loading);
    $('inspector').scrollTop = 0;
    $('inspector').focus();
    renderTasks();
    loadDetails();
  }
  function close() {
    selected = null;
    $('inspector').hidden = true;
    renderTasks();
    $('list').querySelector(`[data-id="${returnFocus}"]`)?.focus();
  }

  function renderInspector(message = null) {
    const root = $('inspector');
    const button = el('button', { type: 'button', className: 'close', onclick: close }, T.close);
    const r = details;
    if (!r || message) {
      root.replaceChildren(el('header', {}, el('h2', { id: 'i-title' }, message ?? T.loading), button));
      return;
    }
    const wasOpen = root.querySelector('details')?.open ?? false;
    const scroll = root.scrollTop;
    const t = r.tokens;
    const facts = [
      [T.f.status, el('span', { className: `status ${r.status}` }, T.st[r.status])],
      [T.f.project, r.cwd], [T.f.mode, T[r.mode]], [T.f.model, r.actual_model ?? T.notNamed], [T.f.took, el('span', { className: 'took-now' }, time(tookMs(r)))],
      t ? [T.f.tokens, T.tok(num(fresh(t) - t.cache_write), num(t.cache_read), num(t.cache_write))] : null,
      r.changed_files?.length ? [T.f.files, el('pre', {}, r.changed_files.join('\n'))] : null,
      r.worktree_path ? [T.f.tree, r.worktree_path] : null,
      r.exit_code ? [T.f.exit, String(r.exit_code)] : null,
    ].filter(Boolean);
    root.replaceChildren(
      el('header', {}, el('h2', { id: 'i-title' }, `${nameOf(r.caller)} → ${NAMES[r.target]}, ${when(r.started_at)}`), button),
      ...(r.error ? [el('p', { className: 'problem' }, r.error)] : []),
      ...(r.warnings ?? []).map((w) => el('p', { className: 'problem' }, w)),
      el('dl', {}, ...facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      el('h3', {}, T.prompt), el('pre', {}, r.prompt),
      el('h3', {}, T.course), r.events.length ? el('ol', {}, ...r.events.map((e) => el('li', {}, el('time', {}, clock(e.ts, true)), el('span', {}, e.summary)))) : el('p', { className: 'muted' }, T.noSteps),
      ...(r.response || ACTIVE.includes(r.status) ? [el('h3', {}, T.answer), r.response ? el('pre', {}, r.response) : el('p', { className: 'muted' }, T.noAnswer)] : []),
      el('h3', {}, T.raw), el('details', { open: wasOpen }, el('summary', {}, r.job_id), el('pre', { className: 'raw' }, JSON.stringify(r, null, 2))),
    );
    root.scrollTop = scroll;
  }

  // --- page ---

  function renderStatic() {
    document.documentElement.lang = lang;
    document.title = T.title;
    for (const [id, text] of [['title', T.title], ['lang', T.other], ['usage-title', T.usage], ['tasks-title', T.tasks], ['agents-title', T.byAgent], ['days-title', T.byDay]]) $(id).textContent = text;
    $('f-text').placeholder = T.search;
    for (const [id, label] of [['f-text', T.search], ['f-target', T.anyAgent], ['f-status', T.anyStatus], ['f-mode', T.anyMode], ['f-project', T.anyProject], ['period', T.usage]]) $(id).setAttribute('aria-label', label);
    $('period').replaceChildren(...['today', 'week', 'all'].map((p) => el('button', { type: 'button', 'aria-pressed': String(p === period), onclick: () => { period = p; renderStatic(); renderUsage(); } }, T[p])));
  }
  function render() {
    layout();
    document.querySelector('.usage').hidden = !state.totals.all?.runs; // zeros say nothing, the hint below does
    renderUsage();
    renderTasks();
    if (state.totals_partial) $('figures').append(el('p', { className: 'muted' }, T.partial));
    run();
  }

  $('lang').onclick = () => {
    lang = lang === 'ru' ? 'en' : 'ru';
    T = TEXT[lang];
    stored('lang', lang);
    renderStatic();
    if (state) render();
    if (selected) renderInspector();
  };
  $('list').onclick = (e) => {
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (id) open(id);
  };
  $('filters').oninput = renderTasks;
  $('filters').onsubmit = (e) => e.preventDefault();
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && selected) close(); });
  addEventListener('resize', () => { sparks = []; if (state) { layout(); renderDays(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  renderStatic();
  poll();
  let ticks = 0;
  // A covered window still feeds the number on the Dock icon, only less often.
  setInterval(() => { if (!document.hidden || ticks++ % 5 === 0) poll(); }, 2000);
  setInterval(() => {
    if (document.hidden || !state?.active.length) return;
    updateScene();
    for (const r of state.active) {
      const cell = $('list').querySelector(`[data-id="${r.job_id}"] .took`);
      if (cell) cell.textContent = time(tookMs(r));
    }
    if (details && ACTIVE.includes(details.status)) {
      const cell = $('inspector').querySelector('.took-now');
      if (cell) cell.textContent = time(tookMs(details));
    }
  }, 1000);
})();
