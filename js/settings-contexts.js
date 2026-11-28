/*
 * Impostazioni › Previsione › Contesti (dietro la protezione delle impostazioni e, se scelto, il PIN privacy).
 * Elenco dei contesti (Scuola, Logopedia, Mare…) e scheda di modifica:
 *   quando vale (giorni della settimana e fasce di un'ora, oppure un periodo dell'anno),
 *   accensione (automatica, sempre accesa, spenta), da quali dati (come la regola o un periodo preciso
 *   dello storico), prevalenza (poca, media, molta) e combinazioni del contesto, modificabili.
 * Nella barra della modalità adulto un pulsante mostra il contesto attivo e apre questa pagina.
 * Nella schermata del bambino non c'è nulla dei contesti.
 * Tutto il testo entra nel DOM con textContent/createElement (mai innerHTML con dati).
 */
(function () {
  'use strict';

  const { i18n, predict, settingsUi: ui } = window.PicSpeak;
  const t = i18n.t;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Una sola sostituzione con una funzione: un nome scritto dall'adulto resta testo semplice
  function format(key, values) {
    return t(key).replace(/\{(\w+)\}/g, (match, k) => (Object.prototype.hasOwnProperty.call(values, k) ? String(values[k]) : match));
  }

  const SHOWN_PAIRS = 30;
  let draft = null; // contesto in modifica (null = si vede l'elenco)
  let notice = null;

  // ---------- Testi delle regole ----------

  function dayNames() {
    return t('ctxDayShort'); // elenco lun…dom
  }

  function monthName(m) {
    return new Date(Date.UTC(2024, m - 1, 1)).toLocaleDateString(i18n.language, { month: 'short', timeZone: 'UTC' });
  }

  function mdText(md) {
    return `${Number(md.slice(3))} ${monthName(Number(md.slice(0, 2)))}`;
  }

  function isoText(iso) {
    const d = new Date(`${iso}T00:00:00Z`);
    return d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  // «lun–ven» per giorni consecutivi, altrimenti «lun, mer, ven»
  function daysText(days) {
    const names = dayNames();
    const runs = [];
    days.forEach((d) => {
      const last = runs[runs.length - 1];
      if (last && d === last[1] + 1) last[1] = d; else runs.push([d, d]);
    });
    return runs.map(([a, b]) => (a === b ? names[a - 1] : `${names[a - 1]}${b - a === 1 ? ', ' : '–'}${names[b - 1]}`)).join(', ');
  }

  function ruleText(rule) {
    if (!rule) return '';
    if (rule.type === 'weekly') {
      // Una riga per fascia, unite da «;» (es. «lun–ven, dalle 16 alle 19; sab, dom, dalle 9 alle 12»)
      return rule.slots.map((slot) => (slot.days.length === 7 && slot.from === 0 && slot.to === 24
        ? t('ctxAlways') : format(slot.to < slot.from ? 'ctxWeeklyNightText' : 'ctxWeeklyText', { days: daysText(slot.days), from: slot.from, to: slot.to })))
        .join('; ');
    }
    return format('ctxDatesText', { from: mdText(rule.from), to: mdText(rule.to) });
  }

  function stateText(ctx) {
    if (ctx.mode === 'on') return t('ctxStateOn');
    if (ctx.mode === 'off') return t('ctxStateOff');
    return ctx.activeNow ? t('ctxStateAutoActive') : t('ctxStateAuto');
  }

  // ---------- Bozza del contesto in modifica ----------

  function isoOf(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function newDraft() {
    const now = new Date();
    const lastYear = now.getFullYear() - 1;
    return {
      id: null,
      name: '',
      type: 'weekly',
      weekly: [{ days: [1, 2, 3, 4, 5], from: 8, to: 12 }], // una o più fasce
      dates: { from: '06-01', to: '06-15' },
      mode: 'auto',
      boost: 4,
      sourceMode: 'rule',
      source: { from: `${lastYear}-06-01`, to: `${lastYear}-06-15` },
      edits: [],
      shown: SHOWN_PAIRS, // combinazioni visibili: si allunga di 30 alla volta
      error: null,
    };
  }

  function draftFrom(ctx) {
    const d = newDraft();
    d.id = ctx.id;
    d.name = ctx.name;
    d.type = ctx.rule.type;
    if (ctx.rule.type === 'weekly') d.weekly = ctx.rule.slots.map((slot) => ({ days: [...slot.days], from: slot.from, to: slot.to }));
    else d.dates = { from: ctx.rule.from, to: ctx.rule.to };
    d.mode = ctx.mode;
    d.boost = ctx.boost;
    if (ctx.source) { d.sourceMode = 'range'; d.source = { ...ctx.source }; }
    d.edits = ctx.edits.map((e) => ({ ...e }));
    d.builtin = ctx.builtin || null;
    return d;
  }

  function draftContext() {
    return {
      id: draft.id || undefined,
      name: draft.name,
      rule: draft.type === 'weekly' ? { type: 'weekly', slots: draft.weekly.map((slot) => ({ ...slot })) } : { type: 'dates', ...draft.dates },
      mode: draft.mode,
      boost: draft.boost,
      source: draft.sourceMode === 'range' ? { ...draft.source } : null,
      edits: draft.edits,
    };
  }

  function refresh() {
    ui.render();
  }

  // ---------- Pulsante del contesto nella barra della modalità adulto ----------

  const bar = document.getElementById('adult-bar');
  const settingsBtn = document.getElementById('btn-open-settings');
  let chip = null;

  function updateChip() {
    if (!bar || !settingsBtn) return;
    const list = predict.listContexts();
    if (!list.length) {
      if (chip) chip.hidden = true;
      return;
    }
    if (!chip) {
      chip = el('button', 'adult-btn ctx-chip');
      chip.type = 'button';
      chip.addEventListener('click', async () => {
        draft = null;
        // La previsione può chiedere il suo PIN: si scorre ai contesti solo se si è entrati
        if ((await ui.openSettings('prediction')) === false) return;
        setTimeout(() => {
          const target = document.getElementById('ctx-section');
          if (!target) return;
          // Dal pulsante del contesto si arriva all'elenco dei contesti già aperto
          if (target.classList.contains('is-collapsed')) target.querySelector(':scope > h3 > .section-toggle').click();
          target.scrollIntoView({ block: 'start' });
        }, 0);
      });
      bar.insertBefore(chip, settingsBtn);
    }
    chip.hidden = false;
    // Con il PIN privacy non ancora inserito il nome del contesto attivo (dato privato) non si mostra
    if (ui.privateHidden && ui.privateHidden()) {
      chip.replaceChildren(el('span', 'ctx-chip-label', t('ctxChip')));
      chip.setAttribute('aria-label', t('ctxChip'));
      return;
    }
    const active = predict.activeContexts();
    const name = el('span', 'ctx-chip-name');
    if (active.length) name.append(...predict.contextNameNodes(active)); else name.textContent = t('ctxChipNone');
    chip.replaceChildren(el('span', 'ctx-chip-label', t('ctxChip')), name);
    chip.setAttribute('aria-label', `${t('ctxChip')} ${active.length ? active.join(', ') : t('ctxChipNone')}`);
  }

  if (bar) {
    // Si aggiorna ogni volta che la barra compare (ingresso in modalità adulto) e allo scoccare dei minuti
    new MutationObserver(() => { if (bar.hidden) draft = null; else updateChip(); }).observe(bar, { attributes: true, attributeFilter: ['hidden'] });
    setInterval(() => { if (!bar.hidden) updateChip(); }, 60000);
    document.addEventListener('picspeak:private-change', () => { if (!bar.hidden) updateChip(); });
  }

  // ---------- File ----------

  function download(text, name, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const link = el('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function safeName(name) {
    return String(name).normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'contesto';
  }

  const stamp = () => new Date().toISOString().slice(0, 10);

  function exportOne(id, name) {
    const text = predict.exportContextJson(id);
    if (text) download(text, `PicSpeak-${i18n.language === 'it' ? 'contesto' : 'context'}-${safeName(name)}-${stamp()}.json`, 'application/json');
  }

  function choose(title, help, options) {
    return ui.runPanelDialog({
      title,
      help,
      className: 'choice-dialog',
      build(close) {
        const box = el('div', 'choice-options');
        options.forEach((opt) => {
          const btn = el('button', `choice-option${opt.primary ? ' is-primary' : ''}${opt.danger ? ' is-danger' : ''}`);
          btn.type = 'button';
          btn.append(el('strong', null, opt.label));
          if (opt.help) btn.append(el('small', null, opt.help));
          btn.addEventListener('click', () => close(opt.value));
          box.append(btn);
        });
        return box;
      },
    });
  }

  function historyError(error) {
    const key = error instanceof predict.HistoryError ? `historyError_${error.message}` : 'historyError_format';
    return t(key) === key ? t('historyError_format') : t(key);
  }

  // Combinazioni preparate in un contesto del file (modifiche dell'adulto e pesi di partenza), le più forti prima
  function filePairs(ctx, parsed) {
    const map = new Map();
    parsed.base.filter((b) => b.ctxName && b.ctxName.toLowerCase() === ctx.name.toLowerCase())
      .forEach((b) => map.set(`${b.prev}|${b.word}`, { prev: b.prev, word: b.word, weight: b.weight }));
    ctx.edits.forEach((e) => map.set(`${e.prev}|${e.word}`, { prev: e.prev, word: e.word, weight: e.weight }));
    return [...map.values()].filter((p) => p.weight > 0).sort((x, y) => y.weight - x.weight);
  }

  // Nome libero per «Tieni entrambi»: SCUOLA → SCUOLA 2, SCUOLA 3…
  function freeContextName(name, taken) {
    for (let n = 2; ; n += 1) {
      const suffix = ` ${n}`;
      const candidate = `${name.slice(0, predict.NAME_MAX - suffix.length)}${suffix}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  /*
   * Anteprima di un file con uno o più contesti: nome, quando vale, prevalenza, combinazioni preparate con qualche
   * esempio. Se c'è già un contesto con lo stesso nome si sceglie se sostituirlo o tenerli entrambi.
   * Risolve 'add', 'replace', 'both' oppure null.
   */
  function previewContexts(parsed) {
    const existing = new Set(predict.listContexts().filter((c) => !c.builtin).map((c) => c.name.toLowerCase()));
    const clash = parsed.contexts.some((c) => existing.has(c.name.toLowerCase()));
    return ui.runPanelDialog({
      title: t('ctxPreviewTitle'),
      help: t('ctxPreviewHelp'),
      className: 'choice-dialog',
      build(close) {
        const box = el('div', 'backup-summary');
        parsed.contexts.forEach((ctx) => {
          const card = el('div', 'ctx-preview');
          card.append(el('strong', 'ctx-name', ctx.name), el('small', null, ruleText(ctx.rule)));
          const boostKey = { 2: 'ctxBoostLow', 4: 'ctxBoostMedium', 8: 'ctxBoostHigh' }[ctx.boost];
          if (boostKey) card.append(el('small', null, `${t('ctxBoost')}: ${t(boostKey)}`));
          const pairs = filePairs(ctx, parsed);
          if (pairs.length) {
            card.append(el('small', null, format('ctxPreviewPairs', { n: pairs.length })));
            const list = el('ul', 'settings-list');
            pairs.slice(0, 6).forEach((p) => list.append(el('li', null, pairLabel(p))));
            card.append(list);
          } else {
            card.append(el('small', null, t('ctxPreviewNoPairs')));
          }
          if (existing.has(ctx.name.toLowerCase())) card.append(el('p', 'tpl-status', format('ctxPreviewClash', { name: ctx.name })));
          box.append(card);
        });
        const options = el('div', 'choice-options');
        const choices = clash
          ? [{ value: 'replace', label: t('ctxImportReplace'), help: t('ctxImportReplaceHelp') },
            { value: 'both', label: t('ctxImportBoth'), help: t('ctxImportBothHelp'), primary: true }]
          : [{ value: 'add', label: t('ctxImportBtn'), help: t('ctxImportAddHelp'), primary: true }];
        choices.forEach((opt) => {
          const btn = el('button', `choice-option${opt.primary ? ' is-primary' : ''}`);
          btn.type = 'button';
          btn.append(el('strong', null, opt.label), el('small', null, opt.help));
          btn.addEventListener('click', () => close(opt.value));
          options.append(btn);
        });
        box.append(options);
        return box;
      },
    });
  }

  // Importa un file con uno o più contesti (preparati da un'altra famiglia, dalla scuola, dal terapista).
  // Lo storico completo del bambino invece viaggia con il backup. Il risultato appare come avviso nella sezione
  function importFile(onDone) {
    const input = el('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      let message;
      try {
        const { parsed } = await predict.readHistoryFile(file);
        if (parsed.kind !== 'contexts') {
          message = { text: t('ctxImportIsHistory'), error: true };
        } else {
          // Due contesti con lo stesso nome nello stesso file: si tiene il primo (le combinazioni sono legate al nome)
          const seen = new Set();
          parsed.contexts = parsed.contexts.filter((c) => !seen.has(c.name.toLowerCase()) && seen.add(c.name.toLowerCase()));
          const choice = await previewContexts(parsed);
          if (!choice) return;
          if (choice === 'both') {
            const taken = new Set(predict.listContexts().map((c) => c.name.toLowerCase()));
            parsed.contexts.forEach((ctx) => {
              if (!taken.has(ctx.name.toLowerCase())) { taken.add(ctx.name.toLowerCase()); return; }
              const oldName = ctx.name.toLowerCase();
              ctx.name = freeContextName(ctx.name, taken);
              taken.add(ctx.name.toLowerCase());
              parsed.base.forEach((b) => { if (b.ctxName && b.ctxName.toLowerCase() === oldName) b.ctxName = ctx.name; });
            });
          }
          await predict.importData(parsed, 'merge');
          message = { text: format('ctxImported', { names: parsed.contexts.map((c) => c.name).join(', ') }) };
        }
      } catch (error) {
        message = { text: historyError(error), error: true };
      }
      if (window.PicSpeak.app) window.PicSpeak.app.applySuggestions();
      updateChip();
      onDone(message);
    });
    input.click();
  }

  // ---------- Elenco dei contesti ----------

  function statusBox(wrap) {
    if (!notice) return;
    const box = el('p', `tpl-status${notice.error ? ' is-error' : ''}`, notice.text);
    box.setAttribute('role', 'status');
    wrap.append(box);
    notice = null;
  }

  function renderList(wrap) {
    statusBox(wrap);
    // Nome del contesto acceso anche nella schermata del bambino (solo da leggere)
    wrap.append(ui.settingRow('ctxShowTag', 'ctxShowTagHelp', ui.segmented(
      [['off', 'valNo'], ['on', 'valYes']], predict.settings.showContext ? 'on' : 'off',
      async (value) => { await predict.setSettings({ showContext: value === 'on' }); refresh(); },
    )));
    const list = predict.listContexts();
    // Molti contesti accesi insieme: nessun divieto, ma un avviso (le spinte si sommano e si diluiscono)
    const activeCount = list.filter((c) => c.activeNow).length;
    if (activeCount > 3) {
      const warn = el('p', 'tpl-status', format('ctxManyActive', { n: activeCount }));
      warn.setAttribute('role', 'status');
      wrap.append(warn);
    }
    if (!list.length) wrap.append(el('p', 'settings-help', t('ctxNone')));
    else {
      const ul = el('ul', 'ctx-list');
      list.forEach((ctx) => {
        const li = el('li', `ctx-item${ctx.activeNow ? ' is-active' : ''}`);
        const text = el('div', 'ctx-text');
        text.append(el('strong', 'ctx-name', ctx.name), el('small', null, ruleText(ctx.rule)));
        if (ctx.builtin) text.append(el('small', 'ctx-builtin-tag', t('ctxBuiltinTag')));
        if (ctx.source) text.append(el('small', null, format('ctxSourceText', { from: isoText(ctx.source.from), to: isoText(ctx.source.to) })));
        const state = el('span', `ctx-state${ctx.activeNow ? ' is-active' : ''}`, stateText(ctx));
        const edit = ui.button(t('ctxEdit'), () => { draft = draftFrom(ctx); refresh(); });
        li.append(text, state, edit);
        ul.append(li);
      });
      wrap.append(ul);
    }
    const tools = el('div', 'tpl-tools');
    tools.append(
      ui.button(t('ctxNew'), () => { draft = newDraft(); refresh(); }, true),
      ui.button(t('ctxImportFile'), () => importFile((m) => { notice = m; refresh(); })),
    );
    wrap.append(tools);
    renderBuiltins();
  }

  // Contesti pronti di PicSpeak: si aggiungono uno per uno, poi si modificano come gli altri
  function renderBuiltins() {
    const wrap = ui.section('ctxBuiltinTitle', 'ctxBuiltinHelp');
    const ul = el('ul', 'ctx-list');
    predict.builtinContexts(i18n.language).forEach((item) => {
      const li = el('li', 'ctx-item');
      const text = el('div', 'ctx-text');
      text.append(el('strong', 'ctx-name', item.name), el('small', null, ruleText(item.rule)),
        el('small', null, format('ctxBuiltinCount', { n: item.count })));
      if (item.clash) text.append(el('small', null, t('ctxBuiltinClash')));
      li.append(text);
      if (item.contextId) li.append(el('span', 'ctx-state is-active', t('ctxBuiltinAdded')));
      else {
        const add = ui.button(t('ctxBuiltinAdd'), async () => {
          try {
            const ctx = await predict.addBuiltin(item.id, i18n.language);
            notice = { text: format('ctxBuiltinAddedNotice', { name: ctx.name }) };
          } catch (error) {
            const key = error instanceof predict.ContextError ? `ctxError_${error.message}` : 'ctxError_rule';
            notice = { text: t(key) === key ? t('ctxError_rule') : t(key), error: true };
          }
          if (window.PicSpeak.app) window.PicSpeak.app.applySuggestions();
          updateChip();
          refresh();
        });
        add.disabled = item.clash;
        li.append(add);
      }
      ul.append(li);
    });
    wrap.append(ul);
  }

  // ---------- Scheda di modifica ----------

  function field(labelKey, control) {
    const label = el('label', 'settings-field ctx-field');
    label.append(el('span', null, t(labelKey)), control);
    return label;
  }

  function select(values, current, onChange) {
    const node = el('select');
    values.forEach(([value, text]) => {
      const opt = el('option', null, text);
      opt.value = String(value);
      if (String(value) === String(current)) opt.selected = true;
      node.append(opt);
    });
    node.addEventListener('change', () => onChange(node.value));
    return node;
  }

  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  function renderWhen(wrap) {
    wrap.append(ui.settingRow('ctxType', 'ctxTypeHelp', ui.segmented(
      [['weekly', 'ctxTypeWeekly'], ['dates', 'ctxTypeDates']], draft.type,
      (value) => { draft.type = value; refresh(); },
    )));
    if (draft.type === 'weekly') {
      // Una o più fasce: ognuna con i suoi giorni e i suoi orari (es. pranzo e cena, feriali e fine settimana)
      const many = draft.weekly.length > 1;
      draft.weekly.forEach((slot, index) => {
        const box = el('div', many ? 'ctx-slot' : 'ctx-slot is-single');
        if (many) box.append(el('p', 'ctx-slot-title', format('ctxSlot', { n: index + 1 })));
        const daysBox = el('div', 'choice-group ctx-days');
        daysBox.setAttribute('role', 'group');
        daysBox.setAttribute('aria-label', many ? `${t('ctxDays')} · ${format('ctxSlot', { n: index + 1 })}` : t('ctxDays'));
        dayNames().forEach((name, i) => {
          const day = i + 1;
          const btn = el('button', 'dlg-btn ctx-day', name);
          btn.type = 'button';
          btn.setAttribute('aria-pressed', String(slot.days.includes(day)));
          btn.addEventListener('click', () => {
            const set = new Set(slot.days);
            if (set.has(day)) set.delete(day); else set.add(day);
            slot.days = [...set].sort((a, b) => a - b);
            refresh();
          });
          daysBox.append(btn);
        });
        box.append(field('ctxDays', daysBox));
        const hours = el('div', 'ctx-pair-fields');
        hours.append(
          field('ctxFrom', select(range(0, 23).map((h) => [h, `${h}:00`]), slot.from, (v) => { slot.from = Number(v); refresh(); })),
          field('ctxTo', select(range(1, 24).map((h) => [h, `${h}:00`]), slot.to, (v) => { slot.to = Number(v); refresh(); })),
        );
        box.append(hours);
        if (slot.to < slot.from) box.append(el('p', 'settings-help', format('ctxNightHelp', { to: slot.to })));
        if (many) {
          const del = ui.button(t('ctxSlotRemove'), () => { draft.weekly.splice(index, 1); refresh(); });
          box.append(del);
        }
        wrap.append(box);
      });
      if (draft.weekly.length < predict.MAX_SLOTS) {
        const tools = el('div', 'tpl-tools');
        tools.append(ui.button(t('ctxSlotAdd'), () => {
          const last = draft.weekly[draft.weekly.length - 1];
          draft.weekly.push({ days: [...last.days], from: last.to % 24 === 0 ? 8 : last.to, to: last.to % 24 === 0 ? 9 : Math.min(24, last.to + 1) });
          refresh();
        }));
        wrap.append(tools);
      }
      wrap.append(el('p', 'settings-help', t('ctxSlotsHelp')));
    } else {
      const months = range(1, 12).map((m) => [m, monthName(m)]);
      const part = (key) => {
        const md = draft.dates[key];
        const box = el('div', 'ctx-date');
        const set = (day, month) => {
          const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
          draft.dates[key] = `${String(month).padStart(2, '0')}-${String(Math.min(day, max)).padStart(2, '0')}`;
          refresh();
        };
        const daySel = select(range(1, 31).map((d) => [d, String(d)]), Number(md.slice(3)), (v) => set(Number(v), Number(md.slice(0, 2))));
        daySel.setAttribute('aria-label', t('ctxDay'));
        const monthSel = select(months, Number(md.slice(0, 2)), (v) => set(Number(md.slice(3)), Number(v)));
        monthSel.setAttribute('aria-label', t('ctxMonth'));
        box.append(daySel, monthSel);
        return box;
      };
      const dates = el('div', 'ctx-pair-fields');
      dates.append(field('ctxDateFrom', part('from')), field('ctxDateTo', part('to')));
      wrap.append(dates, el('p', 'settings-help', t('ctxDatesHelp')));
    }
  }

  function renderSource(wrap) {
    wrap.append(ui.settingRow('ctxSource', `ctxSourceHelp_${draft.sourceMode}`, ui.segmented(
      [['rule', 'ctxSourceRule'], ['range', 'ctxSourceRange']], draft.sourceMode,
      (value) => { draft.sourceMode = value; refresh(); },
    )));
    if (draft.sourceMode === 'range') {
      const box = el('div', 'ctx-pair-fields');
      const dateInput = (key) => {
        const input = el('input', 'name-input');
        input.type = 'date';
        input.value = draft.source[key];
        input.max = isoOf(new Date());
        input.addEventListener('change', () => { if (input.value) { draft.source[key] = input.value; refresh(); } });
        return input;
      };
      box.append(field('ctxSourceFrom', dateInput('from')), field('ctxSourceTo', dateInput('to')));
      wrap.append(box);
    }
  }

  async function askWeight(title, current) {
    return ui.runDialog({
      title,
      help: t('ctxWeightHelp'),
      fields: [{ id: 'weight', label: t('ctxWeight'), text: true }],
      primary: t('ctxWeightSave'),
      secondary: t('cancel'),
      onSubmit(values) {
        const value = Number(String(values.weight || current).replace(',', '.'));
        if (!Number.isFinite(value) || value < 0 || value > 1000) return t('ctxWeightError');
        return { weight: Math.round(value * 10) / 10 };
      },
    });
  }

  function setEdit(prev, word, weight) {
    draft.edits = draft.edits.filter((e) => !(e.prev === prev && e.word === word));
    if (weight !== null) draft.edits.push({ prev, word, weight });
  }

  function pairLabel(item) {
    return `${item.prev === predict.START ? t('ctxStartWord') : item.prev} → ${item.word}`;
  }

  function renderPairs(wrap) {
    const pairs = predict.contextPairs(draftContext());
    const visible = pairs.filter((p) => !p.removed);
    if (!pairs.length) wrap.append(el('p', 'settings-help', t('ctxPairsNone')));
    const shown = pairs.slice(0, draft.shown);
    if (shown.length) {
      const ol = el('ol', 'ctx-pairs');
      shown.forEach((item) => {
        const li = el('li', `ctx-pair${item.removed ? ' is-removed' : ''}${item.edited ? ' is-edited' : ''}`);
        const text = el('div', 'ctx-pair-text');
        text.append(el('strong', 'ctx-pair-words', pairLabel(item)));
        let detail = item.removed ? t('ctxPairRemoved') : format('ctxPairWeight', { weight: (Math.round(item.weight * 10) / 10).toLocaleString(i18n.language) });
        if (item.uses) detail += ` · ${format('ctxPairUses', { n: Math.round(item.uses) })}`;
        if (item.edited && !item.removed) detail += ` · ${t('ctxPairEdited')}`;
        text.append(el('small', null, detail));
        const actions = el('div', 'ctx-pair-actions');
        if (item.removed) {
          actions.append(ui.button(t('ctxPairRestore'), () => { setEdit(item.prev, item.word, null); refresh(); }));
        } else {
          actions.append(
            ui.button(t('ctxPairChange'), async () => {
              const res = await askWeight(pairLabel(item), item.weight);
              if (res && res.weight !== undefined) { setEdit(item.prev, item.word, res.weight); refresh(); }
            }),
            ui.button(t('ctxPairRemove'), () => { setEdit(item.prev, item.word, 0); refresh(); }),
          );
        }
        li.append(text, actions);
        ol.append(li);
      });
      wrap.append(ol);
    }
    // Combinazioni in comune con altri contesti accesi negli stessi orari: la spinta non si somma, vale la più forte
    const shared = predict.sharedPairs(draftContext(), pairs);
    if (shared.length === 1) {
      wrap.append(el('p', 'settings-help', format(shared[0].count === 1 ? 'ctxSharedOne' : 'ctxShared', { n: shared[0].count, name: shared[0].name })));
    } else if (shared.length > 1) {
      const names = shared.map((x) => `${x.name} (${x.count})`).join(', ');
      wrap.append(el('p', 'settings-help', format('ctxSharedMany', { names })));
    }
    const tools = el('div', 'tpl-tools');
    // Elenchi lunghi: 30 alla volta, dalla combinazione più pesante (la pagina non diventa infinita in un colpo)
    if (pairs.length > draft.shown) {
      const more = Math.min(SHOWN_PAIRS, pairs.length - draft.shown);
      tools.append(ui.button(`${format('ctxPairsMore', { n: more })} (${draft.shown}/${pairs.length})`, () => { draft.shown += SHOWN_PAIRS; refresh(); }));
    }
    if (draft.shown > SHOWN_PAIRS) {
      tools.append(ui.button(t('ctxPairsFewer'), () => { draft.shown = SHOWN_PAIRS; refresh(); }));
    }
    tools.append(ui.button(t('ctxPairAdd'), async () => {
      const res = await ui.runDialog({
        title: t('ctxPairAddTitle'),
        help: t('ctxPairAddHelp'),
        fields: [
          { id: 'prev', label: t('ctxPairPrev'), text: true },
          { id: 'word', label: t('ctxPairWord'), text: true },
          { id: 'weight', label: t('ctxWeight'), text: true },
        ],
        primary: t('ctxPairAddBtn'),
        secondary: t('cancel'),
        onSubmit(values) {
          const word = predict.wordKey(values.word);
          const prevRaw = predict.wordKey(values.prev);
          const prev = !prevRaw || prevRaw === '(inizio)' || prevRaw === '(start)' ? predict.START : prevRaw;
          const weight = Number(String(values.weight || '5').replace(',', '.'));
          if (!word) return t('ctxPairWordError');
          if (!Number.isFinite(weight) || weight <= 0 || weight > 1000) return t('ctxWeightError');
          return { prev, word, weight: Math.round(weight * 10) / 10 };
        },
      });
      if (res && res.word) { setEdit(res.prev, res.word, res.weight); refresh(); }
    }));
    if (draft.edits.length) {
      tools.append(ui.button(format('ctxEditsReset', { n: draft.edits.length }), () => { draft.edits = []; refresh(); }));
    }
    wrap.append(tools);
    if (pairs.length && !visible.length) wrap.append(el('p', 'settings-help', t('ctxPairsAllRemoved')));
  }

  async function save() {
    try {
      await predict.saveContext(draftContext());
      notice = { text: format('ctxSaved', { name: draft.name.trim() }) };
      draft = null;
      if (window.PicSpeak.app) window.PicSpeak.app.applySuggestions();
      updateChip();
    } catch (error) {
      const key = error instanceof predict.ContextError ? `ctxError_${error.message}` : 'ctxError_rule';
      draft.error = t(key) === key ? t('ctxError_rule') : t(key);
    }
    refresh();
  }

  // Contesto pronto: torna com'era all'inizio (nome, orari, combinazioni e pesi); le modifiche si perdono
  async function restore() {
    const ok = await choose(format('ctxRestoreTitle', { name: draft.name }), t('ctxRestoreHelp'), [
      { value: 'yes', label: t('ctxRestore'), danger: true },
    ]);
    if (ok !== 'yes') return;
    try {
      const ctx = await predict.restoreBuiltin(draft.id);
      notice = { text: format('ctxRestored', { name: ctx.name }) };
    } catch (error) {
      notice = { text: t('ctxError_rule'), error: true };
    }
    draft = null;
    if (window.PicSpeak.app) window.PicSpeak.app.applySuggestions();
    updateChip();
    refresh();
  }

  async function remove() {
    const ok = await choose(format('ctxDeleteTitle', { name: draft.name }), t('ctxDeleteHelp'), [
      { value: 'yes', label: t('ctxDelete'), danger: true },
    ]);
    if (ok !== 'yes') return;
    await predict.deleteContext(draft.id);
    notice = { text: format('ctxDeleted', { name: draft.name }) };
    draft = null;
    if (window.PicSpeak.app) window.PicSpeak.app.applySuggestions();
    updateChip();
    refresh();
  }

  function renderEditor() {
    const head = ui.section(draft.id ? 'ctxEditTitle' : 'ctxNewTitle', 'ctxEditHelp', { open: true });
    head.id = 'ctx-section';
    if (draft.error) {
      const box = el('p', 'tpl-status is-error', draft.error);
      box.setAttribute('role', 'alert');
      head.append(box);
      draft.error = null;
    }
    const name = el('input', 'name-input');
    name.type = 'text';
    name.maxLength = predict.NAME_MAX;
    name.value = draft.name;
    name.placeholder = t('ctxNamePlaceholder');
    name.autocomplete = 'off';
    // Il nome si scrive sempre in MAIUSCOLO, già mentre si digita (il cursore resta dov'era)
    name.autocapitalize = 'characters';
    name.addEventListener('input', () => {
      const upper = name.value.toUpperCase();
      if (upper !== name.value) {
        const { selectionStart: start, selectionEnd: end } = name;
        name.value = upper;
        if (upper.length === name.value.length) name.setSelectionRange(start, end);
      }
      draft.name = name.value;
    });
    head.append(field('ctxName', name));
    if (draft.builtin) head.append(el('p', 'settings-help', t('ctxBuiltinNote')));

    const when = ui.section('ctxWhenTitle', 'ctxWhenHelp', { open: true });
    renderWhen(when);
    when.append(ui.settingRow('ctxMode', `ctxModeHelp_${draft.mode}`, ui.segmented(
      [['auto', 'ctxModeAuto'], ['on', 'ctxModeOn'], ['off', 'ctxModeOff']], draft.mode,
      (value) => { draft.mode = value; refresh(); },
    )));

    const data = ui.section('ctxDataTitle', 'ctxDataHelp');
    renderSource(data);
    data.append(ui.settingRow('ctxBoost', 'ctxBoostHelp', ui.segmented(
      [['2', 'ctxBoostLow'], ['4', 'ctxBoostMedium'], ['8', 'ctxBoostHigh']], String(draft.boost),
      (value) => { draft.boost = Number(value); refresh(); },
    )));

    const pairs = ui.section('ctxPairsTitle', 'ctxPairsHelp', { open: true });
    renderPairs(pairs);

    const actions = ui.section('ctxActionsTitle', null, { collapsible: false });
    const tools = el('div', 'tpl-tools');
    tools.append(
      ui.button(t('ctxSave'), save, true),
      ui.button(t('cancel'), () => { draft = null; refresh(); }),
    );
    if (draft.id) {
      const id = draft.id;
      tools.append(ui.button(t('ctxExportOne'), () => exportOne(id, draft.name)));
      if (draft.builtin) tools.append(ui.button(t('ctxRestore'), restore));
      const del = ui.button(t('ctxDelete'), remove);
      del.classList.add('dlg-btn-danger');
      tools.append(del);
    }
    actions.append(tools);
  }

  function render() {
    if (draft) { renderEditor(); return; }
    const wrap = ui.section('ctxTitle', 'ctxHelp');
    wrap.id = 'ctx-section';
    renderList(wrap);
  }

  window.PicSpeak.contextsUi = {
    render,
    importFile,
    updateChip,
    get editing() { return Boolean(draft); },
  };

  if (predict.ready) predict.ready.then(updateChip);
})();
