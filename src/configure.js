// Configure page: shared shell (header + hamburger menu + confirm modal +
// CSS) hosting per-module tabs. Tab markup lives in scraperTabHtml-style
// render functions below, injected into #tabHost at load; all modules share
// the single `state` object and re-render via rerenderActive().

export function buildConfigurePage(origin, config, opts = {}) {
  // </script> can escape the inline state blob (V8 JSON.stringify does not
  // escape <), so hard-escape it before embedding.
  const initial = JSON.stringify(config).replace(/</g, "\\u003c");
  // Shown inside the accent/settings popup only when AUTH_ENABLED=false,
  // so an unlocked admin surface is never invisible to the operator.
  const authOffNote = opts.authEnabled === false
    ? '<div class="auth-off-note" role="status">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>' +
      '<span><strong>Login is off.</strong> Anyone can edit.</span>' +
      '</div>'
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#050508">
<meta name="color-scheme" content="dark">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='%2306b6d4'/><g stroke='white' stroke-width='6' stroke-linecap='round'><line x1='20' y1='22' x2='44' y2='22'/><line x1='20' y1='32' x2='44' y2='32'/><line x1='20' y1='42' x2='36' y2='42'/></g></svg>">
<title>my-list - Configure</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  /* ── RESET + TOKENS ── */
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  input, button, select, textarea { font: inherit; }

  :root {
    /* Dark native UI: checkboxes, select popups, scrollbars all render dark */
    color-scheme: dark;
    /* Brand every checkable control with the theme accent */
    accent-color: var(--accent);
    --bg: #050508;
    --surface: #0c0c13;
    --surface2: #13131d;
    --surface3: #1a1a26;
    --surface-card: #0f1119;
    --border: #1b1b26;
    --border2: #262635;
    --text: #e8edf4;
    --dim: #a5aebc;
    --muted: #8a93a8;
    --accent: #06b6d4;
    --accent-dim: rgba(6,182,212,0.10);
    --accent-glow: rgba(6,182,212,0.18);
    --accent-soft: rgba(6,182,212,0.06);
    --danger: #ff5f66;
    --danger-bg: rgba(255,95,102,0.10);
    --danger-border: rgba(255,95,102,0.30);
    --ok: #34d399;
    --r: 9px;
    --r-sm: 8px;
    --r2: 14px;
    /* S15 spacing grid - exact-match values only; off-grid kept per owner */
    --s1: 4px;  /* chip internals     */
    --s2: 8px;  /* control gaps       */
    --s3: 12px; /* intra-card rows    */
    --s4: 16px; /* card padding       */
    --s5: 24px; /* section separation */
    --s6: 32px; /* page-level rhythm  */
    /* semantic aliases for remaining raw hexes (values unchanged) */
    --border-hover: #2f2f42;
    --border-icon-hover: #3a3a52;
    --border-card-hover: #242436;
    --font: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }

  html, body {
    background: var(--bg);
    color: var(--text);
    font-family: var(--font);
    font-size: 13px;
    min-height: 100vh;
    line-height: 1.5;
  }
  body > * { position: relative; z-index: 1; }

  /* Selection stays neutral - no accent tint on highlight. */
  ::selection { background: var(--border2); color: var(--text); }
  /* One focus line only: inputs shift border color, no stacked outline ring. */
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  input:focus, select:focus { outline: none; border-color: var(--accent); }

  /* ── HEADER ── */
  header {
    border-bottom: 1px solid var(--border);
    padding: var(--s3) var(--s5);
    display: flex; align-items: center; justify-content: space-between;
    position: sticky; top: 0; z-index: 100;
    background: rgba(5,5,8,0.85);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
  }
  .header-title { font-weight: 600; font-size: 15px; letter-spacing: 0.01em; margin: 0; min-width: 0; }
  /* flex:1 + min-width:0 lets the wrap absorb free space; a long title
     wraps instead of squeezing the clock button into Save, and the
     margin-right holds a constant gap to the actions cluster. (Inline-flow
     was tried: on narrow screens the button orphaned onto its own line -
     worse. Flex keeps button beside the title block on all widths.) */
  .header-title-wrap { display: flex; align-items: center; flex: 1; min-width: 0; margin-right: 8px; }
  #schedBtn { padding: 4px 6px; margin-left: 6px; }
  .header-actions { display: flex; gap: 8px; align-items: center; }

  /* ── SCHEDULE DROPDOWN (accent-popup pattern, left-anchored, wider) ──
     top is 100%+11px (not +8px like accent): the gear button is 6px shorter
     AND centers 3px lower in the row, so +11px lands this panel exactly
     where the accent panel lands (measured equal in headless Chrome). */
  .sched-popup-wrap { position: relative; }
  .sched-popup {
    display: none; position: absolute; top: calc(100% + 11px); left: 0;
    background: var(--surface); border: 1px solid var(--border2); border-radius: var(--r);
    padding: 14px; z-index: 200; width: 300px; max-width: calc(100vw - 48px);
    box-shadow: 0 20px 48px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.03);
  }
  .sched-popup.visible { display: block; }
  .sched-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
  .sched-pop-title { font-size: 12px; font-weight: 600; }
  .sched-pop-mod { font-size: 11px; color: var(--dim); margin-bottom: 8px; }
  .sched-next { font-size: 12px; color: var(--dim); margin: 0 0 10px; }
  .sched-next b { color: var(--text); font-weight: 600; }
  .sched-rule { border: 1px solid var(--border); border-radius: var(--r); padding: 10px 12px; margin-bottom: 8px; }
  .sched-rule-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  .sched-rule-kind { font-size: 12px; font-weight: 600; }
  .sched-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--dim); }
  .sched-row input[type="time"], .sched-row input[type="number"], .sched-row input[type="date"], .sched-row select {
    font-size: 12px; padding: 5px 8px;
  }
  .sched-row input[type="number"] { width: 64px; }
  .sched-ist { color: var(--muted); font-size: 11.5px; }
  .sched-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .sched-add-row { display: flex; gap: 8px; align-items: center; margin-top: 4px; font-size: 12px; color: var(--dim); }
  .sched-note { font-size: 11px; color: var(--muted); margin-top: 10px; line-height: 1.5; }

  /* ── BUTTONS (solid accent, no color-mix) ── */
  button {
    padding: 9px var(--s4); border-radius: var(--r); border: 1px solid var(--accent);
    background: var(--accent); color: #040507;
    font-size: 13px; font-weight: 600; cursor: pointer; flex-shrink: 0;
    transition: filter 0.15s, transform 0.1s;
  }
  button:hover { filter: brightness(1.1); }
  button:active { transform: translateY(1px); }
  button:disabled { opacity: 0.55; cursor: default; filter: none; box-shadow: none; }
  button.secondary {
    background: var(--surface2); border-color: var(--border2); color: var(--text); font-weight: 500;
  }
  button.secondary:hover { background: var(--surface3); filter: none; }
  button.danger {
    background: var(--danger-bg); border-color: var(--danger-border); color: var(--danger);
    padding: 6px 10px; font-size: 11px; font-weight: 500; box-shadow: none;
  }
  button.danger:hover { background: rgba(255,95,102,0.18); border-color: var(--danger); filter: none; }
  button.btn-save { padding: 8px 18px; position: relative; }
  /* R6 (trimmed per owner): Save is disabled until something changed;
     amber dot marks unsaved state. Guards/drafts/toasts declined. */
  button.btn-save[disabled] { opacity: 0.45; cursor: not-allowed; }
  .btn-save.dirty::after {
    content: ''; position: absolute; top: -4px; right: -4px;
    width: 8px; height: 8px; border-radius: 50%;
    background: #f5a524; box-shadow: 0 0 0 2px var(--bg);
  }
  .btn-icon {
    background: var(--surface); border: 1px solid var(--border2); color: var(--dim);
    font-size: 16px; cursor: pointer; padding: 7px 9px; border-radius: var(--r);
    display: flex; align-items: center; justify-content: center;
    transition: color 0.15s, border-color 0.15s, background 0.15s;
  }
  .btn-icon:hover { color: var(--text); border-color: var(--accent); }
  #refreshBtn.spinning svg, .card-refresh.spinning svg { animation: refresh-spin 0.9s linear infinite; }
  @keyframes refresh-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  .card-refresh { padding: 5px 6px; }
  .card-refresh svg { display: block; }
  .icon-btn.tmdb-eye-active { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); }
  .icon-btn.tmdb-eye-active:hover { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); box-shadow: 0 0 12px -6px var(--accent-glow); }

  /* ── MAIN ── */
  main { max-width: 1400px; margin: 0 auto; padding: 24px 32px 80px; }
  h1 { font-size: 18px; margin-bottom: 4px; }
  p.sub { color: var(--dim); margin: 0 0 14px; font-size: 12px; }
  #status { font-size: 12px; margin: 0 0 14px; }
  #status:empty { display: none; }
  #status.error { color: var(--danger); }
  #status.ok { color: var(--ok); }

  /* ── INPUTS + SELECTS - explicit dark, can never render white ── */
  input {
    background: var(--surface); color: var(--text);
    border: 1px solid var(--border2); border-radius: var(--r-sm);
    padding: 8px 10px; font-size: 13px; outline: none;
    transition: border-color 0.12s, box-shadow 0.12s;
  }
  input::placeholder { color: var(--muted); }
  input:hover { border-color: var(--border-hover); }
  input:focus { border-color: var(--accent); }
  /* No native spin arrows on number inputs */
  input[type="number"]::-webkit-outer-spin-button,
  input[type="number"]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  input[type="number"] { -moz-appearance: textfield; appearance: textfield; }

  select {
    appearance: none; -webkit-appearance: none;
    background-color: var(--surface); color: var(--text);
    border: 1px solid var(--border2); border-radius: var(--r-sm);
    padding: 8px 28px 8px 10px; font-size: 13px; cursor: pointer; outline: none;
    background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%236b7385' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 9px center;
    transition: border-color 0.12s, box-shadow 0.12s;
  }
  select:hover { border-color: var(--border-hover); }
  select:focus { border-color: var(--accent); }
  select option { background: var(--surface); color: var(--text); }

  /* ── SCRAPER TAB ── */
  .scraper-toolbar { display: flex; justify-content: flex-end; margin-bottom: 14px; }
  .scraper-toolbar button.secondary { padding: 6px 12px; font-size: 11px; font-weight: 500; }

  /* A45: quiet "+ Add List" ghost trigger BELOW the cards, expanding into a
     mini-form. Owner call: Name/URL carry labels; Type + Pages mirror the
     list card's compact controls and share a line on mobile too. */
  .create-slot { margin-top: 16px; }
  .btn-create-list {
    display: inline-flex; align-items: center; gap: 8px; padding: 9px 14px;
    border-radius: var(--r); border: 1px dashed var(--border2); background: transparent;
    color: var(--dim); font-size: 13px; font-weight: 500; cursor: pointer;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
  }
  .btn-create-list:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
  .create-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 12px; }
  .create-form .field { flex: 1 1 200px; }
  .create-form .field :is(input, select) { width: 100%; font-size: 12px; padding: 7px 9px; }
  .create-form .url-input { font-family: ui-monospace, monospace; }
  .create-form > select { font-size: 12px; padding: 7px 26px 7px 9px; flex-shrink: 0; }
  .create-form .pages-field { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 11px; color: var(--muted); cursor: pointer; }
  .create-form .max-pages { width: 56px; text-align: center; font-family: ui-monospace, monospace; font-size: 12px; padding: 7px 9px; }
  .create-form .body-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
  .create-form button { padding: 7px 14px; font-size: 12px; flex-shrink: 0; }
  /* Moctale: 6-section add dialog + the card source line. */
  .moct-create { flex-direction: column; align-items: stretch; }
  .moct-sections { display: flex; flex-wrap: wrap; gap: 6px; }
  .moct-sec { background: transparent; border: 1px solid #252833; color: var(--muted); border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
  .moct-sec.active { border-color: var(--accent); color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .moct-secdesc { font-size: 11px; color: var(--muted); line-height: 1.5; }
  .moct-link-field { flex-basis: 100%; }
  .moct-src { flex-basis: 100%; font-family: ui-monospace, monospace; font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* .create-form .field has flex:1 1 200px, which in the column layout
     becomes a 200px HEIGHT per field. Override the basis in the column form. */
  .moct-create .field { flex: 0 0 auto; }
  .moct-kind { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); border: 1px solid #252833; border-radius: 4px; padding: 2px 6px; }
  /* TMDB variant: everything one line, media-type select sized like the
     scraper card's type select, Add/Cancel pinned right. */
  .create-form.inline { gap: 8px; }
  .create-form.inline .field-name { flex: 1 1 200px; }
  .create-form.inline .field-name .name-input { width: 100%; }
  .create-form.inline .field-mtype { flex: 0 0 auto; }
  .create-form.inline .field-mtype select { width: auto; min-width: 76px; font-size: 12px; padding: 7px 26px 7px 9px; }

  .list-card {
    background: var(--surface-card);
    border: 1px solid var(--border); border-radius: var(--r2); padding: 12px;
    margin-bottom: 10px; display: flex; flex-direction: column;
    transition: border-color 0.15s, opacity 0.15s;
  }
  .list-card:hover { border-color: var(--border-card-hover); }
  /* A45: disabled cards stop fading wholesale (opacity .6 dragged text below
     contrast). Quiet border instead; controls are actually disabled via JS
     (everything except the enable toggle), and all card text dims via the
     alpha-foreground rule below. */
  .list-card.disabled { border-color: var(--border); }
  .list-card.disabled :is(input, select, button)[disabled] { opacity: 0.45; }
/* UI-F10: the pencil/eye icon buttons carry their own colors (the eye even
 * keeps --accent when active) so the generic [disabled] dim skipped them.
 * Same treatment, extended to icon-btns - uniform "everything dims". */
.list-card.disabled .icon-btn[disabled] { opacity: 0.45; }
/* Owner: disabled-card text matches the dimmed input text by CONSTRUCTION -
 * same fg token (--text), same 45% reduction the [disabled] rule applies to
 * controls. Alpha in the color (not opacity) so it never compounds when
 * nested and doesn't create a stacking context. Covers every text element on
 * all 4 tabs (incl the card name + id-chip, replacing the old A45 muted rule
 * that kept identity text brighter than the disabled controls beside it). */
.list-card.disabled :is(.name-static, .id-chip, .pages-field, .official-hint,
                       .filter-label, .toggle-text, .tier-head,
                       .members-label, .include-mode-hint, .count-line, .filter-summary) {
  color: rgb(232 237 244 / 45%);
}
/* Owner: TMDB mode pills - the accent thumb (the sliding pill behind
 * AND/Mix/OR) and the section-header AND/OR/ANY-OF chips are leaf visual
 * elements, not controls, so the [disabled] dim skipped them: the thumb
 * stayed full-bright accent with its glow on a disabled card. Whole-element
 * opacity like buttons (leaf elements - no nesting-compound risk). */
.list-card.disabled .mode-toggle-thumb,
.list-card.disabled .dim-mode-tag { opacity: 0.45; }
/* Owner: the card's identity row sits one tier above the 45% content - the
 * name dims to 75% alpha-fg. The toggle slider stays at full strength: it's
 * the one live control on a disabled card (opacity dimming is for text
 * hierarchy; the switch keeps its native ON/OFF look). */
.list-card.disabled .name-static { color: rgb(232 237 244 / 75%); }

  /* A45 two-zone card: head = identity row, body = one compact control row
     (per owner review: previous density kept - only "Pages" carries a small
     inline label; full stacked labels live solely in the create form). */
  .card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .card-head > .id-chip { margin-left: auto; }
  .card-head > .count-line { flex-basis: 100%; }
  /* TMDB master fold: one chevron collapses the whole filter region (mode
     row + dims + excluded titles). Preview + errors render outside the fold
     so they stay visible. The chevron sits before the id-chip (both pack
     right via margin-left:auto); on mobile the chip hides and the chevron
     holds the right edge alone. */
  .card-head > .fold-btn { margin-left: auto; }
  .fold-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; background: transparent; border: 1px solid transparent; border-radius: 6px; color: var(--dim); cursor: pointer; flex-shrink: 0; }
  .fold-btn:hover { color: var(--text); border-color: var(--border); }
  .fold-btn svg { transition: transform 0.15s; }
  .list-card.filters-collapsed .fold-btn svg { transform: rotate(-90deg); }
  .list-card.filters-collapsed .tmdb-filters { display: none; }
  /* Folded digest: mode + only dims holding values. Wraps with a 4-line
     clamp - a truncated digest hides the trailing dims it exists to show,
     while the clamp keeps a monster list from growing a paragraph. */
  .filter-summary { flex-basis: 100%; font-size: 11px; color: var(--muted); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
  .tcard-name { cursor: pointer; }
  .card-body { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; margin-top: 12px; }
  .card-body .url-input { flex: 1 1 220px; min-width: 0; font-family: ui-monospace, monospace; font-size: 12px; padding: 7px 9px; }
  .card-body select { font-size: 12px; padding-top: 7px; padding-bottom: 7px; flex-shrink: 0; }
  .pages-field { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 11px; color: var(--muted); cursor: pointer; }
  .card-body .max-pages { width: 56px; text-align: center; font-family: ui-monospace, monospace; font-size: 12px; padding: 7px 9px; }
  .body-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  /* TMDB cards: two compact selects stretch nothing, so pin actions right
     explicitly (scraper/official/simkl fill the row via url/hint growth). */
  .tmdb-actions { margin-left: auto; }
  /* B7 vote floor: sized like the card's selects so the row rhythm holds. */
  .card-body .vote-floor { width: 84px; font-size: 12px; padding-top: 7px; padding-bottom: 7px; flex-shrink: 0; }
  .official-hint { font-size: 11px; color: var(--muted); flex: 1 1 0; min-width: 0; }
  /* Field/label vocabulary reserved for the create forms */
  .field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .field-label { font-size: 11px; font-weight: 500; color: var(--muted); letter-spacing: 0.02em; }
  .toggle { position: relative; display: inline-block; width: 28px; height: 16px; cursor: pointer; }
  .toggle input { opacity: 0; width: 0; height: 0; }
  .toggle-slider {
    position: absolute; inset: 0; background: var(--surface3); border: 1px solid var(--border2);
    border-radius: 999px; transition: background 0.15s, border-color 0.15s;
  }
  .toggle-slider::before {
    content: ''; position: absolute; width: 10px; height: 10px; left: 2px; top: 2px;
    border-radius: 50%; background: var(--muted); transition: transform 0.15s, background 0.15s;
  }
  .toggle input:checked + .toggle-slider { background: var(--accent-dim); border-color: var(--accent); }
  .toggle input:checked + .toggle-slider::before { transform: translateX(12px); background: var(--accent); }

  .right-col { flex: 1; min-width: 0; }
  /* Pencil hugs the name text; the wrap fills remaining space so long
     names still ellipsize instead of shoving the pencil to the card edge. */
  .name-wrap { display: flex; align-items: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
  .name-static {
    font-size: 13px; font-weight: 600; color: var(--text);
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .name-edit { flex: 1 1 auto; min-width: 0; font-size: 13px; padding: 3px 8px; }
  .icon-btn {
    display: flex; align-items: center; justify-content: center; width: 22px; height: 22px;
    border: 1px solid var(--border2); border-radius: var(--r-sm); color: var(--muted); cursor: pointer; flex-shrink: 0;
    background: transparent; padding: 0; transition: color 0.15s, border-color 0.15s, background 0.15s;
  }
  .icon-btn:hover { color: var(--text); border-color: var(--border-icon-hover); background: var(--surface2); filter: none; }
  /* Rename (pencil) button: literal margin-left on every page (name-rename class applied in nameEditBlock). */
  .name-rename { margin-left: 6px; }
  .id-chip {
    font-size: 10px; color: var(--muted); background: var(--surface2);
    border: 1px solid var(--border); padding: 1px 7px; border-radius: 999px;
    font-family: ui-monospace, monospace; flex-shrink: 0;
  }

  .official-note { font-size: 12px; color: var(--dim); margin-bottom: 14px; }
  /* Official picker rows (add-from-catalog dialog) */
  .pick-list { display: flex; flex-direction: column; gap: 8px; max-height: 320px; overflow: auto; margin-top: 4px; margin-bottom: 14px; }
  .pick-row {
    display: flex; align-items: center; gap: 10px; padding: 8px 10px;
    border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--surface2);
  }
  .pick-row .pick-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
  .pick-name { font-size: 13px; font-weight: 600; color: var(--text); }
  .pick-meta { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pick-row button { flex-shrink: 0; font-size: 12px; padding: 5px 12px; }
  .card-error { color: var(--danger); font-size: 12px; margin-top: 8px; }
  .empty { color: var(--muted); text-align: center; padding: 24px 0; font-size: 13px; }

  /* ── SIMKL FILTER EDITOR ── */
  .simkl-filter {
    margin-top: var(--s3); border-top: 1px solid var(--border); padding-top: var(--s3);
    display: grid; grid-template-columns: 132px 1fr; gap: 10px;
  }
  /* The rating-source chip (imdb/mal) reuses .id-chip, which phones hide -
     this row must stay visible at every width. */
  .simkl-filter .id-chip { display: inline-block; }
  /* Global timezone bar: label + native select, one row. Same 11px label
     treatment as the filter rows below. */
  .simkl-tz-bar {
    display: flex; align-items: center; gap: 10px;
    margin-bottom: var(--s3); font-size: 12px;
    flex-wrap: wrap;
  }
  .simkl-tz-bar select { font-size: 12px; padding: 7px 26px 7px 9px; min-width: 170px; }
  /* Filter fields sit in a 2-col grid (text column + value column) - the
     CSV inputs never stretch full width, so a long genre list stays a
     contained field instead of a full-bleed strip. Mobile stacks 1-col. */
  /* ── SCROLLBAR: ghost â€” desktop only — invisible until you hover within a scrollable area ── */
  @media (hover: hover) {
  html,
  .preview-list,
  .preview-scroll,
  .pick-list,
  .inline-add-search .search-results {
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;
  }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    border: 2px solid transparent;
    background-clip: padding-box;
  }
  ::-webkit-scrollbar-corner { background: transparent; }

  /* Page-level: reveals when hovering anywhere in the viewport */
  html:hover {
    scrollbar-color: var(--border2) transparent;
  }
  html:hover::-webkit-scrollbar-thumb {
    background-color: var(--border2);
  }

  /* Inner containers: reveals only when hovering that specific box */
  .preview-list:hover,
  .preview-scroll:hover,
  .pick-list:hover,
  .inline-add-search .search-results:hover {
    scrollbar-color: var(--border2) transparent;
  }
  .preview-list:hover::-webkit-scrollbar-thumb,
  .preview-scroll:hover::-webkit-scrollbar-thumb,
  .pick-list:hover::-webkit-scrollbar-thumb,
  .inline-add-search .search-results:hover::-webkit-scrollbar-thumb {
    background-color: var(--border2);
  }

  /* Thumb direct hover brightens further */
  ::-webkit-scrollbar-thumb:hover {
    background-color: var(--border-icon-hover);
  }
  }

  .filter-line { display: contents; }
  .filter-label { font-size: 11px; font-weight: 500; color: var(--dim); }
  .filter-value { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .filter-value .url-input { flex: 1 1 100%; min-width: 0; font-size: 12px; padding: 6px 9px; border-radius: var(--r-sm); }
  /* ── CHECKBOX: neutral dark, checked = light fill + dark check ──
     14px matches the surrounding 11-12px filter text without being oversized. */
  .filter-check {
    appearance: none !important;
    -webkit-appearance: none !important;
    accent-color: transparent;
    -webkit-tap-highlight-color: transparent;
    width: 14px; height: 14px;
    padding: 0;
    margin: 0;
    border-radius: 3px;
    border: 1px solid var(--border2);
    background-color: var(--surface2);
    display: grid; place-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: border-color 0.12s ease, background-color 0.12s ease;
  }
  /* Explicit color pinning at every state - no browser defaults can bleed through */
  .filter-check:hover {
    border-color: var(--muted);
    background-color: var(--surface2);
  }
  .filter-check:active {
    background-color: var(--surface3);
    border-color: var(--border-icon-hover);
  }
  .filter-check:checked {
    background-color: var(--text);
    border-color: var(--text);
  }
  .filter-check:checked:hover {
    background-color: var(--dim);
    border-color: var(--dim);
  }
  .filter-check:checked:active {
    background-color: var(--muted);
    border-color: var(--muted);
  }
  .filter-check::before {
    content: '';
    width: 8px; height: 8px;
    clip-path: polygon(14% 44%, 0% 65%, 50% 100%, 100% 16%, 80% 0%, 43% 62%);
    background-color: var(--bg);
    transform: scale(0);
    transform-origin: bottom left;
    transition: transform 120ms ease-in-out;
  }
  .filter-check:checked::before { transform: scale(1); }
  .filter-check:focus-visible {
    outline: 2px solid var(--muted);
    outline-offset: 2px;
  }
  .filter-check:disabled { opacity: 0.45; cursor: not-allowed; }
  .filter-top { display: contents; }
  .filter-top .secondary { justify-self: start; flex-shrink: 0; padding: 5px 10px; font-size: 11px; }
  /* Rating filter is a labelled switch, not a bare checkbox. */
  .filter-toggle { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
  .toggle-text { font-size: 12px; color: var(--dim); }

  /* Tiers read as a real table: side-by-side columns, spanning BOTH grid
     columns. Before, .tier-table had no grid-column so it fell into the
     132px label column and every input stacked vertically. */
  .tier-table { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
  .tier-head, .tier-row {
    display: grid; grid-template-columns: repeat(4, minmax(64px, 1fr)) 26px;
    gap: 6px; align-items: center;
  }
  .tier-head { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); padding: 0 2px; }
  .tier-head span { text-align: center; }
  .tier-head .th-src { display: block; font-size: 9px; font-weight: 400; opacity: 0.75; margin-top: 1px; }
  .tier-num { width: 100%; min-width: 0; font-family: ui-monospace, monospace; font-size: 12px; padding: 6px 9px; border-radius: var(--r-sm); text-align: center; }
  .tier-row .danger { justify-self: start; padding: 6px 10px; font-size: 12px; }
  @media (max-width: 600px) {
    /* Owner call: label and its value share one line on phones - except the
       three CSV rows, whose input drops to its own full-width line below. */
    .simkl-filter { grid-template-columns: auto 1fr; }
    .filter-csv .filter-label, .filter-csv .filter-value { grid-column: 1 / -1; }
    .filter-value { flex-wrap: wrap; }
    .tier-head, .tier-row { grid-template-columns: repeat(4, minmax(48px, 1fr)) 26px; gap: 4px; }
    .tier-num { font-size: 11px; padding: 6px 5px; }
    .tier-row .danger { padding: 6px 8px; }
  }

  /* ── TMDB DISCOVER TAB ── */
  .tmdb-dim { border-top: 1px solid var(--border); padding: 8px 0 2px; margin-top: 6px; }
  .tmdb-dim:first-child { border-top: none; margin-top: 0; padding-top: 0; }
  .tmdb-dim-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .dim-mode-tag {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 1px 6px; border-radius: var(--r-sm); font-size: 9px; font-weight: 600; letter-spacing: 0.06em;
    line-height: 1.5; cursor: pointer; flex-shrink: 0; user-select: none;
    color: var(--dim); background: var(--surface2); border: 1px solid var(--border2);
    transition: color 0.12s, border-color 0.12s;
  }
  .dim-mode-tag:hover { color: var(--text); border-color: var(--accent); filter: none; }
  .exclude-label-toggle { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; user-select: none; background: none; border: 0; padding: 0; font: inherit; color: inherit; }
  .exclude-label-toggle:hover { filter: none; }
  .exclude-label { display: flex; align-items: center; gap: 7px; }
  .exclude-chevron { transition: transform 0.15s; color: var(--muted); }
  .exclude-chevron.open { transform: rotate(180deg); }
  /* 3-position sliding pill: AND / Mix (read-only) / OR. Thumb position via
     "left" (not translateX) - translateX % resolves against the thumb's own
     width, not the track's. */
  .mode-toggle {
    position: relative; display: flex; align-items: center; width: 108px; height: 23px; flex-shrink: 0;
    box-sizing: border-box; background: var(--surface2); border: 1px solid var(--border2); border-radius: 999px; padding: 2px;
  }
  .mode-toggle-thumb {
    position: absolute; top: 2px; left: 2px;
    width: calc((100% - 4px) / 3); height: 17px;
    background: var(--accent); border-radius: 999px;
    box-shadow: 0 0 0 1px var(--accent), 0 0 6px var(--accent-glow);
    transition: left 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  }
  .mode-toggle[data-mode="mixed"] .mode-toggle-thumb {
    left: calc((100% - 4px) / 3 + 2px);
    background: var(--muted); box-shadow: none;
  }
  .mode-toggle[data-mode="or"] .mode-toggle-thumb { left: calc((100% - 4px) / 3 * 2 + 2px); }
  .mode-toggle-btn {
    position: relative; z-index: 1; flex: 1 1 0; align-self: stretch; margin: 0;
    display: flex; align-items: center; justify-content: center; text-align: center;
    background: transparent; border: 0; padding: 0; box-sizing: border-box;
    appearance: none; color: var(--dim); font-family: inherit; font-size: 10px; line-height: 1;
    transition: color 0.12s;
  }
  .mode-toggle-btn:not(:disabled) { cursor: pointer; }
  .mode-toggle-btn:disabled { cursor: default; }
  .mode-toggle-btn:hover:not(.active):not(:disabled) { color: var(--text); }
  .mode-toggle-btn.active { color: #000; }
  .mode-toggle[data-mode="mixed"] .mode-toggle-mixed { color: #000; }
  .include-mode-hint { font-size: 10.5px; color: var(--muted); line-height: 1.45; }
  .include-mode-row { display: flex; align-items: baseline; gap: 10px; margin: 10px 0 2px; flex-wrap: wrap; }
  .members-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); }
  .members-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; align-items: center; }
  .members-empty { font-size: 11px; color: var(--muted); font-style: italic; }
  .member-chip {
    display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--dim);
    background: var(--surface2); border: 1px solid var(--border2); border-radius: 999px;
    padding: var(--s1) 6px var(--s1) 10px; max-width: 220px;
    transition: border-color 0.12s;
  }
  .member-chip:hover { border-color: #32324a; }
  .chip-remove {
    display: flex; align-items: center; justify-content: center; width: 16px; height: 16px;
    border-radius: 50%; color: var(--muted); cursor: pointer; font-size: 13px; line-height: 1; flex-shrink: 0;
    background: transparent; border: 0; padding: 0;
    transition: background 0.12s, color 0.12s;
  }
  .chip-remove:hover { background: rgba(255,95,102,0.14); color: var(--danger); filter: none; }
  .member-chip-add {
    cursor: pointer; color: var(--accent); border-color: transparent;
    background: var(--accent-dim); padding: 4px 12px;
    transition: border-color 0.12s, background 0.12s;
  }
  .member-chip-add:hover { opacity: 1; border-color: transparent; background: var(--accent-glow); }
  .exclude-chip {
    display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--danger);
    background: var(--danger-bg); border: 1px solid var(--danger-border); border-radius: 999px;
    padding: var(--s1) 6px var(--s1) 10px; max-width: 220px;
  }
  .exclude-chip .chip-remove:hover { background: rgba(255,95,102,0.24); }
  .exclude-chip-add {
    cursor: pointer; color: var(--dim); border-color: var(--border2); background: var(--surface2);
    padding: 4px 12px; display: inline-flex; align-items: center; font-size: 11.5px;
    border-radius: 999px; border-width: 1px; border-style: solid;
    transition: color 0.12s, background 0.12s;
  }
  .exclude-chip-add:hover { color: var(--text); background: var(--surface3); }
  .exclude-genre-select-inline {
    flex: 0 0 auto; width: fit-content; min-width: 0;
    color: var(--dim); border-color: var(--border2); background: var(--surface2);
    padding: 4px 8px; font-size: 11.5px; border-radius: 999px; cursor: pointer;
  }
  .inline-add-search { margin-top: 8px; }
  .inline-add-search .search-row { display: flex; gap: 6px; }
  .inline-add-search .search-input-wrap { position: relative; flex: 1; }
  .inline-add-search .search-input { width: 100%; font-size: 12.5px; padding: 7px 30px 7px 10px; }
  .inline-add-search .search-icon { position: absolute; right: 9px; top: 50%; transform: translateY(-50%); color: var(--muted); pointer-events: none; }
  .inline-add-search .search-results {
    max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; margin-top: 8px;
  }
  .result-item {
    display: flex; align-items: center; gap: 9px; font-size: 12.5px; padding: 6px 9px;
    border-radius: var(--r-sm); cursor: pointer; background: var(--surface); border: 1px solid var(--border);
  }
  .result-item:hover { border-color: var(--accent); }
  .result-item.disabled { opacity: 0.45; cursor: default; }
  .result-thumb, .result-thumb-placeholder {
    width: 28px; height: 42px; border-radius: var(--r-sm); object-fit: cover; flex-shrink: 0; background: var(--surface2);
  }
  /* Network logos are horizontal wordmarks - wide box, contain (never
     crop), light pad so black or white wordmarks stay readable. */
  .result-thumb.result-thumb-wide { width: 48px; height: 28px; padding: 2px; object-fit: contain; background: #3a3d4d; }
  .result-thumb-placeholder.result-thumb-wide { width: 48px; height: 28px; }
  .result-thumb-placeholder { display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 13px; }
  .result-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .result-meta { font-size: 10.5px; color: var(--muted); }
  .empty-msg { font-size: 11.5px; color: var(--muted); padding: 6px 2px; }
  .sort-fallback-note {
    font-size: 11px; color: var(--muted); background: var(--surface2);
    border-radius: var(--r-sm); padding: 6px 10px; margin: 8px 0;
  }
  /* ── PREVIEW ROW (horizontal scroll strip, ported from old worker) ── */
  .preview-row {
    margin-top: var(--s3); padding-top: var(--s3); border-top: 1px solid var(--border);
    width: 100%; max-width: 100%; min-width: 0; overflow: hidden;
    animation: tmdb-preview-in 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes tmdb-preview-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
  .preview-toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-bottom: 8px; }
  /* F33 inline note: left side of the toolbar row (toggle holds right via
     flex-end + auto margin). Plain muted text, wraps on narrow screens. */
  .preview-note-inline { margin-right: auto; font-size: 11px; color: var(--muted); min-width: 0; }
  .preview-msg { font-size: 12px; color: var(--dim); padding: 6px 2px; }
  .preview-msg.error { color: var(--danger); }
  .preview-scroll {
    display: flex; gap: 12px; overflow-x: auto; overflow-y: hidden; padding: 2px 2px 6px;
  }
  .preview-item { flex: 0 0 74px; width: 74px; position: relative; transition: transform 0.12s ease; }
  .preview-item:hover { transform: translateY(-2px); }
  .preview-item img, .preview-poster-placeholder {
    width: 74px; height: 111px; object-fit: cover; border-radius: var(--r-sm);
    background: var(--surface2); display: block;
  }
  .preview-item-title {
    font-size: 10.5px; color: var(--fg); margin-top: 5px; line-height: 1.3;
    overflow: hidden; text-overflow: ellipsis; display: -webkit-box;
    -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  }
  .preview-item-year { font-size: 10px; color: var(--muted); margin-top: 1px; }
  .preview-item-link {
    position: absolute; top: 5px; right: 5px; width: 20px; height: 20px;
    border-radius: var(--r-sm); opacity: 0; transition: opacity 0.12s, color 0.12s, border-color 0.12s;
    background: rgba(10,10,13,0.72);
  }
  .preview-item-link:hover { color: var(--accent); border-color: var(--accent); }
  .preview-item:hover .preview-item-link,
  .preview-item-link:focus-visible { opacity: 1; }
  /* Owner feature: per-title exclude ✕ - danger-styled twin of the
     open-link button. Grid: top-LEFT corner (full poster width separates
     it from the open-link at top-right = no mis-taps). */
  .preview-item-x {
    position: absolute; top: 5px; left: 5px; width: 20px; height: 20px;
    border-radius: var(--r-sm); opacity: 0; transition: opacity 0.12s, color 0.12s, border-color 0.12s;
    background: rgba(10,10,13,0.72); color: var(--danger);
  }
  .preview-item-x:hover { color: var(--danger); border-color: var(--danger); }
  .preview-item:hover .preview-item-x,
  .preview-item-x:focus-visible { opacity: 1; }
  /* List view: ✕ sits rightmost, after the open-link. */
  .preview-list-x { width: 18px; height: 18px; flex-shrink: 0; align-self: center; margin-left: 4px; opacity: 0.55; color: var(--danger); transition: opacity 0.12s, color 0.12s, border-color 0.12s; }
  .preview-list-x:hover { opacity: 1; color: var(--danger); border-color: var(--danger); }
  .preview-list-link { width: 18px; height: 18px; flex-shrink: 0; align-self: center; margin-left: 4px; opacity: 0.55; transition: opacity 0.12s, color 0.12s, border-color 0.12s; }
  .preview-list-link:hover { opacity: 1; color: var(--accent); border-color: var(--accent); }
  .preview-list { display: flex; flex-direction: column; max-height: 260px; overflow-y: auto; }
  .preview-list-item {
    display: flex; align-items: baseline; gap: 8px;
    padding: 7px var(--s1); border-bottom: 1px solid var(--border);
  }
  .preview-list-item:last-child { border-bottom: none; }
  .preview-list-num { font-size: 11px; color: var(--muted); flex-shrink: 0; min-width: 1.6em; text-align: right; }
  .preview-list-name { font-size: 12.5px; color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; min-width: 0; }
  /* fixed-width digits so counts stop jittering */
  .count-line, .tier-num, .max-pages, .id-chip { font-variant-numeric: tabular-nums; }
  .count-line { font-size: 11px; color: var(--muted); margin-top: 3px; }
  /* ── ACCENT POPUP ── */
  .accent-popup-wrap { position: relative; }
  .accent-popup {
    display: none; position: absolute; top: calc(100% + 8px); right: 0;
    background: var(--surface); border: 1px solid var(--border2); border-radius: var(--r);
    padding: 14px; z-index: 200; width: 220px; max-width: calc(100vw - var(--s6));
    box-shadow: 0 20px 48px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.03);
  }
  .accent-popup.visible { display: block; }
  .accent-popup-title { font-size: 11px; font-weight: 500; color: var(--dim); margin-bottom: 10px; }
  .swatch-row { display: flex; gap: 10px; flex-wrap: wrap; }
  .swatch {
    width: 26px; height: 26px; border-radius: 50%; cursor: pointer;
    border: 2px solid transparent; transition: transform 0.15s, border-color 0.15s; flex-shrink: 0;
    padding: 0; appearance: none; -webkit-appearance: none;
  }
  .swatch:hover { transform: scale(1.15); filter: none; }
  .swatch.selected { border-color: #fff; box-shadow: 0 0 0 1px rgba(255,255,255,0.3); transform: scale(1.1); }
  /* Auth-disabled notice, shown inside this popup when AUTH_ENABLED=false.
     Danger token on the icon + lead word, muted explanation text. */
  .auth-off-note {
    display: flex; gap: 8px; align-items: flex-start;
    margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border);
    font-size: 11px; line-height: 1.45; color: var(--muted);
  }
  .auth-off-note svg { flex-shrink: 0; margin-top: 1px; color: var(--danger); }
  .auth-off-note strong { color: var(--danger); font-weight: 600; }

  /* ── MENU ── */
  .menu-popup-wrap { position: relative; }
  .menu-popup {
    display: none; position: absolute; top: calc(100% + 8px); right: 0;
    background: var(--surface); border: 1px solid var(--border2); border-radius: var(--r);
    padding: 6px; z-index: 200; width: 200px; max-width: calc(100vw - var(--s6));
    box-shadow: 0 20px 48px -12px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.03);
  }
  .menu-popup.visible { display: block; }
  .menu-item {
    display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: var(--r-sm);
    background: transparent; border-color: transparent; font-weight: 400; text-align: left; width: 100%;
    font-size: 12.5px; color: var(--dim); cursor: pointer; transition: background 0.1s, color 0.1s;
  }
  .menu-item svg { flex-shrink: 0; }
  .menu-item:hover { background: var(--surface2); color: var(--text); filter: none; }
  .menu-item.active { background: var(--accent-dim); color: var(--accent); }
  .menu-item.disabled { opacity: 0.4; cursor: default; }
  .menu-item.disabled:hover { background: none; color: var(--dim); }
  .menu-soon { margin-left: auto; font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }

  /* ── CONFIRM DIALOGS (R1: native <dialog>; QW4/QW5 stopgaps removed) ── */
  dialog.confirm-modal {
    background: var(--surface);
    border: 1px solid var(--border2); border-radius: var(--r2);
    padding: 20px; width: min(400px, calc(100vw - 40px));
    /* True viewport centering: the UA dialog style only centers
       horizontally, leaving the dialog docked to the viewport top.
       inset:0 + margin:auto + fit-content height centers both axes.
       The mobile bottom-sheet below overrides position/inset/margin. */
    position: fixed; inset: 0; height: fit-content;
    max-height: calc(100vh - 40px); overflow-y: auto;
    margin: auto;
    box-shadow: 0 28px 60px -16px rgba(0,0,0,0.9);
  }
  dialog.confirm-modal::backdrop {
    background: rgba(3,3,6,0.72);
    backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
  }
  @media (max-width: 767px) {
    /* Bottom sheet: docked, full-width, grab handle, safe-area aware */
    dialog.confirm-modal {
      position: fixed; inset: auto 0 0 0; margin: 0;
      width: 100%; max-width: none;
      border-radius: var(--r2) var(--r2) 0 0; border-bottom: none;
      padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
    }
    dialog.confirm-modal::before {
      content: ''; display: block; width: 36px; height: 4px;
      border-radius: 999px; background: var(--border2); margin: 0 auto 14px;
    }
    /* Schedule popup: left-anchored to the mid-header gear button, so on
       phones its 300px width runs off the right edge. Viewport-relative
       full-width dropdown under the sticky header instead. max-height keeps
       long rule lists inside the viewport with internal scroll. top tucks
       3px over the header bottom like the accent panel (see schedDockPopup);
       the calc fallback docks the same way because backdrop-filter makes
       the header the containing block, so 100% == header height. */
    .sched-popup {
      position: fixed; left: 12px; right: 12px; top: calc(100% - 3px);
      width: auto; max-width: none;
      max-height: calc(100vh - 140px); overflow-y: auto;
    }
  }
  .confirm-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
  .confirm-body { font-size: 12.5px; color: var(--dim); line-height: 1.5; margin-bottom: 18px; }
  .confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
  .confirm-actions button { padding: 8px 14px; font-size: 12.5px; }

  /* ── UNDO TOAST (R1 minimal inline widget; R7's S13 toast system absorbs it) ── */
  .toast-wrap {
    position: fixed; left: 50%; transform: translateX(-50%); bottom: 24px;
    display: none; align-items: center; gap: 14px;
    background: var(--surface3); border: 1px solid var(--border2); border-radius: var(--r);
    padding: 10px var(--s4); z-index: 500;
    font-size: 12.5px; color: var(--text);
    box-shadow: 0 12px 32px -8px rgba(0,0,0,0.7);
  }
  .toast-wrap.visible { display: flex; }
  .toast-undo {
    background: transparent; border: 0; padding: 2px 4px;
    color: var(--accent); font-weight: 600; cursor: pointer;
  }
  .toast-undo:hover { filter: brightness(1.15); }

  /* ── RESPONSIVE ── */
  @media (max-width: 900px) { main { padding: 20px; } }
  @media (min-width: 561px) {
    .card-head { align-items: center; }
  }
  @media (max-width: 640px) {
    header { padding: 10px 14px; }
    .header-title { font-size: 13px; }
    .header-actions { gap: 6px; }
    button.btn-save { padding: 6px 11px; font-size: 11px; }
    .btn-icon { padding: 6px 8px; }
    main { padding: 14px 12px 56px; }
    .create-form .field { flex-basis: 100%; }
    .create-form.inline .field-name { flex-basis: 100%; }
    .card-body .url-input { flex: 1 1 100%; }
    .body-actions { margin-left: auto; }
    .list-card { padding: 9px; margin-bottom: 8px; }
    .card-head { gap: 9px; }
    .toggle { width: 26px; height: 15px; }
    .toggle-slider::before { width: 9px; height: 9px; }
    .toggle input:checked + .toggle-slider::before { transform: translateX(11px); }
    .name-static { font-size: 12px; }
    .id-chip { display: none; }
    .icon-btn { width: 20px; height: 20px; }
    .icon-btn svg { width: 12px; height: 12px; }
    select { font-size: 10px; padding: 5px 24px 5px 6px; background-position: right 6px center; }
    .card-body .max-pages { font-size: 11px; padding: 5px 6px; }
    button.danger { padding: 5px 8px; font-size: 10px; }
    .accent-popup { right: -14px; width: 190px; padding: 12px; }
    .swatch { width: 24px; height: 24px; }
    .menu-popup { right: -14px; width: 180px; padding: 5px; }
    .menu-item { padding: 8px 9px; font-size: 12px; }

    /* ── TMDB tab (ported from old worker) ── */
    .preview-item:hover { transform: none; }
    .members-label { font-size: 10px; }
    .member-chip, .exclude-chip { font-size: 10.5px; padding: 3px 5px 3px 9px; max-width: 150px; }
    .member-chip-add, .exclude-chip-add { padding: 3px 10px; }
    .exclude-genre-select-inline { font-size: 10.5px; padding: 3px 6px; }
    .include-mode-row { gap: 7px; }
    .mode-toggle { width: 96px; height: 21px; }
    .mode-toggle-thumb { height: 15px; }
    .mode-toggle-btn { font-size: 9px; }
    .dim-mode-tag { font-size: 8.5px; padding: 1px 5px; }
    .preview-row { margin-top: 9px; padding-top: 9px; }
    .preview-item { flex: 0 0 60px; width: 60px; }
    .preview-item img, .preview-poster-placeholder { width: 60px; height: 90px; }
    .preview-item-title { font-size: 9.5px; }
    /* No hover on touch - keep TMDB links always visible */
    .preview-item-link { opacity: 1; width: 17px; height: 17px; top: 4px; right: 4px; }
    .preview-item-x { opacity: 1; width: 17px; height: 17px; top: 4px; left: 4px; }
    .preview-list-link { opacity: 1; width: 17px; height: 17px; }
    .preview-list-x { opacity: 1; width: 17px; height: 17px; }
    .inline-add-search button { flex: 0 0 auto; padding: 6px 10px; font-size: 11px; }
  }
  @media (max-width: 380px) {
    .right-col { gap: 6px; }
    .card-body .url-input { flex-basis: 100%; }
  }
</style>
</head>
<body>

<header>
  <div class="header-title-wrap">
    <h1 class="header-title" id="headerTitle">MDBList Scraper</h1>
    <div class="sched-popup-wrap">
      <button class="btn-icon" id="schedBtn" onclick="toggleSched()" title="Refresh schedule">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      </button>
      <div class="sched-popup" id="schedPopup"></div>
    </div>
  </div>
  <div class="header-actions">
    <button class="btn-save" id="saveBtn">Save</button>
    <button class="btn-icon" id="refreshBtn" onclick="openRefreshConfirm()" title="Refresh - regenerate all enabled lists">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
    </button>
    <div class="accent-popup-wrap">
      <button class="btn-icon" id="accentBtn" title="Accent colour">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
      </button>
      <div class="accent-popup" id="accentPopup">
        <div class="accent-popup-title">Accent Colour</div>
        <div class="swatch-row" id="swatchRow"></div>
        ${authOffNote}
      </div>
    </div>
    <div class="menu-popup-wrap">
      <button class="btn-icon" id="menuBtn" title="Menu">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
      </button>
      <div class="menu-popup" id="menuPopup">
        <button type="button" class="menu-item active" data-module="tvstats" onclick="activateModule('tvstats')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6" rx="1"/><rect x="12" y="8" width="3" height="10" rx="1"/><rect x="17" y="5" width="3" height="13" rx="1"/></svg>
          TS Scraper
        </button>
        <button type="button" class="menu-item" data-module="rt" onclick="activateModule('rt')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
          RT Scraper
        </button>
        <button type="button" class="menu-item" data-module="moctale" onclick="activateModule('moctale')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1"/><path d="M7 9h4v6H7z"/><path d="M13 9h4"/><path d="M13 12h4"/><path d="M13 15h4"/></svg>
          Moctale
        </button>
        <button type="button" class="menu-item" data-module="scraper" onclick="activateModule('scraper')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
          MDBList Scraper
        </button>
        <button type="button" class="menu-item" data-module="official" onclick="activateModule('official')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
          MDBList Official List
        </button>
        <button type="button" class="menu-item" data-module="simkl" onclick="activateModule('simkl')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.6-9.5-9A5.5 5.5 0 0 1 12 6.5 5.5 5.5 0 0 1 21.5 12c-2.5 4.4-9.5 9-9.5 9z"/></svg>
          Simkl List
        </button>
        <button type="button" class="menu-item" data-module="tmdb" onclick="activateModule('tmdb')">
          <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 18v3"/></svg>
          TMDB List
        </button>
      </div>
    </div>
  </div>
</header>

<main>
  <div id="status" aria-live="polite"></div>
  <div id="tabHost"></div>
</main>

<dialog class="confirm-modal" id="refreshConfirmDlg" aria-labelledby="refreshAllTitle" aria-describedby="refreshAllBody">
  <div class="confirm-title" id="refreshAllTitle">Refresh all lists?</div>
  <div class="confirm-body" id="refreshAllBody"></div>
  <div class="confirm-actions">
    <button class="secondary" autofocus onclick="closeRefreshConfirm()">Cancel</button>
    <button id="confirmRefreshBtn">Refresh all</button>
  </div>
</dialog>

<dialog class="confirm-modal" id="deleteConfirmDlg" aria-labelledby="deleteConfirmTitle" aria-describedby="deleteConfirmBody">
  <div class="confirm-title" id="deleteConfirmTitle">Delete this list?</div>
  <div class="confirm-body" id="deleteConfirmBody"></div>
  <div class="confirm-actions">
    <button class="secondary" autofocus onclick="closeDeleteConfirm()">Cancel</button>
    <button class="danger" id="confirmDeleteBtn">Delete list</button>
  </div>
</dialog>

<dialog class="confirm-modal" id="refreshOneDlg" aria-labelledby="refreshOneTitle" aria-describedby="refreshOneBody">
  <div class="confirm-title" id="refreshOneTitle">Refresh this list?</div>
  <div class="confirm-body" id="refreshOneBody"></div>
  <div class="confirm-actions">
    <button class="secondary" autofocus onclick="closeRefreshOneConfirm()">Cancel</button>
    <button id="confirmRefreshOneBtn">Refresh</button>
  </div>
</dialog>

<div class="toast-wrap" id="toastWrap" role="status">
  <span id="toastMsg"></span>
  <button type="button" class="toast-undo" id="toastUndo">Undo</button>
</div>

<dialog class="confirm-modal" id="officialPickDlg" aria-labelledby="officialPickTitle">
  <div class="confirm-title" id="officialPickTitle">Add Official List</div>
  <div class="confirm-body" id="officialPickBody">Loading the MDBList official catalog…</div>
  <div class="pick-list" id="officialPickList"></div>
  <div class="confirm-actions">
    <button type="button" class="secondary" autofocus onclick="closeOfficialPicker()">Close</button>
  </div>
</dialog>

<script>
const ORIGIN = ${JSON.stringify(origin).replace(/</g, "\\u003c")};
let state = ${initial};
if (!state.moctale) state.moctale = { lists: [] };

// ─── Scraper module state ───
let listNameEditIndex = -1;
let pendingDeleteIndex = -1;
let pendingRefreshIndex = -1;

function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ─── Accent colour (localStorage-persisted) ───
const ACCENT_COLORS = {
  '#fb923c': { name: 'Amber', dim: 0.10, glow: 0.18 },
  '#f59e0b': { name: 'Gold', dim: 0.10, glow: 0.18 },
  '#f43f5e': { name: 'Rose', dim: 0.10, glow: 0.18 },
  '#e63d64': { name: 'Magenta', dim: 0.10, glow: 0.18 },
  '#60a5fa': { name: 'Sky Blue', dim: 0.10, glow: 0.18 },
  '#38bdf8': { name: 'Ice Blue', dim: 0.10, glow: 0.18 },
  '#818cf8': { name: 'Indigo', dim: 0.10, glow: 0.18 },
  '#5550f7': { name: 'Violet', dim: 0.10, glow: 0.18 },
  '#06b6d4': { name: 'Cyan (default)', dim: 0.10, glow: 0.18 },
  '#19be81': { name: 'Emerald', dim: 0.10, glow: 0.18 },
  '#e2e8f0': { name: 'Pure White', dim: 0.08, glow: 0.14 },
  '#94a3b8': { name: 'Slate', dim: 0.08, glow: 0.14 },
};
const ACCENT_STORAGE_KEY = 'mylist_accent';

function hexToRgb(hex) {
  return parseInt(hex.slice(1,3), 16) + ',' + parseInt(hex.slice(3,5), 16) + ',' + parseInt(hex.slice(5,7), 16);
}

function applyAccent(hex) {
  if (!hex || !ACCENT_COLORS[hex]) hex = '#06b6d4';
  const { dim, glow } = ACCENT_COLORS[hex];
  const rgb = hexToRgb(hex);
  const root = document.documentElement;
  root.style.setProperty('--accent', hex);
  root.style.setProperty('--accent-dim', 'rgba(' + rgb + ',' + dim + ')');
  root.style.setProperty('--accent-glow', 'rgba(' + rgb + ',' + glow + ')');
  root.style.setProperty('--accent-soft', 'rgba(' + rgb + ',0.06)');
}

function selectAccent(hex) {
  document.querySelectorAll('.swatch').forEach(s => {
    const on = s.dataset.accent === hex;
    s.classList.toggle('selected', on);
    s.setAttribute('aria-checked', on ? 'true' : 'false');
    // roving tabindex: Tab lands on the selected dot; arrows take over inside
    s.tabIndex = on ? 0 : -1;
  });
  applyAccent(hex);
  try { localStorage.setItem(ACCENT_STORAGE_KEY, hex); } catch (e) {}
}

function initSwatches() {
  const row = document.getElementById('swatchRow');
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', 'Accent colour');
  let saved = '#06b6d4';
  try { saved = localStorage.getItem(ACCENT_STORAGE_KEY) || '#06b6d4'; } catch (e) {}
  row.innerHTML = Object.keys(ACCENT_COLORS).map(hex =>
    '<button type="button" role="radio" tabindex="' + (hex === saved ? '0' : '-1') + '" aria-checked="' + (hex === saved ? 'true' : 'false') + '" class="swatch' + (hex === saved ? ' selected' : '') + '" data-accent="' + hex + '" style="background:' + hex + '" aria-label="Accent colour: ' + ACCENT_COLORS[hex].name + '" onclick="selectAccent(\\\'' + hex + '\\\')"></button>'
  ).join('');
  applyAccent(saved);

  // Arrow-key grid navigation: focus moves, Space/Enter (native button
  // activation) commits. Column count derives from real layout so the
  // up/down step stays correct at every popup width.
  row.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const swatches = Array.from(row.querySelectorAll('.swatch'));
    const cur = swatches.indexOf(document.activeElement);
    if (cur < 0) return;
    const cols = swatches.filter(s => s.offsetTop === swatches[0].offsetTop).length;
    let next = cur;
    if (e.key === 'ArrowRight') next = Math.min(swatches.length - 1, cur + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (e.key === 'ArrowDown') next = Math.min(swatches.length - 1, cur + cols);
    else if (e.key === 'ArrowUp') next = Math.max(0, cur - cols);
    else if (e.key === 'Home') next = 0;
    else next = swatches.length - 1;
    e.preventDefault();
    swatches[next].focus();
  });
}

function toggleAccentPopup() { document.getElementById('accentPopup').classList.toggle('visible'); }

// ─── Refresh schedule dropdown (Clock timetable, per module) ───
// Accent-popup pattern: clock button beside the page title toggles a
// floating panel; content follows the active module. Edits land in
// state.schedules, so the normal dirty-gated Save persists them; the
// server re-arms the Clock on save. Storage is UTC HH:MM - every time
// shown with its IST twin (UTC +5:30).
  var SCHED_KEY = { scraper: 'scrape', tvstats: 'tvstats', rt: 'rt', moctale: 'moctale', official: 'official', simkl: 'simkl', tmdb: 'tmdb' };
  var SCHED_NAMES = { scraper: 'MDBList Scraper', tvstats: 'Television Stats', rt: 'RT Scraper', moctale: 'Moctale', official: 'MDBList Official', simkl: 'Simkl', tmdb: 'TMDB Discover' };

function schedEntry() {
  if (!state.schedules || typeof state.schedules !== 'object') state.schedules = defaultSchedules();
  var key = SCHED_KEY[activeModule];
  if (!state.schedules[key]) state.schedules = defaultSchedules();
  // Owner decision: the clock is always on - there is no pause switch.
  // Forced here so no client path can persist a paused timetable.
  state.schedules[key].enabled = true;
  return state.schedules[key];
}
// Client mirror of the server defaults (src/schedule.js) - only used when
// the server sent no schedules key at all; the server normalizes on read.
function defaultSchedules() {
  var d = function (times) { return { enabled: true, times: times, rules: [{ kind: 'daily', times: times.slice() }] }; };
  return {
    scrape: d(['00:00', '12:00']),
    tvstats: d(['00:00']),
    official: d(['00:00', '12:00']),
    simkl: d(['00:00', '12:00']),
    tmdb: d(['00:00']),
  };
}
function schedIsOpen() {
  var p = document.getElementById('schedPopup');
  return !!(p && p.classList.contains('visible'));
}
function toggleSched() {
  var p = document.getElementById('schedPopup');
  var open = !p.classList.contains('visible');
  // One dropdown at a time - opening this closes accent + menu.
  document.getElementById('accentPopup').classList.remove('visible');
  document.getElementById('menuPopup').classList.remove('visible');
  p.classList.toggle('visible', open);
  if (open) renderSchedPopup();
  schedDockPopup();
}
// Measured anchor: tuck the phone panel 3px over the header's real bottom
// edge - the same "stuck to header" landing the accent panel has (measured
// equal in headless Chrome). rect.bottom tracks wraps, font scaling, mobile
// padding and button sizes. Runs on open and on viewport changes while open;
// the CSS calc(100% - 3px) fallback docks the same way. Inline style is
// cleared off-phone so desktop keeps its CSS positioning.
function schedDockPopup() {
  var p = document.getElementById('schedPopup');
  if (!p) return;
  if (window.innerWidth <= 767 && p.classList.contains('visible')) {
    var h = document.querySelector('header');
    if (h) p.style.top = (h.getBoundingClientRect().bottom - 3) + 'px';
  } else {
    p.style.top = '';
  }
}
window.addEventListener('resize', function () { schedDockPopup(); });
window.addEventListener('orientationchange', function () { schedDockPopup(); });
function schedValidTime(v) {
  if (typeof v !== 'string' || v.length !== 5 || v.charAt(2) !== ':') return false;
  var h = Number(v.slice(0, 2)), m = Number(v.slice(3, 5));
  return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h < 24 && m >= 0 && m < 60;
}
function schedValidDate(v) {
  if (typeof v !== 'string' || v.length !== 10 || v.charAt(4) !== '-' || v.charAt(7) !== '-') return false;
  var Y = Number(v.slice(0, 4)), M = Number(v.slice(5, 7)), D = Number(v.slice(8, 10));
  if (!Number.isInteger(Y) || !Number.isInteger(M) || !Number.isInteger(D)) return false;
  if (M < 1 || M > 12 || D < 1 || D > 31) return false;
  var c = new Date(Date.UTC(Y, M - 1, D));
  return c.getUTCFullYear() === Y && c.getUTCMonth() === M - 1 && c.getUTCDate() === D;
}
function schedPad(n) { return (n < 10 ? '0' : '') + n; }
// 24h HH:MM -> 12h "5:30 PM". No regex (template-literal file).
function schedTo12(hhmm) {
  var h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3, 5);
  var ap = h < 12 ? 'AM' : 'PM';
  var h12 = h % 12;
  if (h12 === 0) h12 = 12;
  return h12 + ':' + m + ' ' + ap;
}
// Stored UTC HH:MM -> IST display twin, 12h. IST has no DST so +5:30 never
// shifts. Everything the operator sees and types is IST; UTC never surfaces.
function schedIST(hhmm) {
  var t = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + 330;
  var plus = '';
  if (t >= 1440) { t -= 1440; plus = ' +1 day'; }
  return schedTo12(schedPad(Math.floor(t / 60)) + ':' + schedPad(t % 60)) + ' IST' + plus;
}
// IST wall time for <input type="time"> (24h value): what the operator
// types is IST; conversion back to UTC happens on change/add.
function schedISTValue(hhmmUTC) {
  var t = Number(hhmmUTC.slice(0, 2)) * 60 + Number(hhmmUTC.slice(3, 5)) + 330;
  if (t >= 1440) t -= 1440;
  return schedPad(Math.floor(t / 60)) + ':' + schedPad(t % 60);
}
// Typed IST HH:MM -> UTC HH:MM for storage. Null when invalid.
function istToUTC(hhmmIST) {
  if (!schedValidTime(hhmmIST)) return null;
  var t = Number(hhmmIST.slice(0, 2)) * 60 + Number(hhmmIST.slice(3, 5)) - 330;
  t = ((t % 1440) + 1440) % 1440;
  return schedPad(Math.floor(t / 60)) + ':' + schedPad(t % 60);
}
// Stored UTC date+time -> IST wall pair for the N-day inputs.
function schedISTDateTime(refUTC, atUTC) {
  var p = String(refUTC || '').split('-');
  var ms = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) +
    (Number(String(atUTC || '00:00').slice(0, 2)) * 60 + Number(String(atUTC || '00:00').slice(3, 5))) * 60000 +
    330 * 60000;
  var d = new Date(ms);
  return {
    date: d.getUTCFullYear() + '-' + schedPad(d.getUTCMonth() + 1) + '-' + schedPad(d.getUTCDate()),
    time: schedPad(d.getUTCHours()) + ':' + schedPad(d.getUTCMinutes()),
  };
}
// Typed IST date+time -> UTC pair for storage. Assumes validated inputs.
function istDateTimeToUTC(dateIST, timeIST) {
  var p = dateIST.split('-');
  var ms = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) +
    (Number(timeIST.slice(0, 2)) * 60 + Number(timeIST.slice(3, 5))) * 60000 - 330 * 60000;
  var d = new Date(ms);
  return {
    ref: d.getUTCFullYear() + '-' + schedPad(d.getUTCMonth() + 1) + '-' + schedPad(d.getUTCDate()),
    at: schedPad(d.getUTCHours()) + ':' + schedPad(d.getUTCMinutes()),
  };
}
function schedTodayUTC() {
  var now = new Date();
  return now.getUTCFullYear() + '-' + schedPad(now.getUTCMonth() + 1) + '-' + schedPad(now.getUTCDate());
}
var SCHED_WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fmtNextIST(ms) {
  var d = new Date(ms + 330 * 60000);
  return SCHED_WD[d.getUTCDay()] + ' ' + schedTo12(schedPad(d.getUTCHours()) + ':' + schedPad(d.getUTCMinutes())) + ' IST';
}
function renderSchedPopup() {
  var host = document.getElementById('schedPopup');
  var S = schedEntry();
  var rules = Array.isArray(S.rules) ? S.rules : [];
  var html = '<div class="sched-pop-head"><span class="sched-pop-title">Refresh schedule</span></div>' +
    '<div class="sched-pop-mod">' + SCHED_NAMES[activeModule] + '</div>' +
    '<div class="sched-next" id="schedNext">Next fire: loading…</div>';
  rules.forEach(function (r, ri) {
    html += schedRuleRow(r, ri);
  });
  if (rules.length < 4) {
    html += '<div class="sched-add-row"><select id="schedKindSel">' +
      '<option value="daily">At specific times</option>' +
      '<option value="interval">Every N hours</option>' +
      '<option value="everyNDays">Every N days</option>' +
      '</select><button type="button" class="btn-icon" onclick="schedAddRule()" title="Add rule" aria-label="Add rule" style="font-size:15px;line-height:1;">+</button></div>';
  }
  html += '<div class="sched-note">All times shown and entered in IST.</div>';
  host.innerHTML = html;
  loadSchedNext();
}
function schedRuleRow(r, ri) {
  var head = '<div class="sched-rule-head"><span class="sched-rule-kind">' +
    (r.kind === 'interval' ? 'Every N hours' : r.kind === 'everyNDays' ? 'Every N days' : 'At specific times') +
    '</span><button type="button" class="chip-remove" onclick="schedDelRule(' + ri + ')" title="Remove rule" aria-label="Remove rule">×</button></div>';
  var body = '';
  if (r.kind === 'interval') {
    body = '<div class="sched-row">Every <input type="number" min="1" max="24" value="' + Number(r.everyHours || 6) + '" onchange="schedRuleField(' + ri + ', \\\'everyHours\\\', this.value)"> hours, starting ' +
      '<input type="time" value="' + escapeAttr(schedISTValue(r.anchor || '00:00')) + '" onchange="schedRuleField(' + ri + ', \\\'anchor\\\', this.value)"></div>';
  } else if (r.kind === 'everyNDays') {
    var ist = schedISTDateTime(schedValidDate(r.ref) ? r.ref : schedTodayUTC(), r.at || '00:00');
    body = '<div class="sched-row">Every <input type="number" min="1" max="30" value="' + Number(r.everyDays || 2) + '" onchange="schedRuleField(' + ri + ', \\\'everyDays\\\', this.value)"> days at ' +
      '<input type="time" id="schedNTime' + ri + '" value="' + escapeAttr(ist.time) + '" onchange="schedRuleField(' + ri + ', \\\'at\\\', this.value)">' +
      '<span>starting</span><input type="date" id="schedNDate' + ri + '" value="' + escapeAttr(ist.date) + '" onchange="schedRuleField(' + ri + ', \\\'ref\\\', this.value)"></div>';
  } else {
    var times = Array.isArray(r.times) ? r.times : [];
    var chips = times.map(function (t) {
      return '<span class="member-chip"><span>' + schedIST(t) + '</span>' +
        '<button type="button" class="chip-remove" onclick="schedDelTime(' + ri + ', \\\'' + escapeAttr(t) + '\\\')" title="Remove" aria-label="Remove time">×</button></span>';
    }).join('');
    body = '<div class="sched-row"><span class="sched-chips">' + (chips || '<span class="sched-ist">No times yet</span>') + '</span>';
    if (times.length < 4) {
      body += '<input type="time" id="schedTimeInput' + ri + '"><button type="button" class="btn-icon" onclick="schedAddTime(' + ri + ')" title="Add time" aria-label="Add time" style="font-size:15px;line-height:1;">+</button>';
    } else {
      body += '<span class="sched-ist">Max 4 times</span>';
    }
    body += '</div>';
  }
  return '<div class="sched-rule">' + head + body + '</div>';
}
function schedAddTime(ri) {
  var input = document.getElementById('schedTimeInput' + ri);
  var v = input ? input.value : '';
  var utc = istToUTC(v);
  if (!utc) { setStatus('Enter a valid time.', 'error'); return; }
  var r = schedEntry().rules[ri];
  if (!r || r.kind !== 'daily') return;
  if (r.times.indexOf(utc) === -1 && r.times.length < 4) r.times.push(utc);
  r.times.sort();
  renderSchedPopup();
  refreshDirtyUI();
  var added = document.getElementById('schedTimeInput' + ri);
  if (added) added.focus();
}
function schedDelTime(ri, t) {
  var r = schedEntry().rules[ri];
  if (!r || !Array.isArray(r.times)) return;
  r.times = r.times.filter(function (x) { return x !== t; });
  renderSchedPopup();
  refreshDirtyUI();
}
function schedRuleField(ri, field, value) {
  var r = schedEntry().rules[ri];
  if (!r) return;
  // Field edits update state in place - no full re-render, so focus never
  // jumps and the popup never flickers. Times are typed in IST and stored
  // as UTC; the N-day pair converts date+time together.
  if (field === 'everyHours') {
    var h = Math.floor(Number(value));
    if (!Number.isFinite(h) || h < 1 || h > 24) { setStatus('Hours must be 1 to 24.', 'error'); renderSchedPopup(); return; }
    r.everyHours = h;
  } else if (field === 'everyDays') {
    var d = Math.floor(Number(value));
    if (!Number.isFinite(d) || d < 1 || d > 30) { setStatus('Days must be 1 to 30.', 'error'); renderSchedPopup(); return; }
    r.everyDays = d;
  } else if (field === 'anchor') {
    var au = istToUTC(value);
    if (!au) { setStatus('Enter a valid time.', 'error'); renderSchedPopup(); return; }
    r.anchor = au;
  } else if (field === 'at' || field === 'ref') {
    var tInp = document.getElementById('schedNTime' + ri);
    var dInp = document.getElementById('schedNDate' + ri);
    var tv = tInp ? tInp.value : '', dv = dInp ? dInp.value : '';
    if (!schedValidTime(tv) || !schedValidDate(dv)) { setStatus('Enter a valid time and date.', 'error'); renderSchedPopup(); return; }
    var conv = istDateTimeToUTC(dv, tv);
    r.at = conv.at;
    r.ref = conv.ref;
  }
  refreshDirtyUI();
  loadSchedNext();
}
function schedAddRule() {
  var sel = document.getElementById('schedKindSel');
  var kind = sel ? sel.value : 'daily';
  var S = schedEntry();
  if (S.rules.length >= 4) return;
  if (kind === 'interval') S.rules.push({ kind: 'interval', everyHours: 6, anchor: '00:00' });
  else if (kind === 'everyNDays') {
    var now = new Date();
    var ref = now.getUTCFullYear() + '-' + schedPad(now.getUTCMonth() + 1) + '-' + schedPad(now.getUTCDate());
    S.rules.push({ kind: 'everyNDays', everyDays: 2, at: '00:00', ref: ref });
  } else S.rules.push({ kind: 'daily', times: [] });
  renderSchedPopup();
  refreshDirtyUI();
}
function schedDelRule(ri) {
  schedEntry().rules.splice(ri, 1);
  renderSchedPopup();
  refreshDirtyUI();
}
async function loadSchedNext() {
  var el = document.getElementById('schedNext');
  if (!el) return;
  // The line reflects the SAVED timetable (server KV) - flag it whenever
  // the page holds unsaved schedule edits so the value is never mistaken
  // for the edited one. Save refreshes the line via the saveAll hook.
  var stale = '';
  try { if (isDirty()) stale = ' <span class="sched-ist">(unsaved changes - Save to update)</span>'; } catch (e) {}
  try {
    var res = await fetch(ORIGIN + '/clock-next?module=' + SCHED_KEY[activeModule]);
    var data = await res.json();
    if (!data.next) { el.innerHTML = 'Next fire: <b>nothing scheduled</b>' + stale; return; }
    var line = 'Next fire: <b>' + fmtNextIST(data.next.atMs) + '</b>';
    if (Array.isArray(data.upcoming) && data.upcoming.length > 1) {
      var rest = data.upcoming.slice(1).map(function (u) { return fmtNextIST(u.atMs); }).join(', ');
      line += ' <span class="sched-ist">· then ' + rest + '</span>';
    }
    el.innerHTML = line + stale;
  } catch (e) {
    el.innerHTML = 'Next fire: could not load';
  }
}
function setStatus(msg, kind) {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = kind || '';
}

// QW9: translate known raw infra errors into plain sentences. Unknown
// errors pass through untouched - never hide an unexpected failure.
// new RegExp (not a /.../ literal): this code lives inside a template
// literal, and backslash-escaped slashes would be eaten before reaching
// the browser.
const ERROR_MAP = [
  [new RegExp('GH_TOKEN/GH_REPO/GH_WORKFLOW not configured', 'i'),
    'GitHub is not connected - set the GH_TOKEN secret on the worker first.'],
];
function humanizeError(msg) {
  for (const [re, friendly] of ERROR_MAP) if (re.test(msg)) return msg.replace(re, friendly);
  return msg;
}

// ─── Menu ───
function toggleMenu() { document.getElementById('menuPopup').classList.toggle('visible'); }
let activeModule = 'tvstats';
const MODULE_KEY = 'mylist_active_module';
function activateModule(m) {
  document.getElementById('menuPopup').classList.remove('visible');
  // F17: an unknown module (e.g. a tainted localStorage value from an old
  // session) is a silent no-op - silence beats a wrong "coming soon"
  // message for a state that can't occur through the UI.
  if (m !== 'scraper' && m !== 'tvstats' && m !== 'rt' && m !== 'moctale' && m !== 'official' && m !== 'simkl' && m !== 'tmdb') { return; }
  // UI-F1: cancel any open rename BEFORE the module flips. saveName() reads
  // the *current* module's lists at save time; committing during a tab
  // switch would land the typed text on the new tab's same-index list
  // (verified live: scraper text ended up on the first official list).
  // Cancelling discards the half-typed edit - switching context abandons
  // an in-progress rename, matching expectation.
  if (listNameEditIndex >= 0) {
    listNameEditIndex = -1;
    setStatus('Rename discarded (you switched tabs)', 'error');
  }
  activeModule = m;
  try { localStorage.setItem(MODULE_KEY, m); } catch (e) {}
  document.querySelectorAll('.menu-item').forEach(i => i.classList.toggle('active', i.dataset.module === m));
  if (m === 'scraper') renderScraper();  else if (m === 'tvstats') renderTvstats();
  else if (m === 'rt') renderRt();
  else if (m === 'moctale') renderMoctale();
  else if (m === 'official') renderOfficial();
  else if (m === 'tmdb') renderTmdb();
  else renderSimkl();
  if (schedIsOpen()) renderSchedPopup();
}
document.addEventListener('click', (e) => {
  const popup = document.getElementById('menuPopup');
  if (popup.classList.contains('visible') && !document.getElementById('menuBtn').contains(e.target) && !popup.contains(e.target)) {
    popup.classList.remove('visible');
  }
  const accentPopup = document.getElementById('accentPopup');
  const accentWrap = e.target.closest('.accent-popup-wrap');
  if (accentPopup.classList.contains('visible') && !accentWrap) {
    accentPopup.classList.remove('visible');
  }
  const schedPopup = document.getElementById('schedPopup');
  if (schedPopup && schedPopup.classList.contains('visible') && !e.target.closest('.sched-popup-wrap')) {
    // A click that re-rendered the popup mid-dispatch (add/remove rule or
    // time) detaches its own target - that is an inside click, not an
    // outside one. Only a still-attached outsider closes the popup.
    if (e.target.isConnected) schedPopup.classList.remove('visible');
  }
});

// ─── Scraper tab ───
function renderScraper() {
  const host = document.getElementById('tabHost');
  const lists = state.scraper.lists;
  const cards = lists.map((l, i) => {
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="card-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleList(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.id) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<input class="url-input" value="' + escapeAttr(l.url) + '" onchange="updateList(' + i + ', \\\'url\\\', this.value)" placeholder="https://mdblist.com/movies/…" spellcheck="false">' +
        '<select onchange="updateList(' + i + ', \\\'type\\\', this.value)">' +
          '<option value="movie"' + (l.type === 'movie' ? ' selected' : '') + '>Movie</option>' +
          '<option value="series"' + (l.type === 'series' ? ' selected' : '') + '>Series</option>' +
        '</select>' +
        '<label class="pages-field">Pages' +
          '<input class="max-pages" type="number" min="1" max="50" value="' + l.maxPages + '" onchange="updateList(' + i + ', \\\'maxPages\\\', this.value)">' +
        '</label>' +
        '<span class="body-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this list" aria-label="Refresh this list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      '<div class="card-error" id="cardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  const emptyHint = lists.length ? '' : '<div class="empty">No scraper lists yet - add your first below.</div>';
  const trigger = lists.length
    ? '<button class="btn-create-list" id="createListBtn" onclick="showCreateRow()">' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
      'Add List</button>'
    : '';
  const createOpen = lists.length ? ' style="display:none"' : ' style="display:flex"';
  const createSlot =
    '<div class="create-slot">' + trigger +
      '<div class="create-form" id="createListRow"' + createOpen + '>' +
        '<label class="field"><span class="field-label">Name</span><input class="name-input" id="createNameInput" placeholder="Name - e.g. Latest Movie" spellcheck="false"></label>' +
        '<label class="field"><span class="field-label">URL</span><input class="url-input" id="createUrlInput" placeholder="https://mdblist.com/movies/…" spellcheck="false"></label>' +
        '<select id="createTypeSelect"><option value="movie">Movie</option><option value="series">Series</option></select>' +
        '<label class="pages-field">Pages<input class="max-pages" id="createPagesInput" type="number" min="1" max="50" value="3"></label>' +
        '<span class="body-actions"><button onclick="confirmCreateList()">Add</button><button type="button" class="secondary" onclick="hideCreateRow()">Cancel</button></span>' +
      '</div>' +
    '</div>';

  document.getElementById('headerTitle').textContent = 'MDBList Scraper';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';

  host.innerHTML = toolbar + cards + emptyHint + createSlot;
  applyDisabledState();
  if (listNameEditIndex >= 0 && listNameEditIndex < lists.length) {
    const el = document.getElementById('nameInput-' + listNameEditIndex);
    if (el) { el.focus(); el.select(); }
  }
}

function updateList(i, key, value) {
  const l = state.scraper.lists[i];
  if (!l) return;
  if (key === 'maxPages') {
    const n = parseInt(value, 10);
    l.maxPages = Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : 3;
    // UI-F12: write the clamped value straight back - the field previously
    // kept displaying what you typed (999) while state held 50, until the
    // next re-render made it honest.
    const f = document.querySelector('#card-' + i + ' .max-pages');
    if (f) f.value = l.maxPages;
  } else {
    // S4: closing the post-create URL-edit path for duplicate URLs.
    if (key === \'url\' && state.scraper.lists.some((other, j) => j !== i && other.url === value)) {
      setStatus('That listing URL is already added.', 'error');
      // UI-F13: snap the field back to the list's real URL - the rejected
      // duplicate previously stayed on screen looking like it was accepted.
      const f = document.querySelector('#card-' + i + ' .url-input');
      if (f) f.value = l.url;
      return; // don't commit the duplicate
    }
    l[key] = value;
  }
}

function toggleList(i) {
  const l = state.scraper.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10: toggling a card off closes its open rename - the input
  // otherwise survives the disable looking editable on a locked card.
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderScraper();
}

// Inline rename: name only touches the manifest (built live from
// config), never the data file - so renaming must NOT trigger a regen.
// Shared by scraper, official + simkl cards. The pencil sits in a name-wrap
// so it hugs the name text instead of stretching to the card's right edge.
function moduleLists() {
  return activeModule === 'simkl' ? state.simkl.lists
    : activeModule === 'official' ? state.official.lists
    : activeModule === 'tmdb' ? state.tmdb.lists
    : activeModule === 'tvstats' ? state.tvstats.lists
    : activeModule === 'rt' ? state.rt.lists
    : activeModule === 'moctale' ? state.moctale.lists
    : state.scraper.lists;
}
// A45: a disabled list no longer fades via opacity (that failed contrast).
// Instead every control except its enable toggle is genuinely disabled -
// inputs can't be edited, buttons can't be clicked, text stays readable.
function applyDisabledState() {
  document.querySelectorAll('.list-card.disabled').forEach(card => {
    // The fold chevron stays live on disabled cards (same category as the
    // enable toggle excluded below): folding is view-state, and collapsing
    // is the only way to shrink a disabled TMDB card for inspection.
    card.querySelectorAll('input:not(.toggle input), select, button:not(.fold-btn)').forEach(el => { el.disabled = true; });
    // Owner: spans faking buttons (the AND/OR dim-mode pills) can't carry the
    // disabled attribute - a disabled card left them clickable (state changed
    // while everything else was locked). Neutralize them explicitly. The
    // TMDB name span is exempt: folding is a view control and stays live on
    // disabled cards (same as the chevron), per owner decision.
    card.querySelectorAll('span[onclick]:not(.tcard-name)').forEach(el => {
      el.style.pointerEvents = 'none';
      el.setAttribute('aria-disabled', 'true');
      el.tabIndex = -1;
    });
  });
  // Every renderer path funnels through here - keep the Save button honest.
  refreshDirtyUI();
}
function nameEditBlock(i, l, extraHtml) {
  const editing = listNameEditIndex === i;
  return '<div class="name-wrap">' +
    (editing
      ? '<input class="name-edit" id="nameInput-' + i + '" value="' + escapeAttr(l.name) + '" onkeydown="if(event.key===\\\'Enter\\\')saveName(' + i + ');if(event.key===\\\'Escape\\\')cancelName(' + i + ')" onblur="saveName(' + i + ')">'
      : '<span class="name-static' + (activeModule === 'tmdb' ? ' tcard-name' : '') + '" title="' + escapeAttr(l.name) + '" aria-label="' + escapeAttr(l.name) + '"' + (activeModule === 'tmdb' ? ' onclick="toggleTmdbFold(' + i + ')"' : '') + '>' + escapeAttr(l.name) + '</span>') +
    '<button type="button" class="icon-btn name-rename" onclick="startNameEdit(' + i + ')" title="Rename" aria-label="Rename list">' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg>' +
    '</button>' +
    // The preview-eye only makes sense on TMDB cards: toggleTmdbPreview
    // indexes state.tmdb.lists, so rendering it on scraper/official/simkl
    // cards made the button either a silent no-op or (worse) hijack the
    // page to the TMDB tab by toggling an unrelated same-index list.
    (activeModule === 'tmdb'
      ? '<button type="button" class="icon-btn' + (l.previewOpen ? ' tmdb-eye-active' : '') + '" onclick="toggleTmdbPreview(' + i + ')" title="Preview results" aria-label="Preview results"' + (l.previewOpen ? ' aria-pressed="true"' : '') + '>' +
        '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z"/><circle cx="12" cy="12" r="3"/></svg>' +
      '</button>'
      : '') +
  '</div>';
}

function startNameEdit(i) {
  if (listNameEditIndex === i) { cancelName(i); return; }
  listNameEditIndex = i; rerenderActive();
}
function saveName(i) {
  if (listNameEditIndex !== i) return;
  const lists = moduleLists();
  const el = document.getElementById('nameInput-' + i);
  // lists[i] guard: switching modules with a rename still open fires blur
  // after the swap - the index may not exist (or exist) in the NEW module.
  if (el && el.value.trim() && lists[i]) {
    const newName = el.value.trim().toLowerCase();
    // Duplicate guard mirrors create. TMDB allows the same name across
    // media types (catalog id embeds type); other modules are name-only.
    const clash = lists.some((l, j) =>
      j !== i && l.name.toLowerCase() === newName &&
      (activeModule !== 'tmdb' || l.mediaType === lists[i].mediaType));
    if (clash) { setStatus('A list with that name already exists.', 'error'); return; }
    lists[i].name = el.value.trim();
  }
  listNameEditIndex = -1;
  rerenderActive();
}
function cancelName(i) { listNameEditIndex = -1; rerenderActive(); }
function rerenderActive() { if (activeModule === 'simkl') renderSimkl(); else if (activeModule === 'official') renderOfficial(); else if (activeModule === 'tmdb') renderTmdb(); else if (activeModule === 'tvstats') renderTvstats(); else if (activeModule === 'rt') renderRt(); else if (activeModule === 'moctale') renderMoctale(); else renderScraper(); }

// Clicking anywhere outside the open rename input commits it. Native blur
// only fires when focus moves to another focusable element, so a click on
// empty card padding leaves the input focused - this listener covers that.
//
// IMPORTANT: bail out if the click landed on the same card's rename UI
// (input or its pencil button). Without this guard, capture-phase
// pointerdown commits the rename AND tears down the DOM (rerender swaps
// innerHTML) before the click handler runs - the target element is gone,
// the click never reaches it. Every sibling control (toggle, URL, refresh,
// delete) on the open-rename card required two clicks to use.
document.addEventListener('pointerdown', (e) => {
  if (listNameEditIndex < 0) return;
  const wrap = document.querySelector('#card-' + listNameEditIndex + ' .name-wrap, #ocard-' + listNameEditIndex + ' .name-wrap, #socard-' + listNameEditIndex + ' .name-wrap, #moctcard-' + listNameEditIndex + ' .name-wrap');
  if (wrap && wrap.contains(e.target)) return;
  const el = document.getElementById('nameInput-' + listNameEditIndex);
  if (el && !el.contains(e.target)) saveName(listNameEditIndex);
}, true);

function showCreateRow() {
  const btn = document.getElementById('createListBtn');
  const row = document.getElementById('createListRow');
  if (!btn || !row) return;
  btn.style.display = 'none';
  row.style.display = 'flex';
  document.getElementById('createNameInput').focus();
}
function hideCreateRow() {
  const btn = document.getElementById('createListBtn');
  const row = document.getElementById('createListRow');
  if (!btn || !row) return;
  btn.style.display = '';
  row.style.display = 'none';
}
async function confirmCreateList() {
  const name = document.getElementById('createNameInput').value.trim();
  const url = document.getElementById('createUrlInput').value.trim();
  const type = document.getElementById('createTypeSelect').value;
  if (!name) { setStatus('List needs a name.', 'error'); return; }
  if (!url) { setStatus('Paste an mdblist.com listing URL.', 'error'); return; }
  const expectedPath = type === 'series' ? '/shows/' : '/movies/';
  if (!url.includes(expectedPath)) {
    setStatus('URL must be an mdblist.com listing page (' + expectedPath + ').', 'error');
    return;
  }
  if (state.scraper.lists.some(l => l.name.toLowerCase() === name.toLowerCase())) {
    setStatus('A list with that name already exists.', 'error');
    return;
  }
  // S4: same URL into two lists = duplicate catalog id + last-writer-wins data
  // file. Block at the only place users can create lists.
  if (state.scraper.lists.some(l => l.url === url)) {
    setStatus('That listing URL is already added.', 'error');
    return;
  }
  const id = await randomId(url);
  const pagesInput = document.getElementById('createPagesInput');
  const n = pagesInput ? parseInt(pagesInput.value, 10) : NaN;
  const maxPages = Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : 3;
  state.scraper.lists.push({ id, name, url, type, maxPages, enabled: true });
  hideCreateRow();
  renderScraper();
  setStatus('List added. Press Save to keep it.', 'ok');
}

// ─── RT module tab ───
// Same card layout as the scraper tab: enable toggle, rename, id chip,
// chart URL, operator-chosen type select (Movie/Series - never derived),
// Items input (1-200, default 100) instead of Pages, per-list refresh +
// delete.
function renderRt() {
  const host = document.getElementById('tabHost');
  const lists = state.rt.lists;
  const cards = lists.map((l, i) => {
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="rtcard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleRt(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.id) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<input class="url-input" value="' + escapeAttr(l.url) + '" onchange="updateRt(' + i + ', \\\'url\\\', this.value)" placeholder="https://www.rottentomatoes.com/browse/movies_at_home/sort:popular" spellcheck="false">' +
        '<select onchange="updateRt(' + i + ', \\\'type\\\', this.value)">' +
          '<option value="movie"' + (l.type === 'movie' ? ' selected' : '') + '>Movie</option>' +
          '<option value="series"' + (l.type === 'series' ? ' selected' : '') + '>Series</option>' +
        '</select>' +
        '<label class="pages-field">Items' +
          '<input class="max-pages" type="number" min="1" max="200" value="' + l.maxItems + '" onchange="updateRt(' + i + ', \\\'maxItems\\\', this.value)">' +
        '</label>' +
        '<span class="body-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this list" aria-label="Refresh this list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      '<div class="card-error" id="rtcardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  const emptyHint = lists.length ? '' : '<div class="empty">No RT lists yet - add your first below.</div>';
  const trigger = lists.length
    ? '<button class="btn-create-list" id="createRtListBtn" onclick="showCreateRtRow()">' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
      'Add List</button>'
    : '';
  const createOpen = lists.length ? ' style="display:none"' : ' style="display:flex"';
  const createSlot =
    '<div class="create-slot">' + trigger +
      '<div class="create-form" id="createRtListRow"' + createOpen + '>' +
        '<label class="field"><span class="field-label">Name</span><input class="name-input" id="createRtNameInput" placeholder="Name - e.g. RT Popular Movies" spellcheck="false"></label>' +
        '<label class="field"><span class="field-label">Chart URL</span><input class="url-input" id="createRtUrlInput" placeholder="https://www.rottentomatoes.com/browse/movies_at_home/sort:popular" spellcheck="false"></label>' +
        '<select id="createRtTypeSelect"><option value="movie">Movie</option><option value="series">Series</option></select>' +
        '<label class="pages-field">Items<input class="max-pages" id="createRtItemsInput" type="number" min="1" max="200" value="100"></label>' +
        '<span class="body-actions"><button onclick="confirmCreateRt()">Add</button><button type="button" class="secondary" onclick="hideCreateRtRow()">Cancel</button></span>' +
      '</div>' +
    '</div>';

  document.getElementById('headerTitle').textContent = 'RT Scraper';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';

  host.innerHTML = toolbar + cards + emptyHint + createSlot;
  applyDisabledState();
  if (listNameEditIndex >= 0 && listNameEditIndex < lists.length) {
    const el = document.getElementById('nameInput-' + listNameEditIndex);
    if (el) { el.focus(); el.select(); }
  }
}

function updateRt(i, key, value) {
  const l = state.rt.lists[i];
  if (!l) return;
  if (key === \'maxItems\') {
    const n = parseInt(value, 10);
    l.maxItems = Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100;
    // UI-F12 (mirrored from updateList): write the clamped value straight
    // back so the field never displays a rejected number.
    const f = document.querySelector('#rtcard-' + i + ' .max-pages');
    if (f) f.value = l.maxItems;
  } else if (key === \'url\') {
    // S4 (mirrored from updateList): same chart URL into two lists =
    // duplicate catalog id. Block, snap the field back.
    if (state.rt.lists.some((other, j) => j !== i && other.url === value)) {
      setStatus('That chart URL is already added.', 'error');
      const f = document.querySelector('#rtcard-' + i + ' .url-input');
      if (f) f.value = l.url;
      return;
    }
    if (!rtUrlOk(value)) {
      setStatus('URL must be a rottentomatoes.com browse chart (https://www.rottentomatoes.com/browse/…).', 'error');
      const f = document.querySelector('#rtcard-' + i + ' .url-input');
      if (f) f.value = l.url;
      return;
    }
    l.url = value;
    renderRt();
  } else {
    l[key] = value;
  }
}

function toggleRt(i) {
  const l = state.rt.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10 (mirrored from toggleList): toggling off closes its open rename.
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderRt();
}

// Client mirror of the server's rtUrlOk (src/config.js) - the server
// re-validates on save, so this only drives add-time errors. Type is
// operator-chosen (owner decision), so unlike tvstats there is no kind to
// derive here - any /browse/... URL passes.
function rtUrlOk(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.hostname !== 'rottentomatoes.com' && u.hostname !== 'www.rottentomatoes.com') return false;
    if (u.protocol !== 'https:') return false;
    return u.pathname === '/browse' || u.pathname.indexOf('/browse/') === 0;
  } catch (e) { return null; }
}

// IDs derive from the chart URL - must match the server's rtIdFor()
// (sha256 → first 8 hex nibbles mapped to alphabet).
async function rtIdFor(chartUrl) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  if (!chartUrl) return 'rt_' + Math.random().toString(36).slice(2, 10);
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chartUrl));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    let out = '';
    for (let i = 0; i < 8; i++) {
      out += chars[parseInt(hex[i], 16) % chars.length];
    }
    return 'rt_' + out;
  } catch (e) {
    // S10 (mirrored from randomId): insecure contexts hide crypto.subtle.
    return 'rt_' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }
}

function showCreateRtRow() {
  const btn = document.getElementById('createRtListBtn');
  const row = document.getElementById('createRtListRow');
  if (!btn || !row) return;
  btn.style.display = 'none';
  row.style.display = 'flex';
  document.getElementById('createRtNameInput').focus();
}
function hideCreateRtRow() {
  const btn = document.getElementById('createRtListBtn');
  const row = document.getElementById('createRtListRow');
  if (!btn || !row) return;
  btn.style.display = '';
  row.style.display = 'none';
}
async function confirmCreateRt() {
  const name = document.getElementById('createRtNameInput').value.trim();
  const url = document.getElementById('createRtUrlInput').value.trim();
  const type = document.getElementById('createRtTypeSelect').value;
  if (!name) { setStatus('List needs a name.', 'error'); return; }
  if (!url) { setStatus('Paste a rottentomatoes.com browse chart URL.', 'error'); return; }
  // Hard ceiling mirrors the server's MAX_RT_LISTS (src/config.js) -
  // the server silently slices past 30, so block here with a message.
  if (state.rt.lists.length >= 30) {
    setStatus('RT list cap reached (30). Remove one before adding another.', 'error');
    return;
  }
  if (!rtUrlOk(url)) {
    setStatus('URL must be a rottentomatoes.com browse chart (https://www.rottentomatoes.com/browse/…).', 'error');
    return;
  }
  if (state.rt.lists.some(l => l.name.toLowerCase() === name.toLowerCase())) {
    setStatus('A list with that name already exists.', 'error');
    return;
  }
  // S4 (mirrored from confirmCreateList): same URL twice = duplicate id.
  if (state.rt.lists.some(l => l.url === url)) {
    setStatus('That chart URL is already added.', 'error');
    return;
  }
  const id = await rtIdFor(url);
  const itemsInput = document.getElementById('createRtItemsInput');
  const n = itemsInput ? parseInt(itemsInput.value, 10) : NaN;
  const maxItems = Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100;
  state.rt.lists.push({ id, name, url, type, maxItems, enabled: true });
  hideCreateRtRow();
  renderRt();
  setStatus('List added. Press Save to keep it.', 'ok');
}

// ─── Moctale module (v2: six list sections) ───
// One row drives one list; type=all produces two Stremio catalogs
// (— Movies / — Shows), so the card shows that hint. The add dialog is a
// six-section picker mirroring the official-list dialog pattern.
const MOCTALE_RAILS = [
  "Talk Of The Town", "Watch It With District", "Editor's Pick Of The Week",
  "Don't Miss These on Netflix", "Don't Miss These on JioHotstar",
  "Worth Watching on Prime", "Worth Watching on Crunchyroll",
  "Don't Miss These on Sony LIV", "Worth Watching on Apple TV",
];
const MOCTALE_SECTIONS = [
  { id: 'explore', title: 'Explore', desc: "The 9 editorial rails from moctale's home page. Pick a rail, then Movie / Show / Both." },
  { id: 'schedule', title: 'Schedule', desc: 'Released & Today releases. Choose what (films/shows) and whether to combine today with released, latest-first.' },
  { id: 'collection', title: 'Collection', desc: "Any user collection by link, e.g. https://www.moctale.in/explore/collection/Q6VCHL0I - filters in the link are honoured." },
  { id: 'ranking', title: 'Ranking', desc: 'Top-100 verdict charts and monthly rankings by link, e.g. https://www.moctale.in/top-100/perfection?content_type=SHOW' },
  { id: 'franchise', title: 'Franchise', desc: 'A franchise collection by link, e.g. https://www.moctale.in/explore/collection/SHVD3OGK' },
  { id: 'discover', title: 'Discover', desc: 'Every moctale filter by link, e.g. https://www.moctale.in/discover?is_editor_choice=true&sort_by=NEWEST' },
];
let moctaleSection = 'explore';
let moctCreateOpen = false;

function moctaleTypeOptions(sel) {
  return '<option value="all"' + (sel === 'all' ? ' selected' : '') + '>All (→ Movies + Shows)</option>' +
    '<option value="movie"' + (sel === 'movie' ? ' selected' : '') + '>Movie</option>' +
    '<option value="series"' + (sel === 'series' ? ' selected' : '') + '>Show</option>';
}
function moctaleTypeLabel(t) { return t === 'all' ? 'Movies + Shows' : t === 'series' ? 'Shows' : 'Movies'; }
function moctaleKindLabel(l) {
  const k = l.listType;
  if (k === 'explore') return 'Rail: ' + (l.filters && l.filters.rail || '—');
  if (k === 'schedule') {
    const f = l.filters || {};
    const scope = f.scope === 'both' ? 'Today + Released' : f.scope === 'today' ? 'Today' : 'Released';
    const FILMS = { theatre: 'In Theatres', ott: 'On OTT', both: 'Theatres + OTT' };
    const SHOWS = { new_show: 'New Show', new_season: 'New Season', both: 'New Show + Season' };
    return scope + ' · ' + (FILMS[f.films] || FILMS.both) + ' · ' + (SHOWS[f.shows] || SHOWS.both);
  }
  return (l.url || '').replace('https://www.moctale.in', '');
}

function renderMoctale() {
  const host = document.getElementById('tabHost');
  const lists = (state.moctale && state.moctale.lists) || [];
  const cards = lists.map((l, i) => {
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="moctcard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleMoctale(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.id) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        moctaleSourceField(i, l) +
        '<select class="moct-type-select" data-moct-field="type" data-moct-i="' + i + '">' +
          '<option value="movie"' + (l.type === 'movie' ? ' selected' : '') + '>Movie</option>' +
          '<option value="series"' + (l.type === 'series' ? ' selected' : '') + '>Show</option>' +
          '<option value="all"' + (l.type === 'all' ? ' selected' : '') + '>Both (2 catalogs)</option>' +
        '</select>' +
        '<span class="moct-kind">' + escapeAttr(l.listType) + '</span>' +
        '<label class="pages-field">Items' +
          '<input class="max-pages" type="number" min="0" max="200" value="' + l.maxItems + '" data-moct-field="maxItems" data-moct-i="' + i + '" title="0 = all items">' +
        '</label>' +
        '<span class="body-actions moct-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this list" aria-label="Refresh this list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      '<div class="card-error" id="moctcardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  const emptyHint = lists.length ? '' : '<div class="empty">No Moctale lists yet - add your first below.</div>';
  // One state drives both: the Add button and the form are never both shown.
  const formOpen = moctCreateOpen || !lists.length;
  const triggerStyle = formOpen && lists.length ? ' style="display:none"' : '';
  const trigger = lists.length
    ? '<button class="btn-create-list" id="createMoctBtn" onclick="showCreateMoct()"' + triggerStyle + '>' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
      'Add List</button>'
    : '';
  const createOpen = formOpen ? ' style="display:flex"' : ' style="display:none"';
  const createSlot =
    '<div class="create-slot">' + trigger +
      '<div class="create-form moct-create" id="createMoctRow"' + createOpen + '>' + moctaleCreateForm() + '</div>' +
    '</div>';

  document.getElementById('headerTitle').textContent = 'Moctale';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';
  host.innerHTML = toolbar + cards + emptyHint + createSlot;
  applyDisabledState();
  if (listNameEditIndex >= 0 && listNameEditIndex < lists.length) {
    const el = document.getElementById('nameInput-' + listNameEditIndex);
    if (el) { el.focus(); el.select(); }
  }
}

// The six-section add form. Switching a section re-renders only the fields.
function moctaleCreateForm() {
  const tabs = MOCTALE_SECTIONS.map((s) =>
    '<button type="button" class="moct-sec' + (s.id === moctaleSection ? ' active' : '') + '" onclick="selectMoctSection(\\'' + s.id + '\\')">' + s.title + '</button>'
  ).join('');
  const cur = MOCTALE_SECTIONS.find((s) => s.id === moctaleSection) || MOCTALE_SECTIONS[0];
  let fields = '';
  if (cur.id === 'explore') {
    fields = '<label class="field"><span class="field-label">Rail</span><select id="moctRailSelect">' +
      MOCTALE_RAILS.map((r) => '<option>' + escapeAttr(r) + '</option>').join('') +
      '</select></label>';
  } else if (cur.id === 'schedule') {
    fields =
      '<label class="field"><span class="field-label">Show</span><select id="moctScopeSelect">' +
        '<option value="released">Released</option><option value="today">Today</option><option value="both">Both (today first)</option></select></label>' +
      '<label class="field"><span class="field-label">Films</span><select id="moctFilmsSelect">' +
        '<option value="both">In Theatres + On OTT</option><option value="theatre">In Theatres</option><option value="ott">On OTT</option></select></label>' +
      '<label class="field"><span class="field-label">Shows</span><select id="moctShowsSelect">' +
        '<option value="both">New Show + New Season</option><option value="new_show">New Show</option><option value="new_season">New Season</option></select></label>';
  } else {
    fields = '<label class="field moct-link-field"><span class="field-label">Link</span>' +
      '<input class="url-input" id="moctUrlInput" placeholder="https://www.moctale.in/' +
      (cur.id === 'collection' || cur.id === 'franchise' ? 'explore/collection/Q6VCHL0I' : cur.id === 'ranking' ? 'top-100/perfection' : 'discover?is_editor_choice=true') +
      '" spellcheck="false"></label>';
  }
  return '<div class="moct-sections">' + tabs + '</div>' +
    '<div class="moct-secdesc">' + escapeAttr(cur.desc) + '</div>' +
    '<label class="field"><span class="field-label">Name</span><input class="name-input" id="createMoctNameInput" placeholder="Name - e.g. Moctale Top 100" spellcheck="false"></label>' +
    fields +
    '<label class="field"><span class="field-label">Type</span><select id="createMoctTypeSelect">' + moctaleTypeOptions('all') + '</select></label>' +
    '<label class="pages-field">Items<input class="max-pages" id="createMoctItemsInput" type="number" min="0" max="200" value="100" title="0 = all items"></label>' +
    '<span class="body-actions"><button onclick="confirmCreateMoct()">Add</button><button type="button" class="secondary" onclick="hideCreateMoct()">Cancel</button></span>';
}

function selectMoctSection(id) {
  moctaleSection = id;
  const keep = {
    name: (document.getElementById('createMoctNameInput') || {}).value,
    type: (document.getElementById('createMoctTypeSelect') || {}).value,
    items: (document.getElementById('createMoctItemsInput') || {}).value,
  };
  renderMoctale();
  const setv = (elId, v) => { const el = document.getElementById(elId); if (el && v != null) el.value = v; };
  setv('createMoctNameInput', keep.name);
  setv('createMoctTypeSelect', keep.type);
  setv('createMoctItemsInput', keep.items);
}
function showCreateMoct() {
  const b = document.getElementById('createMoctBtn'), r = document.getElementById('createMoctRow');
  if (!b || !r) return; moctCreateOpen = true; b.style.display = 'none'; r.style.display = 'flex';
  const n = document.getElementById('createMoctNameInput'); if (n) n.focus();
}
function hideCreateMoct() {
  moctCreateOpen = false;
  const b = document.getElementById('createMoctBtn'), r = document.getElementById('createMoctRow');
  if (r) r.style.display = 'none';
  if (b) b.style.display = '';
  // Empty tab: there is no Add button to restore, so Cancel would leave the
  // tab with nothing to click. Re-render, which re-opens the empty form.
  else if (!(state.moctale && state.moctale.lists.length)) renderMoctale();
}
// Client mirror of the server parser (src/config.js). Same allowlist.
function moctaleParseLink(raw) {
  let u; try { u = new URL(String(raw || '')); } catch (e) { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.hostname !== 'moctale.in' && u.hostname !== 'www.moctale.in') return null;
  const path = u.pathname.replace(new RegExp('/+$'), '') || '/';
  if (new RegExp('^/explore/collection/[A-Za-z0-9]{8}$').test(path)) return { kind: 'collection', code: path.split('/').pop() };
  if (new RegExp('^/top-100/[a-z0-9-]+$').test(path) || new RegExp('^/monthly-ranking/[a-z0-9-]+$').test(path)) return { kind: 'ranking' };
  if (path === '/discover') return { kind: 'discover' };
  if (path === '/schedule') return { kind: 'schedule' };
  return null;
}

async function confirmCreateMoct() {
  const lists = state.moctale.lists;
  const name = (document.getElementById('createMoctNameInput').value || '').trim();
  const type = document.getElementById('createMoctTypeSelect').value;
  const itemsEl = document.getElementById('createMoctItemsInput');
  const n = itemsEl ? parseInt(itemsEl.value, 10) : NaN;
  const maxItems = n === 0 ? 0 : (Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100);

  if (!name) { setStatus('List needs a name.', 'error'); return; }
  if (lists.length >= 30) { setStatus('Moctale list cap reached (30). Remove one first.', 'error'); return; }
  if (lists.some((l) => l.name.toLowerCase() === name.toLowerCase())) { setStatus('A list with that name already exists.', 'error'); return; }

  const row = { id: '', name, listType: moctaleSection, url: '', filters: {}, type, maxItems, enabled: true };
  if (moctaleSection === 'explore') {
    const rail = document.getElementById('moctRailSelect').value;
    if (!rail) { setStatus('Pick a rail.', 'error'); return; }
    row.filters = { rail };
  } else if (moctaleSection === 'schedule') {
    row.filters = {
      scope: document.getElementById('moctScopeSelect').value,
      films: document.getElementById('moctFilmsSelect').value,
      shows: document.getElementById('moctShowsSelect').value,
    };
  } else {
    const url = (document.getElementById('moctUrlInput').value || '').trim();
    const parsed = moctaleParseLink(url);
    if (!parsed) { setStatus('Paste a valid moctale.in link for this section.', 'error'); return; }
    const kindOk = moctaleSection === 'franchise' ? parsed.kind === 'collection' : parsed.kind === moctaleSection;
    if (!kindOk) { setStatus('That link is a ' + parsed.kind + ' link, not ' + moctaleSection + '.', 'error'); return; }
    if (lists.some((l) => l.url === url)) { setStatus('That link is already added.', 'error'); return; }
    row.url = url;
  }
  // Same id scheme as the server (sha256 -> 8 chars).
  row.id = await moctaleIdFor(row.listType + ':' + row.url + ':' + row.type + ':' + JSON.stringify(row.filters));
  state.moctale.lists.push(row);
  hideCreateMoct();
  renderMoctale();
  setStatus('List added. Press Save to keep it.', 'ok');
}

// Editable source, laid out like the scraper card's url-input. Link sections
// get a monospace URL field; Explore a rail select; Schedule its scope. All
// use data-moct-* attributes (one delegated listener) so no inline JS string
// ever needs quoting inside this template literal.
function moctaleSourceField(i, l) {
  const f = l.filters || {};
  if (l.listType === 'explore') {
    const opts = MOCTALE_RAILS.map(function (r) {
      return '<option' + (r === f.rail ? ' selected' : '') + '>' + escapeAttr(r) + '</option>';
    }).join('');
    return '<select class="moct-url-input" data-moct-field="rail" data-moct-i="' + i + '">' + opts + '</select>';
  }
  if (l.listType === 'schedule') {
    const cur = f.scope || 'released';
    const label = function (v) { return v === 'both' ? 'Today + Released' : v === 'today' ? 'Today' : 'Released'; };
    const opts = ['released', 'today', 'both'].map(function (v) {
      return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + label(v) + '</option>';
    }).join('');
    return '<select class="moct-url-input" data-moct-field="scope" data-moct-i="' + i + '">' + opts + '</select>';
  }
  return '<input class="url-input moct-url-input" value="' + escapeAttr(l.url || '') + '" data-moct-field="url" data-moct-i="' + i + '" placeholder="https://www.moctale.in/…" spellcheck="false">';
}

// One delegated listener for every moctale card field.
document.addEventListener('change', function (e) {
  const el = e.target;
  if (!el || !el.dataset || !el.dataset.moctField) return;
  updateMoctale(Number(el.dataset.moctI), el.dataset.moctField, el.value);
});

function updateMoctale(i, key, value) {
  const l = state.moctale.lists[i];
  if (!l) return;
  if (key === 'maxItems') {
    const n = parseInt(value, 10);
    l.maxItems = n === 0 ? 0 : (Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100);
    const f = document.querySelector('#moctcard-' + i + ' .max-pages');
    if (f) f.value = l.maxItems;
    return;
  }
  if (key === 'type') {
    l.type = value;
    setStatus('Type set to ' + (value === 'all' ? 'Both (2 catalogs)' : value === 'series' ? 'Show' : 'Movie') + '. Press Save to keep it.', 'ok');
    return;
  }
  if (key === 'url') {
    const parsed = moctaleParseLink(value);
    const ok = l.listType === 'franchise'
      ? (parsed && parsed.kind === 'collection')
      : (parsed && parsed.kind === l.listType);
    if (!ok) {
      setStatus('That link is not a ' + l.listType + ' link.', 'error');
      const f = document.querySelector('#moctcard-' + i + ' .moct-url-input');
      if (f) f.value = l.url || '';
      return;
    }
    if (state.moctale.lists.some((o, j) => j !== i && o.url === value)) {
      setStatus('That link is already added.', 'error');
      const f = document.querySelector('#moctcard-' + i + ' .moct-url-input');
      if (f) f.value = l.url || '';
      return;
    }
    l.url = value;
    setStatus('Link updated. Press Save to keep it.', 'ok');
    return;
  }
  if (key === 'rail' || key === 'scope') {
    l.filters = Object.assign({}, l.filters || {}, { [key]: value });
    setStatus('Source updated. Press Save to keep it.', 'ok');
    return;
  }
  l[key] = value;
}
function toggleMoctale(i) {
  const l = state.moctale.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderMoctale();
}
async function moctaleIdFor(key) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    let out = '';
    for (let i = 0; i < 8; i++) out += chars[parseInt(hex[i], 16) % chars.length];
    return 'moctale_' + out;
  } catch (e) {
    return 'moctale_' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }
}

function askDelete(i) {
  // F13: moduleLists() covers ALL four modules (simkl included) - the old
  // hand-rolled chain fell through to scraper on the simkl tab, so a
  // future simkl delete button would have spliced the wrong module.
  const l = moduleLists()[i];
  if (!l) return;
  pendingDeleteIndex = i;
  document.getElementById('deleteConfirmTitle').textContent = "Delete '" + l.name + "'?";
  document.getElementById('deleteConfirmBody').textContent = activeModule === 'official'
    ? 'Removes this list from your addon and deletes its data files. You can re-add it later from the Add Official List picker.'
    : activeModule === 'tvstats' || activeModule === 'rt' || activeModule === 'moctale'
      ? 'Removes this chart and its saved item count. You can re-add the chart URL later.'
      : 'Removes this list and its saved filters, tiers, and pages settings. You can re-add the URL later but tuning is lost.';
  document.getElementById('deleteConfirmDlg').showModal();
}
function closeDeleteConfirm() { document.getElementById('deleteConfirmDlg').close(); pendingDeleteIndex = -1; }

// R1 undo window: deletion is in-memory until Save, so Undo simply splices
// the snapshot back. ponytail: minimal inline toast; R7's S13 toast system
// replaces this widget.
let undoTimer = null;
function showUndoToast(name, restore) {
  const wrap = document.getElementById('toastWrap');
  document.getElementById('toastMsg').textContent = "Deleted '" + name + "'";
  document.getElementById('toastUndo').onclick = () => {
    clearTimeout(undoTimer);
    wrap.classList.remove('visible');
    restore();
    setStatus("Restored '" + name + "'. Press Save to keep it.", 'ok');
  };
  wrap.classList.add('visible');
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => wrap.classList.remove('visible'), 8000);
}

function confirmDelete() {
  if (pendingDeleteIndex < 0) return;
  const i = pendingDeleteIndex;
  // F13: same moduleLists() helper as askDelete - all four modules route
  // correctly; a cross-module delete can no longer happen by omission.
  const lists = moduleLists();
  const snapshot = lists[i];
  const name = snapshot.name;
  lists.splice(i, 1);
  pendingDeleteIndex = -1;
  closeDeleteConfirm();
  rerenderActive();
  showUndoToast(name, () => {
    lists.splice(Math.min(i, lists.length), 0, snapshot);
    rerenderActive();
  });
}

// IDs are derived from the URL - must match the server's
// randomScraperId() (sha256 → first 8 hex nibbles mapped to alphabet).
// Hashing in the browser via SubtleCrypto so client + server agree.
async function randomId(seedUrl) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  if (!seedUrl) return 'mdb_scrape_' + Math.random().toString(36).slice(2, 10);
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seedUrl));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    let out = '';
    for (let i = 0; i < 8; i++) {
      out += chars[parseInt(hex[i], 16) % chars.length];
    }
    return 'mdb_scrape_' + out;
  } catch {
    // S10: insecure contexts (http:// LAN) hide crypto.subtle - fall back
    // to a random id matching the TMDB tab's existing pattern.
    return 'mdb_scrape_' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }
}

// ─── TVStats module tab ───
// Same card layout as the scraper tab: enable toggle, rename, id chip,
// chart URL, kind badge (auto-detected from the URL, not editable), Items
// input (1-200, default 100) instead of Pages, per-list refresh + delete.
function renderTvstats() {
  const host = document.getElementById('tabHost');
  const lists = state.tvstats.lists;
  const cards = lists.map((l, i) => {
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="tscard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleTvstats(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.id) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<input class="url-input" value="' + escapeAttr(l.url) + '" onchange="updateTvstats(' + i + ', \\\'url\\\', this.value)" placeholder="https://televisionstats.com/topmovies" spellcheck="false">' +
        '<span class="id-chip">' + (l.kind === 'movie' ? 'Movie' : 'Series') + '</span>' +
        '<label class="pages-field">Items' +
          '<input class="max-pages" type="number" min="1" max="200" value="' + l.maxItems + '" onchange="updateTvstats(' + i + ', \\\'maxItems\\\', this.value)">' +
        '</label>' +
        '<span class="body-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this list" aria-label="Refresh this list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      '<div class="card-error" id="tscardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  const emptyHint = lists.length ? '' : '<div class="empty">No Television Stats lists yet - add your first below.</div>';
  const trigger = lists.length
    ? '<button class="btn-create-list" id="createTsListBtn" onclick="showCreateTsRow()">' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
      'Add List</button>'
    : '';
  const createOpen = lists.length ? ' style="display:none"' : ' style="display:flex"';
  const createSlot =
    '<div class="create-slot">' + trigger +
      '<div class="create-form" id="createTsListRow"' + createOpen + '>' +
        '<label class="field"><span class="field-label">Name</span><input class="name-input" id="createTsNameInput" placeholder="Name - e.g. Top 100 Movies" spellcheck="false"></label>' +
        '<label class="field"><span class="field-label">Chart URL</span><input class="url-input" id="createTsUrlInput" placeholder="https://televisionstats.com/topmovies" spellcheck="false"></label>' +
        '<label class="pages-field">Items<input class="max-pages" id="createTsItemsInput" type="number" min="1" max="200" value="100"></label>' +
        '<span class="body-actions"><button onclick="confirmCreateTvstats()">Add</button><button type="button" class="secondary" onclick="hideCreateTsRow()">Cancel</button></span>' +
      '</div>' +
    '</div>';

  document.getElementById('headerTitle').textContent = 'Television Stats Scraper';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';

  host.innerHTML = toolbar + cards + emptyHint + createSlot;
  applyDisabledState();
  if (listNameEditIndex >= 0 && listNameEditIndex < lists.length) {
    const el = document.getElementById('nameInput-' + listNameEditIndex);
    if (el) { el.focus(); el.select(); }
  }
}

function updateTvstats(i, key, value) {
  const l = state.tvstats.lists[i];
  if (!l) return;
  if (key === \'maxItems\') {
    const n = parseInt(value, 10);
    l.maxItems = Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100;
    // UI-F12 (mirrored from updateList): write the clamped value straight
    // back so the field never displays a rejected number.
    const f = document.querySelector('#tscard-' + i + ' .max-pages');
    if (f) f.value = l.maxItems;
  } else if (key === \'url\') {
    // S4 (mirrored from updateList): same chart URL into two lists =
    // duplicate catalog id. Block, snap the field back.
    if (state.tvstats.lists.some((other, j) => j !== i && other.url === value)) {
      setStatus('That chart URL is already added.', 'error');
      const f = document.querySelector('#tscard-' + i + ' .url-input');
      if (f) f.value = l.url;
      return;
    }
    const kind = tvstatsKindForUrl(value);
    if (!kind) {
      setStatus('URL must be a Television Stats attention chart (/top*, /topmovies*, /n/*, /g/*, /mg/*, /torrent, /reddit, /twitter, /wiki).', 'error');
      const f = document.querySelector('#tscard-' + i + ' .url-input');
      if (f) f.value = l.url;
      return;
    }
    l.url = value;
    l.kind = kind;
    renderTvstats();
  } else {
    l[key] = value;
  }
}

function toggleTvstats(i) {
  const l = state.tvstats.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10 (mirrored from toggleList): toggling off closes its open rename.
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderTvstats();
}

// Client mirror of the server's tvstatsKindForUrl (src/config.js) - the
// server re-derives on save, so this only drives add-time errors + badge.
function tvstatsKindForUrl(rawUrl) {
  let path = '';
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.hostname !== 'televisionstats.com' && u.hostname !== 'www.televisionstats.com') return null;
    // Mirrors the server gate (src/config.js): plain http can never
    // succeed through /ts-fetch, so reject it at add-time with the
    // accepted-families error instead of saving a permanently red list.
    if (u.protocol !== 'https:') return null;
    path = u.pathname.replace(/[/]+$/, '') || '/';
  } catch (e) { return null; }
  // NOTE: no backslash-slash escapes here - this code lives inside a template literal,
  // which would unescape them to / before the browser ever parses it.
  // [/] matches a literal slash with no backslash needed.
  if (/^[/]topmovies([/]year|[/]peak)?$/.test(path) || /^[/]mg[/][a-z0-9][a-z0-9-]*([/]year|[/]peak)?$/.test(path)) return 'movie';
  if (/^[/]top([/]year|[/]peak)?$/.test(path) || /^[/]n[/][a-z0-9][a-z0-9+.-]*([/]year|[/]peak|[/][a-z-]+)?$/.test(path) || /^[/]g[/][a-z0-9][a-z0-9-]*([/]year|[/]peak)?$/.test(path) || /^[/](torrent|reddit|twitter|wiki)$/.test(path)) return 'series';
  return null;
}

// IDs derive from the chart URL - must match the server's tvstatsIdFor()
// (sha256 → first 8 hex nibbles mapped to alphabet).
async function tvstatsIdFor(chartUrl) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  if (!chartUrl) return 'tvstats_' + Math.random().toString(36).slice(2, 10);
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chartUrl));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    let out = '';
    for (let i = 0; i < 8; i++) {
      out += chars[parseInt(hex[i], 16) % chars.length];
    }
    return 'tvstats_' + out;
  } catch (e) {
    // S10 (mirrored from randomId): insecure contexts hide crypto.subtle.
    return 'tvstats_' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }
}

function showCreateTsRow() {
  const btn = document.getElementById('createTsListBtn');
  const row = document.getElementById('createTsListRow');
  if (!btn || !row) return;
  btn.style.display = 'none';
  row.style.display = 'flex';
  document.getElementById('createTsNameInput').focus();
}
function hideCreateTsRow() {
  const btn = document.getElementById('createTsListBtn');
  const row = document.getElementById('createTsListRow');
  if (!btn || !row) return;
  btn.style.display = '';
  row.style.display = 'none';
}
async function confirmCreateTvstats() {
  const name = document.getElementById('createTsNameInput').value.trim();
  const url = document.getElementById('createTsUrlInput').value.trim();
  if (!name) { setStatus('List needs a name.', 'error'); return; }
  if (!url) { setStatus('Paste a televisionstats.com chart URL.', 'error'); return; }
  // Hard ceiling mirrors the server's MAX_TVSTATS_LISTS (src/config.js) -
  // the server silently slices past 30, so block here with a message.
  if (state.tvstats.lists.length >= 30) {
    setStatus('TVStats list cap reached (30). Remove one before adding another.', 'error');
    return;
  }
  const kind = tvstatsKindForUrl(url);
  if (!kind) {
    setStatus('URL must be a Television Stats attention chart (/top*, /topmovies*, /n/*, /g/*, /mg/*, /torrent, /reddit, /twitter, /wiki).', 'error');
    return;
  }
  if (state.tvstats.lists.some(l => l.name.toLowerCase() === name.toLowerCase())) {
    setStatus('A list with that name already exists.', 'error');
    return;
  }
  // S4 (mirrored from confirmCreateList): same URL twice = duplicate id.
  if (state.tvstats.lists.some(l => l.url === url)) {
    setStatus('That chart URL is already added.', 'error');
    return;
  }
  const id = await tvstatsIdFor(url);
  const itemsInput = document.getElementById('createTsItemsInput');
  const n = itemsInput ? parseInt(itemsInput.value, 10) : NaN;
  const maxItems = Number.isFinite(n) ? Math.min(200, Math.max(1, n)) : 100;
  state.tvstats.lists.push({ id, name, url, kind, maxItems, enabled: true });
  hideCreateTsRow();
  renderTvstats();
  setStatus('List added. Press Save to keep it.', 'ok');
}

// ─── Official module tab ───
function renderOfficial() {
  const host = document.getElementById('tabHost');
  const lists = state.official.lists;
  const cards = lists.map((l, i) => {
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="ocard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleOfficial(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.slug) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<span class="official-hint">Movies + shows, refreshed every 12 hours via the MDBList API</span>' +
        '<span class="body-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this official list" aria-label="Refresh this official list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      '<div class="card-error" id="ocardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  document.getElementById('headerTitle').textContent = 'MDBList Official List';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';
  const addSlot =
    '<div class="create-slot">' +
      '<button class="btn-create-list" onclick="openOfficialPicker()">' +
        '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
        'Add Official List' +
      '</button>' +
    '</div>';

  // UI-F8: sibling tabs (scraper, tmdb) render a friendly one-liner when
  // empty; official showed a blank gap between note and Add button.
  const emptyHint = lists.length ? '' : '<div class="empty">No official lists yet - pick one below.</div>';

  host.innerHTML = toolbar + emptyHint + cards + addSlot;
  applyDisabledState();
}

function toggleOfficial(i) {
  const l = state.official.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10: toggling off closes the card's open rename (see toggleList).
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderOfficial();
}

// ─── Official picker: add from MDBList's live /lists/official catalog ───
// Server proxy (/mdblist/official-catalog) already excludes configured
// slugs; filtered again here against in-page state for race safety.
let officialCatalogRows = [];
function openOfficialPicker() {
  document.getElementById('officialPickDlg').showModal();
  loadOfficialCatalog();
}
function closeOfficialPicker() { document.getElementById('officialPickDlg').close(); }
async function loadOfficialCatalog() {
  const body = document.getElementById('officialPickBody');
  const listEl = document.getElementById('officialPickList');
  body.textContent = 'Fetching the live MDBList official catalog…';
  listEl.innerHTML = '';
  try {
    const res = await fetch(ORIGIN + '/mdblist/official-catalog');
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const have = new Set(state.official.lists.map((l) => l.slug));
    officialCatalogRows = (data.lists || []).filter((l) => l && l.slug && !have.has(l.slug));
    if (!officialCatalogRows.length) {
      body.textContent = 'No additional official lists available yet - the MDBList API currently exposes only the ones you already have. New lists appear here automatically once MDBList publishes them.';
      return;
    }
    body.textContent = 'Pick any to add. It starts enabled and regenerates when you press Save.';
    listEl.innerHTML = officialCatalogRows.map((l, idx) =>
      '<div class="pick-row">' +
        '<span class="pick-info">' +
          '<span class="pick-name">' + escapeAttr(l.name) + '</span>' +
          '<span class="pick-meta">' + (l.items != null ? l.items + ' items' : 'catalog') + (l.description ? ' · ' + escapeAttr(l.description) : '') + '</span>' +
        '</span>' +
        '<button type="button" onclick="addOfficial(' + idx + ')"' +
          (state.official.lists.length >= 30 ? ' disabled title="Cap reached (30)"' : '') +
          '>Add</button>' +
      '</div>').join('');
  } catch (e) {
    body.textContent = 'Could not load MDBList catalog: ' + humanizeError(e.message);
  }
}
function addOfficial(idx) {
  const row = officialCatalogRows[idx];
  if (!row) return;
  if (state.official.lists.some((l) => l.slug === row.slug)) { closeOfficialPicker(); return; }
  // O4: mirror MAX_OFFICIAL_LISTS (config.js) - the server silently drops
  // entries past the cap; block here so the operator knows.
  if (state.official.lists.length >= 30) {
    setStatus('Official list cap reached (30). Remove one before adding another.', 'error');
    closeOfficialPicker(); return;
  }
  state.official.lists.push({ slug: row.slug, name: row.name, enabled: true });
  closeOfficialPicker();
  rerenderActive();
  setStatus("'" + row.name + "' added. Press Save to keep it - it will regenerate right away.", 'ok');
}

// R1 (amended per owner): single-list refresh keeps its confirmation, as a
// native dialog that names the list and states the timing.
function askSingleRefresh(i) {
  const m = activeModule;
  const list = m === 'official' ? state.official.lists[i] : m === 'simkl' ? state.simkl.lists[i] : m === 'tmdb' ? state.tmdb.lists[i] : m === 'tvstats' ? state.tvstats.lists[i] : m === 'rt' ? state.rt.lists[i] : m === 'moctale' ? state.moctale.lists[i] : state.scraper.lists[i];
  if (!list) return;
  pendingRefreshIndex = i;
  document.getElementById('refreshOneTitle').textContent = "Refresh '" + list.name + "'?";
  const timing = m === 'simkl' || m === 'tmdb' ? 'a few seconds' : m === 'official' || m === 'tvstats' || m === 'rt' ? 'about a minute' : '1-3 minutes';
  document.getElementById('refreshOneBody').textContent = 'Queues a GitHub Actions rebuild of just this list now. Typically takes ' + timing + '; progress shows on the Status page.';
  document.getElementById('refreshOneDlg').showModal();
}
function closeRefreshOneConfirm() { document.getElementById('refreshOneDlg').close(); pendingRefreshIndex = -1; }

async function performSingleRefresh(i) {
  const m = activeModule;
  // Mirrors askSingleRefresh - every module needs its own arm, or the
  // Moctale tab reads the SCRAPER array and 404s ("Unknown Moctale list").
  const list = m === 'official' ? state.official.lists[i] : m === 'simkl' ? state.simkl.lists[i] : m === 'tmdb' ? state.tmdb.lists[i] : m === 'tvstats' ? state.tvstats.lists[i] : m === 'rt' ? state.rt.lists[i] : m === 'moctale' ? state.moctale.lists[i] : state.scraper.lists[i];
  if (!list) return;
  const cardSel = (m === 'official' ? '#ocard-' + i : m === 'simkl' ? '#socard-' + i : m === 'tmdb' ? '#tcard-' + i : m === 'tvstats' ? '#tscard-' + i : m === 'rt' ? '#rtcard-' + i : m === 'moctale' ? '#moctcard-' + i : '#card-' + i) + ' .card-refresh';
  const btn = document.querySelector(cardSel);
  if (btn) { btn.classList.add('spinning'); btn.disabled = true; }
  try {
    // Page-scoped: official tab sends page=official + the slug, simkl tab
    // sends page=simkl + the kind, tmdb tab sends page=tmdb + catalog id,
    // tvstats/rt tabs send page + the list id, scraper tab sends the
    // list id (defaults to the scraper page).
    const body = m === 'official' ? { page: 'official', id: list.slug }
      : m === 'simkl' ? { page: 'simkl', id: list.slug }
      : m === 'tmdb' ? { page: 'tmdb', id: 'tmdb_discover_' + list.mediaType + '_' + list.discoverListId }
      : m === 'tvstats' ? { page: 'tvstats', id: list.id }
      : m === 'rt' ? { page: 'rt', id: list.id }
      : m === 'moctale' ? { page: 'moctale', id: list.id }
      : { id: list.id };
    const res = await fetch(ORIGIN + '/trigger-refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const tail = m === 'official' ? 'official list (movies + shows).' : m === 'simkl' ? 'simkl list.' : m === 'tmdb' ? 'TMDB list.' : m === 'tvstats' ? 'Television Stats list.' : m === 'rt' ? 'RT list.' : 'list.';
    setStatus("'" + list.name + "' is rebuilding - regenerating just that " + tail, 'ok');
  } catch (e) {
    setStatus('Refresh failed: ' + humanizeError(e.message), 'error');
  } finally {
    if (btn) { btn.classList.remove('spinning'); btn.disabled = false; }
  }
}

// ─── Simkl module tab ───
function renderSimkl() {
  const host = document.getElementById('tabHost');
  const lists = state.simkl.lists;
  const cards = lists.map((l, i) => {
    const f = l.filter || {};
    const tiers = (f.rating_tiers || []).map((t, ti) =>
      '<div class="tier-row">' +
        '<input class="tier-num" type="number" step="0.1" placeholder="min" value="' + (t.min_rating ?? '') + '" id="tier-min-' + i + '-' + ti + '" onchange="setTier(' + i + ',' + ti + ',\\\'min_rating\\\',this.value)">' +
        '<input class="tier-num" type="number" step="0.1" placeholder="max" value="' + (t.max_rating ?? '') + '" id="tier-max-' + i + '-' + ti + '" onchange="setTier(' + i + ',' + ti + ',\\\'max_rating\\\',this.value)">' +
        '<input class="tier-num" type="number" step="1" placeholder="votes" value="' + (t.min_votes ?? '') + '" id="tier-votes-' + i + '-' + ti + '" onchange="setTier(' + i + ',' + ti + ',\\\'min_votes\\\',this.value)">' +
        '<input class="tier-num" type="number" step="0.1" placeholder="sec." value="' + (t.min_secondary_rating ?? '') + '" id="tier-sec-' + i + '-' + ti + '" onchange="setTier(' + i + ',' + ti + ',\\\'min_secondary_rating\\\',this.value)">' +
        '<button class="danger" onclick="removeTier(' + i + ',' + ti + ')">−</button>' +
      '</div>'
    ).join('') || '<div class="empty">No rating tiers.</div>';

    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + '" id="socard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleSimkl(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<span class="id-chip">' + escapeAttr(l.slug) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<span class="official-hint">' + (l.slug === 'anime' ? 'Anime' : 'Series') + ', refreshed every 12 hours</span>' +
        '<span class="body-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this simkl list" aria-label="Refresh this simkl list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
        '</span>' +
      '</div>' +
      '<div class="simkl-filter" id="simfilter-' + i + '">' +
        '<div class="filter-line"><span class="filter-label">Rating source</span><div class="filter-value"><span class="id-chip">' + escapeAttr(f.rating_source || 'imdb') + '</span></div></div>' +
        '<div class="filter-line"><span class="filter-label">Rating filter</span><div class="filter-value"><input type="checkbox" class="filter-check" id="sfRating-' + i + '" ' + (f.rating_filter_enabled ? 'checked' : '') + ' onchange="toggleRatingEnabled(' + i + ',this.checked)"><span class="toggle-text">' + (f.rating_filter_enabled ? '(Filtering Enabled)' : '(Filtering Disabled)') + '</span></div></div>' +
        '<div class="filter-line filter-csv"><label class="filter-label" for="sfGenres-' + i + '">Exclude genres</label><div class="filter-value"><input class="url-input" id="sfGenres-' + i + '" value="' + escapeAttr((f.exclude_genres || []).join(', ')) + '" onchange="setCsv(' + i + ',\\\'exclude_genres\\\',this.value)" placeholder="Talk Show, Reality, News"></div></div>' +
        '<div class="filter-line filter-csv"><label class="filter-label" for="sfIncC-' + i + '">Include countries</label><div class="filter-value"><input class="url-input" id="sfIncC-' + i + '" value="' + escapeAttr((f.include_countries || []).join(', ')) + '" onchange="setCsv(' + i + ',\\\'include_countries\\\',this.value)" placeholder="us, gb"></div></div>' +
        '<div class="filter-line filter-csv"><label class="filter-label" for="sfExcC-' + i + '">Exclude countries</label><div class="filter-value"><input class="url-input" id="sfExcC-' + i + '" value="' + escapeAttr((f.exclude_countries || []).join(', ')) + '" onchange="setCsv(' + i + ',\\\'exclude_countries\\\',this.value)" placeholder="cn, kr, jp"></div></div>' +
        '<div class="filter-line filter-top"><span class="filter-label">Rating tiers</span><div class="filter-value"><button class="secondary" onclick="addTier(' + i + ')">+ Add tier</button></div></div>' +
        '<div class="tier-table"><div class="tier-head"><span>Min rating<span class="th-src">(' + escapeAttr(f.rating_source || 'imdb') + ')</span></span><span>Max rating<span class="th-src">(' + escapeAttr(f.rating_source || 'imdb') + ')</span></span><span>Min votes</span><span>Min sec.<span class="th-src">(simkl)</span></span><span></span></div>' + tiers + '</div>' +
      '</div>' +
      '<div class="card-error" id="socardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  document.getElementById('headerTitle').textContent = 'Simkl List';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';

  // Global timezone for what "today" means - one selector for both lists.
  // Value stored in state.simkl.timezone (IANA name); dirty-gating and
  // buildConfig pick it up through the normal input/change listeners.
  // F12: the backend accepts ANY valid IANA zone but this dropdown offers
  // a curated five - a stored zone outside the five would silently display
  // as "UTC" (and any Save would overwrite the real zone with UTC). Render
  // the stored zone as its own selected option instead, so the control
  // always tells the truth.
  const tz = state.simkl.timezone || 'UTC';
  const tzOptions = ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/Paris', 'Australia/Sydney'];
  const tzListed = tzOptions.includes(tz);
  const tzBar = '<div class="simkl-tz-bar">' +
    '<label class="filter-label" for="simklTzSelect">Timezone for "today"</label>' +
    '<select id="simklTzSelect" onchange="setSimklTz(this.value)">' +
      tzOptions.map((z) => '<option value="' + z + '"' + (z === tz ? ' selected' : '') + '>' + z + '</option>').join('') +
      (tzListed ? '' : '<option value="' + escapeAttr(tz) + '" selected>' + escapeAttr(tz) + ' (from config)</option>') +
    '</select>' +
  '</div>';

  host.innerHTML = toolbar + tzBar + (cards || '<div class="empty">No simkl lists.</div>');
  applyDisabledState();
}

function setSimklTz(v) {
  state.simkl.timezone = v;
}

function toggleSimkl(i) {
  const l = state.simkl.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10: toggling off closes the card's open rename (see toggleList).
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderSimkl();
}

function setCsv(i, key, value) {
  const l = state.simkl.lists[i];
  if (!l) return;
  l.filter[key] = value.split(',').map(s => s.trim()).filter(Boolean);
}

function setTier(i, ti, field, value) {
  const l = state.simkl.lists[i];
  if (!l) return;
  const n = parseFloat(value);
  // UI-F17: clamp to the domain the pipeline actually applies - ratings are
  // 0-10, votes can't be negative. "999" previously flowed straight into
  // the filter and silently matched nothing until an empty catalog showed it.
  const short = field === 'min_rating' ? 'min' : field === 'max_rating' ? 'max' : field === 'min_votes' ? 'votes' : 'sec';
  const id = 'tier-' + short + '-' + i + '-' + ti;
  const el = document.getElementById(id);
  if (!Number.isFinite(n)) {
    l.filter.rating_tiers[ti][field] = undefined;
    if (el) el.value = '';
    return;
  }
  const lo = field === 'min_votes' ? 0 : 0;          // votes >= 0
  const hi = field === 'min_votes' ? Infinity : 10;  // ratings 0-10
  const clamped = Math.min(hi, Math.max(lo, n));
  l.filter.rating_tiers[ti][field] = clamped;
  // Write the corrected value back so the field stops displaying nonsense.
  if (el && String(clamped) !== el.value) el.value = clamped;
}

function addTier(i) {
  state.simkl.lists[i].filter.rating_tiers.push({ min_rating: null, max_rating: null, min_votes: null, min_secondary_rating: null });
  renderSimkl();
}

function removeTier(i, ti) {
  state.simkl.lists[i].filter.rating_tiers.splice(ti, 1);
  renderSimkl();
}

function toggleRatingEnabled(i, checked) {
  state.simkl.lists[i].filter.rating_filter_enabled = checked;
  renderSimkl();
}

// ─── TMDB Discover module tab ───
// Ported from the old tmdb worker's Discover page: 5 filter dimensions
// (genre static, keyword/company/collection via live TMDB search, release
// type static movie-only), per-dimension AND/OR for genre/keyword/company/
// collection, per-list sort, live preview. One list = one catalog
// (tmdb_discover_<movie|series>_<8 chars>).
const TMDB_GENRES = [
  { id: 28, name: 'Action' }, { id: 12, name: 'Adventure' }, { id: 16, name: 'Animation' }, { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' }, { id: 99, name: 'Documentary' }, { id: 18, name: 'Drama' }, { id: 10751, name: 'Family' },
  { id: 14, name: 'Fantasy' }, { id: 36, name: 'History' }, { id: 27, name: 'Horror' }, { id: 10402, name: 'Music' },
  { id: 9648, name: 'Mystery' }, { id: 10749, name: 'Romance' }, { id: 878, name: 'Science Fiction' }, { id: 10770, name: 'TV Movie' },
  { id: 53, name: 'Thriller' }, { id: 10752, name: 'War' }, { id: 37, name: 'Western' },
];
// TMDB's TV genre ids differ from movie ids in several entries - a shared
// list would send wrong ids to /discover/tv.
const TMDB_TV_GENRES = [
  { id: 10759, name: 'Action & Adventure' }, { id: 16, name: 'Animation' }, { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' }, { id: 99, name: 'Documentary' }, { id: 18, name: 'Drama' }, { id: 10751, name: 'Family' },
  { id: 10762, name: 'Kids' }, { id: 9648, name: 'Mystery' }, { id: 10763, name: 'News' }, { id: 10764, name: 'Reality' },
  { id: 10765, name: 'Sci-Fi & Fantasy' }, { id: 10766, name: 'Soap' }, { id: 10767, name: 'Talk' },
  { id: 10768, name: 'War & Politics' }, { id: 37, name: 'Western' },
];
const tmdbGenresFor = (mediaType) => (mediaType === 'series' ? TMDB_TV_GENRES : TMDB_GENRES);
const TMDB_RELEASE_TYPES = [
  { id: 1, name: 'Premiere' }, { id: 2, name: 'Theatrical (limited)' }, { id: 3, name: 'Theatrical' },
  { id: 4, name: 'Digital' }, { id: 5, name: 'Physical' }, { id: 6, name: 'TV' },
];
const TMDB_SORTS = [
  { value: 'release_asc', label: 'Release date ↑' }, { value: 'release_desc', label: 'Release date ↓' },
  { value: 'popularity_desc', label: 'Popularity ↓' }, { value: 'vote_desc', label: 'Rating ↓' },
  { value: 'title_asc', label: 'Title A-Z' },
];
// kind -> config field names. Explicit table (no pluralization guessing) -
// same lesson as the old worker's DISCOVER_FIELD_KEYS.
const TMDB_FIELD_KEYS = {
  genre:       { include: 'includeGenres', exclude: 'excludeGenres' },
  keyword:     { include: 'includeKeywords', exclude: 'excludeKeywords' },
  company:     { include: 'includeCompanies', exclude: 'excludeCompanies' },
  releaseType: { include: 'includeReleaseTypes', exclude: null },
  collection:  { include: 'includeCollections', exclude: 'excludeCollections' },
  network:     { include: 'includeNetworks', exclude: 'excludeNetworks' },
};
const TMDB_DIMS = [
  { kind: 'genre', label: 'Genres', hasExclude: true, isStatic: true, searchKind: null, movieOnly: false },
  { kind: 'keyword', label: 'Keywords', hasExclude: true, isStatic: false, searchKind: 'keyword', movieOnly: false },
  { kind: 'company', label: 'Companies', hasExclude: true, isStatic: false, searchKind: 'company', movieOnly: false },
  { kind: 'releaseType', label: 'Release Type', hasExclude: false, isStatic: true, searchKind: null, movieOnly: true },
  { kind: 'collection', label: 'Part of Collection', hasExclude: true, isStatic: false, searchKind: 'collection', movieOnly: true },
  { kind: 'network', label: 'Networks', hasExclude: true, isStatic: false, searchKind: 'network', movieOnly: false, seriesOnly: true },
];
// Names for the dims that carry them (keyword/company/collection/network). Genre and
// releaseType names resolve from their static option lists instead.
const TMDB_NAME_KEYS = {
  keyword:   { include: 'includeKeywordNames', exclude: 'excludeKeywordNames' },
  company:   { include: 'includeCompanyNames', exclude: 'excludeCompanyNames' },
  collection:{ include: 'includeCollectionNames', exclude: 'excludeCollectionNames' },
  network:   { include: 'includeNetworkNames', exclude: 'excludeNetworkNames' },
};
// Link-paste markers for the keyword/company/collection pickers - same
// network-bar treatment: a pasted themoviedb.org/<kind>/<id> link (or a bare
// id) resolves to an exact row via /tmdb/detail/<kind>/<id>.
const TMDB_PASTABLE = { keyword: 'keyword/', company: 'company/', collection: 'collection/' };
// Offline seed for the Networks picker: TMDB has no /search/network API and
// the worker proxies the site's undocumented typeahead route. If that fails,
// inline search matches this curated list locally. All ids live-verified
// 2026-09-14 via /3/network/{id} and show-detail networks.
const TMDB_NETWORKS_FALLBACK = [
  { id: 2, name: 'ABC' }, { id: 16, name: 'CBS' }, { id: 6, name: 'NBC' }, { id: 19, name: 'FOX' }, { id: 71, name: 'The CW' }, { id: 14, name: 'PBS' },
  { id: 88, name: 'FX' }, { id: 174, name: 'AMC' }, { id: 80, name: 'Adult Swim' }, { id: 56, name: 'Cartoon Network' }, { id: 13, name: 'Nickelodeon' }, { id: 47, name: 'Comedy Central' }, { id: 68, name: 'TBS' }, { id: 30, name: 'USA Network' }, { id: 77, name: 'Syfy' }, { id: 65, name: 'History' }, { id: 43, name: 'National Geographic' }, { id: 54, name: 'Disney Channel' }, { id: 64, name: 'Discovery' }, { id: 384, name: 'Hallmark Channel' },
  { id: 49, name: 'HBO' }, { id: 3186, name: 'HBO Max' }, { id: 67, name: 'Showtime' }, { id: 6631, name: 'Paramount+ with Showtime' }, { id: 318, name: 'STARZ' }, { id: 213, name: 'Netflix' }, { id: 1024, name: 'Prime Video' }, { id: 453, name: 'Hulu' }, { id: 2739, name: 'Disney+' }, { id: 4330, name: 'Paramount+' }, { id: 2552, name: 'Apple TV' }, { id: 3353, name: 'Peacock' }, { id: 1112, name: 'Crunchyroll' },
  { id: 4, name: 'BBC One' }, { id: 332, name: 'BBC Two' }, { id: 9, name: 'ITV1' }, { id: 26, name: 'Channel 4' },
  { id: 540, name: 'Star One' }, { id: 159, name: 'StarPlus' }, { id: 1708, name: 'Sony SAB' }, { id: 526, name: 'Zee TV' }, { id: 3919, name: 'Disney+ Hotstar' }, { id: 524, name: 'Colors' },
];
function tmdbStaticName(kind, id, mediaType) {
  const opts = kind === 'releaseType' ? TMDB_RELEASE_TYPES : tmdbGenresFor(mediaType);
  const opt = opts.find((o) => o.id === id);
  return opt ? opt.name : String(id);
}

let tmdbSearchTimer = null;

function tmdbEmptyList(mediaType) {
  return {
    discoverListId: '', name: '', mediaType: mediaType || 'movie', sort: 'release_asc', enabled: true,
    includeModes: { genre: 'and', keyword: 'and', company: 'and', collection: 'and', network: 'and' },
    includeGenres: [], excludeGenres: [],
    includeKeywords: [], includeKeywordNames: [], excludeKeywords: [], excludeKeywordNames: [],
    includeCompanies: [], includeCompanyNames: [], excludeCompanies: [], excludeCompanyNames: [],
    includeReleaseTypes: [],
    includeCollections: [], includeCollectionNames: [], excludeCollections: [], excludeCollectionNames: [],
    excludeItems: [], excludeItemNames: [],
    includeNetworks: [], includeNetworkNames: [], excludeNetworks: [], excludeNetworkNames: [],
  };
}

// ─── TMDB Discover tab ──────────────────────────────────────────────────────
// UI ported from the old worker's renderDiscoverLists/filterSectionHtml:
// named chips, collapsible filter sections with counts, global AND/Mix/OR
// pill, inline search rows, dropdown-add for static dims, eye-icon preview
// with grid/list toggle + TMDB links + caching.

const TMDB_MODE_KINDS = ['genre', 'keyword', 'company', 'collection', 'network'];
const tmdbOpenSections = new Set();
// Master fold for TMDB cards: folded by default; a list with no filters set
// stays expanded (covers brand-new lists too). UI-only Map id->bool, so the
// fold never touches the save payload or content hash. Keyed by
// discoverListId - indices shift on delete, ids don't.
const tmdbFoldState = new Map();
function tmdbHasFilters(l) {
  return ['includeGenres', 'excludeGenres', 'includeKeywords', 'excludeKeywords',
    'includeCompanies', 'excludeCompanies', 'includeReleaseTypes',
    'includeCollections', 'excludeCollections', 'includeNetworks', 'excludeNetworks'
  ].some((k) => (l[k] || []).length > 0) || (l.excludeItems || []).length > 0;
}
function tmdbFiltersCollapsed(l) {
  if (tmdbFoldState.has(l.discoverListId)) return tmdbFoldState.get(l.discoverListId);
  return tmdbHasFilters(l);
}
function toggleTmdbFold(i) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  tmdbFoldState.set(l.discoverListId, !tmdbFiltersCollapsed(l));
  // Same courtesy as collapsing a dim section: don't strand an open search
  // box inside the hidden region.
  if (tmdbFiltersCollapsed(l) && tmdbAdding && tmdbAdding.i === i) closeTmdbInlineSearch();
  else renderTmdb();
}
// One-line digest for a folded head: mode + only dims holding values.
// Keeps folded cards distinguishable without growing the head.
function tmdbFilterSummary(l, mode) {
  const parts = [mode.toUpperCase()];
  const labels = { genre: 'Genres', keyword: 'Keywords', company: 'Companies', releaseType: 'Release', collection: 'Collection', network: 'Networks' };
  TMDB_DIMS.forEach((d) => {
    if ((d.movieOnly && l.mediaType === 'series') || (d.seriesOnly && l.mediaType === 'movie')) return;
    const f = TMDB_FIELD_KEYS[d.kind];
    const n = (l[f.include] || []).length + (f.exclude ? (l[f.exclude] || []).length : 0);
    if (n > 0) parts.push(labels[d.kind] + ' ' + n);
  });
  const ex = (l.excludeItems || []).length;
  if (ex > 0) parts.push('Excluded ' + ex);
  return parts.join(' · ');
}
let tmdbAdding = null; // { i, kind, side }
let tmdbSearchResultsHtml = null;
// Sequence token for inline search: the debounce fires search N+1 while
// search N may still be in flight. Late responses from a superseded query
// are dropped instead of repainting the box and (formerly) restoring a
// stale captured value over the user's newer keystrokes.
let tmdbSearchSeq = 0;

// Paints inline-search results WITHOUT remounting the tab: touches only
// the results container, so the live input keeps its text, caret and focus
// no matter what the user types while a fetch is in flight.
function writeSearchResults(seq, html) {
  if (seq !== tmdbSearchSeq) return;
  tmdbSearchResultsHtml = html;
  const box = document.querySelector('#tabHost .search-results');
  if (box) box.innerHTML = html;
}

function tmdbModeSummary(l) {
  const values = TMDB_MODE_KINDS.map((k) => (l.includeModes[k] === 'or' ? 'or' : 'and'));
  if (values.every((v) => v === 'and')) return 'and';
  if (values.every((v) => v === 'or')) return 'or';
  return 'mixed';
}

function tmdbUrlFor(p) {
  const kind = p.type === 'series' ? 'tv' : 'movie';
  return 'https://www.themoviedb.org/' + kind + '/' + String(p.id).replace(/^tmdb:/, '');
}

function renderTmdb() {
  const host = document.getElementById('tabHost');
  const lists = state.tmdb.lists;
  const cards = lists.map((l, i) => {
    const dims = TMDB_DIMS.filter((d) => !(d.movieOnly && l.mediaType === 'series') && !(d.seriesOnly && l.mediaType === 'movie'))
      .map((dim) => tmdbDimSection(i, l, dim)).join('');
    const summary = tmdbModeSummary(l);
    const countLine = typeof l.count === 'number' ? l.count + (l.previewTruncated ? '+' : '') + ' results' : '';
    const pillHint = summary === 'mixed'
      ? "Genres, Keywords, Companies, Part of Collection, and Networks are not all set the same way - use each dimension's own AND/OR tag to adjust individually, or click AND/OR here to set them all at once."
      : summary === 'or'
        ? 'Each genre, keyword, company, release type, collection, and network is an independent source; results are unioned.'
        : "All include dimensions are AND'd into one TMDB query (often returns few or no results).";
    const folded = tmdbFiltersCollapsed(l);
    return '<div class="list-card' + (l.enabled ? '' : ' disabled') + (folded ? ' filters-collapsed' : '') + '" id="tcard-' + i + '">' +
      '<div class="card-head">' +
        '<label class="toggle"><input type="checkbox" ' + (l.enabled ? 'checked' : '') + ' onchange="toggleTmdb(' + i + ')"><span class="toggle-slider"></span></label>' +
        nameEditBlock(i, l) +
        '<button type="button" class="fold-btn" onclick="toggleTmdbFold(' + i + ')" title="' + (folded ? 'Expand filters' : 'Collapse filters') + '" aria-label="' + (folded ? 'Expand filters' : 'Collapse filters') + '" aria-expanded="' + (folded ? 'false' : 'true') + '">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>' +
        '</button>' +
        '<span class="id-chip">tmdb_discover_' + escapeAttr(l.mediaType) + '_' + escapeAttr(l.discoverListId) + '</span>' +
        // No phantom row: an empty count-line still ate the 10px head row-gap
        // plus its own 3px margin on every card. Render it only with content.
        (countLine ? '<div class="count-line">' + countLine + '</div>' : '') +
        (folded ? '<div class="filter-summary">' + escapeAttr(tmdbFilterSummary(l, summary)) + '</div>' : '') +
      '</div>' +
      '<div class="card-body">' +
        '<select onchange="updateTmdb(' + i + ', \\\'mediaType\\\', this.value)" title="Media type">' +
          '<option value="movie"' + (l.mediaType === 'movie' ? ' selected' : '') + '>Movie</option>' +
          '<option value="series"' + (l.mediaType === 'series' ? ' selected' : '') + '>Series</option>' +
        '</select>' +
        '<select onchange="updateTmdb(' + i + ', \\\'sort\\\', this.value)" title="Sort order">' +
          TMDB_SORTS.map((s) => '<option value="' + s.value + '"' + (l.sort === s.value ? ' selected' : '') + '>' + s.label + '</option>').join('') +
        '</select>' +
        // B7: vote floor only makes sense for a rating-sorted list.
        (l.sort === 'vote_desc'
          ? '<input type="number" class="vote-floor" min="1" step="10" placeholder="Min votes" ' +
            'title="Minimum TMDB vote count - hides 1-vote 10/10 titles from a rating-sorted list" ' +
            'value="' + (l.minVoteCount || '') + '" ' +
            'onchange="updateTmdb(' + i + ', \\\'minVoteCount\\\', this.value ? parseInt(this.value, 10) : null)">'
          : '') +
        '<span class="body-actions tmdb-actions">' +
          '<button class="btn-icon card-refresh" onclick="askSingleRefresh(' + i + ')" title="Refresh this list" aria-label="Refresh this list">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
          '</button>' +
          '<button class="danger" onclick="askDelete(' + i + ')">Delete</button>' +
        '</span>' +
      '</div>' +
      (l.sort === 'title_asc' && l.mediaType === 'series'
        ? '<div class="sort-fallback-note">Title (A-Z) is not supported by TMDB for series - showing Popularity instead.</div>'
        : '') +
      // Master fold region: combine-modes + dims + excluded titles + the
      // zero-filter note. Sort note, preview and errors render outside so
      // they stay visible on a folded card; the eye opens preview WITHOUT
      // unfolding (toggleTmdbPreview never touches the fold state).
      '<div class="tmdb-filters">' +
      '<div class="include-mode-row">' +
        '<span class="members-label">Combine includes</span>' +
        '<div class="mode-toggle" data-mode="' + summary + '" role="group" aria-label="Combine include filters">' +
          '<div class="mode-toggle-thumb" aria-hidden="true"></div>' +
          '<button type="button" class="mode-toggle-btn' + (summary === 'and' ? ' active' : '') + '" onclick="setTmdbAllModes(' + i + ', \\\'and\\\')" title="Set every dimension to AND - a movie must match ALL of them at once">AND</button>' +
          '<button type="button" class="mode-toggle-btn mode-toggle-mixed" disabled title="Mix - dimensions are not all set the same way; see each dimension tag">Mix</button>' +
          '<button type="button" class="mode-toggle-btn' + (summary === 'or' ? ' active' : '') + '" onclick="setTmdbAllModes(' + i + ', \\\'or\\\')" title="Set every dimension to OR - a movie matching ANY of them appears in the catalog">OR</button>' +
        '</div>' +
        '<span class="include-mode-hint">' + pillHint + '</span>' +
      '</div>' +
      dims +
      excludedItemsSection(i, l) +
      // A1: persistent education for the zero-filter footgun.
      (!(l.includeGenres || []).length && !(l.includeKeywords || []).length &&
        !(l.includeCompanies || []).length && !(l.includeReleaseTypes || []).length &&
        !(l.includeCollections || []).length && !(l.includeNetworks || []).length
        ? '<div class="sort-fallback-note">No filters yet - this would match the entire TMDB database.</div>'
        : '') +
      '</div>' +
      (l.previewOpen ? tmdbPreviewHtml(i, l) : '') +
      '<div class="card-error" id="tcardError-' + i + '"></div>' +
    '</div>';
  }).join('');

  document.getElementById('headerTitle').textContent = 'TMDB List';
  const toolbar = '<div class="scraper-toolbar"><button class="secondary" onclick="openStatus()">Status</button></div>';
  const emptyHint = lists.length ? '' : '<div class="official-note">No TMDB discover lists yet - add your first below.</div>';
  const trigger = lists.length
    ? '<button class="btn-create-list" id="tmdbCreateBtn" onclick="showTmdbCreate()">' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' +
      'Add Discover List</button>'
    : '';
  const createOpen = lists.length ? ' style="display:none"' : ' style="display:flex"';
  const createRow =
    '<div class="create-slot">' + trigger +
      '<div class="create-form inline" id="tmdbCreateRow"' + createOpen + '>' +
        '<label class="field field-name"><span class="field-label">Name</span><input class="name-input" id="tmdbCreateNameInput" placeholder="Name - e.g. 80s Horror" spellcheck="false"></label>' +
        '<label class="field field-mtype"><span class="field-label">Media type</span><select id="tmdbCreateTypeSelect"><option value="movie">Movie</option><option value="series">Series</option></select></label>' +
        '<span class="body-actions"><button onclick="confirmCreateTmdb()">Add</button><button type="button" class="secondary" onclick="hideTmdbCreate()">Cancel</button></span>' +
      '</div>' +
    '</div>';

  host.innerHTML = toolbar + cards + emptyHint + createRow;
  applyDisabledState();

  if (tmdbAdding) {
    const inp = document.getElementById('tmdbInlineInput');
    if (inp) { inp.focus(); }
  }
}

function showTmdbCreate() {
  const btn = document.getElementById('tmdbCreateBtn');
  const row = document.getElementById('tmdbCreateRow');
  if (!btn || !row) return;
  btn.style.display = 'none';
  row.style.display = 'flex';
  document.getElementById('tmdbCreateNameInput').focus();
}
function hideTmdbCreate() {
  const btn = document.getElementById('tmdbCreateBtn');
  const row = document.getElementById('tmdbCreateRow');
  if (!btn || !row) return;
  btn.style.display = '';
  row.style.display = 'none';
}
async function confirmCreateTmdb() {
  const name = document.getElementById('tmdbCreateNameInput').value.trim();
  if (!name) { setStatus('List needs a name.', 'error'); return; }
  const mediaType = document.getElementById('tmdbCreateTypeSelect').value;
  // Same name is fine across media types - the catalog id embeds the type
  // (tmdb_discover_<mediaType>_<id>), so Stremio sees them as distinct.
  if (state.tmdb.lists.some((l) => l.name.toLowerCase() === name.toLowerCase() && l.mediaType === mediaType)) {
    setStatus('A ' + mediaType + ' list with that name already exists.', 'error');
    return;
  }
  // Server generates the same shape on save if blank; generate here so the
  // card shows a stable id immediately and re-saves keep it.
  let id;
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name + ':' + Date.now()));
    const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    id = '';
    for (let i = 0; i < 8; i++) id += chars[parseInt(hex[i], 16) % chars.length];
  } catch (e) {
    id = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  }
  const fresh = tmdbEmptyList(mediaType);
  fresh.discoverListId = id;
  fresh.name = name;
  state.tmdb.lists.push(fresh);
  hideTmdbCreate();
  renderTmdb();
  setStatus('List added. Expand a filter section below to start narrowing it down, then press Save to generate it.', 'ok');
}

function toggleTmdb(i) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  l.enabled = !l.enabled;
  // UI-F10: toggling off closes the card's open rename (see toggleList).
  if (!l.enabled && listNameEditIndex === i) listNameEditIndex = -1;
  renderTmdb();
}

function updateTmdb(i, key, value) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  l[key] = value;
  if (key === 'mediaType') {
    // B4: movie-only selections must not survive a type switch - TV genre
    // ids are a different id space, and release types / collections don't
    // apply to series at all. Keywords and companies are type-neutral.
    l.includeGenres = [];
    l.excludeGenres = [];
    l.includeReleaseTypes = [];
    l.includeCollections = [];
    l.includeCollectionNames = [];
    l.excludeCollections = [];
    l.excludeCollectionNames = [];
    // Owner feature: excluded title ids are type-bound (TMDB movie 12345 is
    // NOT tv 12345) - stale ids would silently filter the other type.
    l.excludeItems = [];
    l.excludeItemNames = [];
    // Networks are series-only (movie discover ignores with_networks
    // silently) - never carry them across a type switch.
    l.includeNetworks = [];
    l.includeNetworkNames = [];
    l.excludeNetworks = [];
    l.excludeNetworkNames = [];
    delete l.count;
    invalidateTmdbPreview(l);
    setStatus('Media type changed - genre, release-type, collection, network, and excluded-title filters were cleared.', 'ok');
    if (l.previewOpen) { loadTmdbPreview(i); return; }
    renderTmdb();
    return;
  }
  if (key === 'sort') {
    delete l.count;
    if (l.previewOpen) { loadTmdbPreview(i); return; }
  }
  renderTmdb();
}

function setTmdbAllModes(i, mode) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  l.includeModes = { genre: mode, keyword: mode, company: mode, collection: mode, network: mode };
  invalidateTmdbPreview(l);
  renderTmdb();
}

function setTmdbMode(i, kind, mode) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  // Owner: a disabled card's controls must all be dead. The AND/OR pills are
  // spans (no disabled attribute) - programmatic clicks still fire their
  // inline onclick, so the guard lives here at the handler.
  if (!l.enabled) return;
  l.includeModes[kind] = mode;
  invalidateTmdbPreview(l);
  renderTmdb();
}

function toggleTmdbSection(i, kind) {
  const key = i + ':' + kind;
  if (tmdbOpenSections.has(key)) tmdbOpenSections.delete(key);
  else tmdbOpenSections.add(key);
  if (tmdbAdding && tmdbAdding.i === i && tmdbAdding.kind === kind) closeTmdbInlineSearch();
  else renderTmdb();
}

function addTmdbStatic(i, kind, field, valueStr) {
  if (!valueStr) return;
  const id = parseInt(valueStr, 10);
  const l = state.tmdb.lists[i];
  if (!l || l[TMDB_FIELD_KEYS[kind][field]].includes(id)) return;
  l[TMDB_FIELD_KEYS[kind][field]].push(id);
  invalidateTmdbPreview(l);
  renderTmdb();
}

function removeTmdbId(i, kind, field, id) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  const key = TMDB_FIELD_KEYS[kind][field];
  const idx = l[key].indexOf(id);
  // B12: both splices share one idx !== -1 guard - an unguarded names splice
  // would delete the last name whenever indexOf misses.
  if (idx !== -1) {
    l[key].splice(idx, 1);
    const namesKey = TMDB_NAME_KEYS[kind] && TMDB_NAME_KEYS[kind][field];
    if (namesKey && l[namesKey]) l[namesKey].splice(idx, 1);
  }
  invalidateTmdbPreview(l);
  renderTmdb();
}

// ── Owner feature: per-title exclude (preview ✕ + Excluded Titles section) ──

function excludeTmdbItem(i, id, name) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  // Owner rule: dead controls on disabled cards.
  if (!l.enabled) return;
  if (!l.excludeItems) { l.excludeItems = []; l.excludeItemNames = []; }
  if (l.excludeItems.includes(id)) return;
  l.excludeItems.push(id);
  l.excludeItemNames.push(name);
  // Remove instantly from the cached preview - no refetch round-trip; the
  // server endpoint filters excludeItems on the next load anyway.
  if (Array.isArray(l.previewItems)) {
    l.previewItems = l.previewItems.filter((p) => p.id !== id);
    if (typeof l.count === 'number') l.count = l.previewItems.length;
  }
  // Owner fix: surgical DOM update instead of renderTmdb() - the full tab
  // rebuild reset scroll, so removing the last preview item flung the
  // operator back to the start after every click. Same container node
  // survives, scroll position never moves, removals chain uninterrupted.
  const card = document.getElementById('tcard-' + i);
  if (!card) { renderTmdb(); return; }
  const row = card.querySelector('[data-pid="' + id + '"]');
  if (row) row.remove();
  card.querySelectorAll('.preview-list-num').forEach((el, k) => { el.textContent = (k + 1) + '.'; });
  const container = card.querySelector('.preview-scroll, .preview-list');
  if (container && Array.isArray(l.previewItems) && l.previewItems.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'preview-msg';
    empty.textContent = 'No results found.';
    container.replaceWith(empty);
  }
  const cl = card.querySelector('.card-head .count-line');
  if (cl && typeof l.count === 'number') {
    cl.textContent = l.count + (l.previewTruncated ? '+' : '') + ' results';
  }
  // Rebuild just the Excluded Titles section so the new chip shows. Skipped
  // while the item search is open on this card - the swap would destroy the
  // live input the operator is typing in.
  if (!(tmdbAdding && tmdbAdding.i === i && tmdbAdding.kind === 'item')) {
    const sec = document.getElementById('excl-section-' + i);
    if (sec) sec.outerHTML = excludedItemsSection(i, l);
  }
  refreshDirtyUI();
}

function removeExcludedTmdbItem(i, id) {
  const l = state.tmdb.lists[i];
  if (!l || !Array.isArray(l.excludeItems)) return;
  const idx = l.excludeItems.indexOf(id);
  if (idx !== -1) {
    l.excludeItems.splice(idx, 1);
    if (Array.isArray(l.excludeItemNames)) l.excludeItemNames.splice(idx, 1);
  }
  invalidateTmdbPreview(l);
  renderTmdb();
}

function openTmdbInlineSearch(i, kind, side) {
  // Owner: dead controls on disabled cards - the +Add chips are spans, so
  // the disabled guard lives here.
  if (state.tmdb.lists[i] && !state.tmdb.lists[i].enabled) return;
  tmdbAdding = { i, kind, side };
  tmdbSearchSeq++; // invalidate any in-flight result from a previous search
  tmdbSearchResultsHtml = null;
  renderTmdb();
  const input = document.getElementById('tmdbInlineInput');
  if (input) input.focus();
}
function closeTmdbInlineSearch() {
  tmdbAdding = null;
  tmdbSearchSeq++; // late async paints must not repopulate a closed box
  tmdbSearchResultsHtml = null;
  renderTmdb();
}

async function runTmdbInlineSearch() {
  if (!tmdbAdding) return;
  const input = document.getElementById('tmdbInlineInput');
  if (!input) return;
  const q = input.value.trim();
  if (tmdbSearchTimer) clearTimeout(tmdbSearchTimer);
  // Bare ids are valid input for the network bar and the pastable
  // keyword/company/collection bars - let a single digit through so
  // company 1 (Lucasfilm) etc. resolve instead of clearing the results.
  const idEntryKind = tmdbAdding.kind === 'network' || !!TMDB_PASTABLE[tmdbAdding.kind];
  if (q.length < 2 && !(idEntryKind && /^[0-9]$/.test(q))) {
    tmdbSearchSeq++;
    writeSearchResults(tmdbSearchSeq, '');
    return;
  }
  tmdbSearchTimer = setTimeout(async () => {
    const seq = ++tmdbSearchSeq;
    let netId = NaN;
    let resultHtml = '';
    try {
      // 'item' searches titles (type-scoped) for the Excluded Titles section;
      // keyword/company/collection keep their own TMDB search endpoints.
      const isItem = tmdbAdding.kind === 'item';
      const isNet = tmdbAdding.kind === 'network';
      const pastableMarker = TMDB_PASTABLE[tmdbAdding.kind] || null;
      const searchKind = isItem ? 'title' : tmdbAdding.kind;
      const typeQs = isItem ? '&type=' + encodeURIComponent((state.tmdb.lists[tmdbAdding.i] || {}).mediaType || 'movie') : '';
      if (isNet) {
        netId = tmdbNetworkIdFromQuery(q);
        // A pasted themoviedb.org/network link is pure id input - the URL
        // text is meaningless to fuzzy search, resolve the id directly.
        if (q.indexOf('themoviedb.org') !== -1) {
          const urlRow = Number.isInteger(netId) ? await networkIdRowHtml(netId, false) : '';
          writeSearchResults(seq, urlRow || '<div class="empty-msg">Not a TMDB network link.</div>');
          return;
        }
      }
      if (pastableMarker && q.indexOf('themoviedb.org') !== -1) {
        // Same pure-id treatment as the Networks bar: a pasted
        // themoviedb.org/<kind> link skips fuzzy search entirely. A parsed
        // id that TMDB won't resolve is a lookup failure, NOT a bad link -
        // say so and offer a retry instead of the misleading rejection.
        const pastedId = tmdbPastedIdFromQuery(q, pastableMarker);
        if (!Number.isInteger(pastedId)) {
          writeSearchResults(seq, '<div class="empty-msg">Not a TMDB ' + tmdbAdding.kind + ' link.</div>');
          return;
        }
        const urlRow = await tmdbDetailRowHtml(tmdbAdding.kind, pastedId, false);
        writeSearchResults(seq, urlRow || '<div class="empty-msg">TMDB did not resolve #' + pastedId + '. ' +
          '<button type="button" class="secondary" style="font-size:11px;padding:2px 8px;" onclick="runTmdbInlineSearchNow()">Retry</button></div>');
        return;
      }
      const res = await fetch(ORIGIN + '/tmdb/search-' + searchKind + '?query=' + encodeURIComponent(q) + typeQs);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const l = state.tmdb.lists[tmdbAdding.i];
      const idsKey = isItem
        ? 'excludeItems'
        : TMDB_FIELD_KEYS[tmdbAdding.kind][tmdbAdding.side];
      const excl = tmdbAdding.side === 'exclude';
      const rowHtml = (r) => {
        const already = l && (l[idsKey] || []).includes(r.id);
        return '<div class="result-item' + (already ? ' disabled' : '') + '"' +
          (already ? '' : ' onclick="pickTmdbResult(' + tmdbAdding.i + ',\\\'' + tmdbAdding.kind + '\\\',\\\'' + tmdbAdding.side + '\\\',' + r.id + ',\\\'' + escapeForOnclick(r.name + (r.year ? ' (' + r.year + ')' : '')) + '\\\')"') + '>' +
          (r.poster ? '<img class="result-thumb' + (isNet ? ' result-thumb-wide' : '') + '" src="' + escapeAttr(r.poster) + '">' : '<div class="result-thumb-placeholder' + (isNet ? ' result-thumb-wide' : '') + '">⬚</div>') +
          '<div><div class="result-title">' + escapeAttr(r.name) + (r.year ? ' (' + escapeAttr(r.year) + ')' : '') + '</div>' +
          '<div class="result-meta">' + (already ? (excl ? 'Already excluded' : 'Already added') : (excl ? 'Click to exclude' : 'Click to add')) + '</div></div></div>';
      };
      let rows = data.results.map(rowHtml).join('');
      // Networks share ONE bar: a pure-numeric query also resolves as an
      // exact TMDB network id (API proxy, independent of the site route).
      // Keyword/company/collection bars do the same via /tmdb/detail.
      if (isNet && Number.isInteger(netId)) {
        rows = await networkIdRowHtml(netId, data.results.some((r) => r.id === netId)) + rows;
      }
      if (pastableMarker) {
        const bareId = tmdbPastedIdFromQuery(q, pastableMarker);
        if (Number.isInteger(bareId)) {
          rows = await tmdbDetailRowHtml(tmdbAdding.kind, bareId, data.results.some((r) => r.id === bareId)) + rows;
        }
      }
      resultHtml = rows || '<div class="empty-msg">No results found.</div>';
    } catch (e) {
      // The Networks search is a proxied undocumented site route - if it
      // breaks, match the offline seed list so the picker keeps working.
      // The numeric-id row uses the API proxy and still works meanwhile.
      if (tmdbAdding && tmdbAdding.kind === 'network') {
        const idRow = Number.isInteger(netId) ? await networkIdRowHtml(netId, false) : '';
        const fb = networkFallbackResultsHtml(q);
        if (idRow) {
          resultHtml = fb.indexOf('result-item') === -1 ? idRow : idRow + fb;
        } else {
          // Both the site search AND the id-resolver failed - almost always
          // a transient upstream hiccup, so offer a one-click retry.
          resultHtml = '<div class="empty-msg">Network lookup failed. ' +
            '<button type="button" class="secondary" style="font-size:11px;padding:2px 8px;" onclick="runTmdbInlineSearchNow()">Retry</button></div>';
        }
      } else if (tmdbAdding && TMDB_PASTABLE[tmdbAdding.kind]) {
        // Fuzzy search failed but the API id-resolver is independent - a
        // pasted link or bare id may still resolve.
        const kind = tmdbAdding.kind;
        const pid = tmdbPastedIdFromQuery(q, TMDB_PASTABLE[kind]);
        const idRow = Number.isInteger(pid) ? await tmdbDetailRowHtml(kind, pid, false) : '';
        resultHtml = idRow || '<div class="empty-msg">Search failed: ' + escapeAttr(e.message) + '</div>';
      } else {
        resultHtml = '<div class="empty-msg">Search failed: ' + escapeAttr(e.message) + '</div>';
      }
    }
    writeSearchResults(seq, resultHtml);
  }, 400);
}

// Guard against a search closed while its debounce was queued: open/close
// bump tmdbSearchSeq, so the fired body's stale seq check discards itself.
function pickTmdbResult(i, kind, side, id, name) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  if (kind === 'item') {
    if (!l.excludeItems) { l.excludeItems = []; l.excludeItemNames = []; }
    if ((l.excludeItems || []).includes(id)) { setStatus('That is already excluded.', 'error'); return; }
    l.excludeItems.push(id);
    l.excludeItemNames.push(name);
    invalidateTmdbPreview(l);
    closeTmdbInlineSearch();
    return;
  }
  const idsKey = TMDB_FIELD_KEYS[kind][side];
  const namesKey = TMDB_NAME_KEYS[kind][side];
  // Older saved lists predate a dimension's arrays - initialize lazily so
  // the first pick never reads undefined.includes().
  if (!Array.isArray(l[idsKey])) { l[idsKey] = []; l[namesKey] = []; }
  if (l[idsKey].includes(id)) { setStatus('That is already added.', 'error'); return; }
  l[idsKey].push(id);
  l[namesKey].push(name);
  invalidateTmdbPreview(l);
  closeTmdbInlineSearch();
}

// Old worker's escapeForOnclick - escapeAttr alone mangles apostrophes when
// the string lands inside a JS string literal in an attribute.
function escapeForOnclick(str) {
  return escapeAttr(str).replace(/'/g, "\\'");
}

function tmdbDimSection(i, l, dim) {
  if (dim.movieOnly && l.mediaType === 'series') return '';
  const keys = TMDB_FIELD_KEYS[dim.kind];
  const nameKeys = TMDB_NAME_KEYS[dim.kind];
  const hasMode = dim.kind !== 'releaseType';
  const mode = l.includeModes[dim.kind] || 'and';
  const isOpen = tmdbOpenSections.has(i + ':' + dim.kind);
  const totalCount = [keys.include, keys.exclude].filter(Boolean)
    .reduce((n, f) => n + (l[f] || []).length, 0);

  const chipRow = (field, label, cls) => {
    const ids = l[keys[field]] || [];
    const names = nameKeys ? (l[nameKeys[field]] || []) : null;
    const chips = ids.map((id, idx) => {
      const shown = dim.isStatic ? tmdbStaticName(dim.kind, id, l.mediaType) : (names[idx] != null ? names[idx] : String(id));
      return '<span class="' + cls + '">' + escapeAttr(shown) +
        '<button type="button" class="chip-remove" onclick="removeTmdbId(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + field + '\\\',' + id + ')" title="Remove" aria-label="Remove ' + escapeAttr(shown) + '">×</button></span>';
    }).join('');
    const addingHere = tmdbAdding && tmdbAdding.i === i && tmdbAdding.kind === dim.kind && tmdbAdding.side === field;
    let adder;
    if (dim.isStatic) {
      const opts = (dim.kind === 'releaseType' ? TMDB_RELEASE_TYPES : tmdbGenresFor(l.mediaType))
        .filter((o) => !ids.includes(o.id));
      adder = '<select class="exclude-genre-select-inline" onchange="addTmdbStatic(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + field + '\\\',this.value);this.value=\\'\\'">' +
        '<option value="">+ ' + (field === 'include' ? 'Add' : 'Exclude') + '</option>' +
        opts.map((o) => '<option value="' + o.id + '">' + escapeAttr(o.name) + '</option>').join('') +
        '</select>';
    } else if (!addingHere) {
      adder = cls === 'member-chip'
        ? '<span class="member-chip member-chip-add" onclick="openTmdbInlineSearch(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + field + '\\\')">+ Add</span>'
        : '<span class="exclude-chip-add" onclick="openTmdbInlineSearch(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + field + '\\\')">+ Exclude</span>';
    } else {
      adder = '';
    }
    return '<div class="members-label" style="margin-top:8px;">' + label + (dim.hasExclude ? ' (any of these)' : '') + '</div>' +
      '<div class="members-chips">' + chips +
        (ids.length === 0 ? '<span class="members-empty">' + (cls === 'member-chip' ? 'None yet' : 'Nothing excluded') + '</span>' : '') +
        adder + '</div>' +
      (!dim.isStatic && addingHere ? tmdbInlineSearchHtml(i, dim, field) : '');
  };

  return '<div class="tmdb-dim">' +
    '<div class="exclude-label"><button type="button" class="exclude-label-toggle" onclick="toggleTmdbSection(' + i + ',\\\'' + dim.kind + '\\\')" aria-expanded="' + (isOpen ? 'true' : 'false') + '">' +
      '<span class="filter-label">' + dim.label + (totalCount > 0 ? ' (' + totalCount + ')' : '') + '</span>' +
      '<svg class="exclude-chevron' + (isOpen ? ' open' : '') + '" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
    '</button>' +
      (hasMode ? '<span class="dim-mode-tag" role="button" tabindex="0" onclick="setTmdbMode(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + (mode === 'or' ? 'and' : 'or') + '\\\')" onkeydown="if(event.key===\\\'Enter\\\'||event.key===\\\' \\\'){event.preventDefault();setTmdbMode(' + i + ',\\\'' + dim.kind + '\\\',\\\'' + (mode === 'or' ? 'and' : 'or') + '\\\')}" aria-label="Set ' + dim.label + ' combination to ' + (mode === 'or' ? 'AND' : (dim.kind === 'collection' ? 'ANY OF' : 'OR')) + '" title="' + (mode === 'or'
        ? 'OR - this selection becomes its own source, unioned with everything else (click to switch to AND)'
        : dim.kind === 'collection'
          ? 'ANY OF - a title matches if it belongs to ANY selected collection; members are unioned, then narrowed by the other sources (click to switch to OR)'
          : 'AND - this selection narrows every other source instead of being one of its own (click to switch to OR)') + '">' + (mode === 'or' ? 'OR' : (dim.kind === 'collection' ? 'ANY OF' : 'AND')) + '</span>' : '') +
    '</div>' +
    (isOpen
      ? chipRow('include', 'Include', 'member-chip') + (dim.hasExclude ? chipRow('exclude', 'Exclude', 'exclude-chip') : '')
      : '') +
  '</div>';
}

// Owner feature: "Excluded Titles" section - per-list excludeItems/excludeItemNames
// chips (red, .exclude-chip style) + inline title search for manual adds.
// Collapsible like the dimension sections, keyed 'item' in tmdbOpenSections.
function excludedItemsSection(i, l) {
  const isOpen = tmdbOpenSections.has(i + ':item');
  const ids = l.excludeItems || [];
  const names = l.excludeItemNames || [];
  const adding = tmdbAdding && tmdbAdding.i === i && tmdbAdding.kind === 'item';
  const chips = ids.map((id, idx) => {
    const shown = names[idx] != null ? names[idx] : String(id);
    return '<span class="exclude-chip">' + escapeAttr(shown) +
      '<button type="button" class="chip-remove" onclick="removeExcludedTmdbItem(' + i + ',' + id + ')" title="Remove" aria-label="Remove ' + escapeAttr(shown) + '">×</button></span>';
  }).join('');
  const adder = adding
    ? ''
    : '<span class="exclude-chip-add" onclick="openTmdbInlineSearch(' + i + ',\\\'item\\\',\\\'exclude\\\')">+ Exclude</span>';
  return '<div class="tmdb-dim" id="excl-section-' + i + '">' +
    '<div class="exclude-label"><button type="button" class="exclude-label-toggle" onclick="toggleTmdbSection(' + i + ',\\\'item\\\')" aria-expanded="' + (isOpen ? 'true' : 'false') + '">' +
      '<span class="filter-label">Excluded Titles' + (ids.length > 0 ? ' (' + ids.length + ')' : '') + '</span>' +
      '<svg class="exclude-chevron' + (isOpen ? ' open' : '') + '" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
    '</button></div>' +
    (isOpen
      ? '<div class="members-label" style="margin-top:8px;">Excluded (never appear in this list)</div>' +
        '<div class="members-chips">' + chips +
          (ids.length === 0 ? '<span class="members-empty">Nothing excluded</span>' : '') + adder + '</div>' +
          (adding ? excludedItemsSearchHtml(i) : '')
      : '') +
  '</div>';
}

function excludedItemsSearchHtml(i) {
  return '<div class="inline-add-search">' +
    '<div class="search-row">' +
      '<div class="search-input-wrap">' +
        '<input class="search-input" id="tmdbInlineInput" type="text" placeholder="Search for a title…" autocomplete="off" spellcheck="false"' +
          ' oninput="runTmdbInlineSearch()"' +
          ' onkeydown="if(event.key===&quot;Escape&quot;)closeTmdbInlineSearch();">' +
        '<span class="search-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></span>' +
      '</div>' +
      '<button onclick="runTmdbInlineSearchNow()">Add</button>' +
      '<button class="secondary" onclick="closeTmdbInlineSearch()">Cancel</button>' +
    '</div>' +
    '<div class="search-results">' + (tmdbSearchResultsHtml || '') + '</div>' +
  '</div>';
}

function tmdbInlineSearchHtml(i, dim, side) {
  const placeholder = { keyword: 'Search keywords… or paste id / themoviedb.org link', company: 'Search companies… or paste id / themoviedb.org link', collection: 'Search collections… or paste id / themoviedb.org link', network: 'Search a network by name… or paste its id / themoviedb.org link' }[dim.searchKind] || 'Search…';
  return '<div class="inline-add-search">' +
    '<div class="search-row">' +
      '<div class="search-input-wrap">' +
        '<input class="search-input" id="tmdbInlineInput" type="text" placeholder="' + placeholder + '" autocomplete="off" spellcheck="false"' +
          ' oninput="runTmdbInlineSearch()"' +
          ' onkeydown="if(event.key===&quot;Escape&quot;)closeTmdbInlineSearch();">' +
        '<span class="search-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></span>' +
      '</div>' +
      '<button onclick="runTmdbInlineSearchNow()">Add</button>' +
      '<button class="secondary" onclick="closeTmdbInlineSearch()">Cancel</button>' +
    '</div>' +
    '<div class="search-results">' + (tmdbSearchResultsHtml || '') + '</div>' +
  '</div>';
}

// Offline seed match for the Networks picker when the search proxy fails.
function networkFallbackResultsHtml(q) {
  const l = state.tmdb.lists[tmdbAdding.i];
  const idsKey = TMDB_FIELD_KEYS.network[tmdbAdding.side];
  const matches = TMDB_NETWORKS_FALLBACK.filter((n) => n.name.toLowerCase().includes(q.toLowerCase()));
  if (matches.length === 0) return '<div class="empty-msg">No matches - type a TMDB network id instead.</div>';
  return matches.map((r) => {
    const already = l && (l[idsKey] || []).includes(r.id);
    return '<div class="result-item' + (already ? ' disabled' : '') + '"' +
      (already ? '' : ' onclick="pickTmdbResult(' + tmdbAdding.i + ',\\\'' + 'network' + '\\\',\\\'' + tmdbAdding.side + '\\\',' + r.id + ',\\\'' + escapeForOnclick(r.name) + '\\\')"') + '>' +
      '<div><div class="result-title">' + escapeAttr(r.name) + '</div>' +
      '<div class="result-meta">' + (already ? 'Already added' : 'Click to add') + '</div></div></div>';
  }).join('');
}

// Exact-id row for the shared Networks search bar: resolves via the
// /tmdb/network/{id} API proxy (works even when the site search route is
// down). Returns '' when unresolvable or already shown by the fuzzy list.
// Regex NOTE: this file renders inside one giant template literal - raw
// backslash escapes get eaten in transit, so ALL regexes here use [0-9]
// style classes, never \d.
function tmdbNetworkIdFromQuery(q) {
  var s = String(q).trim().toLowerCase();
  var cut = s.indexOf("/network/");
  if (cut !== -1) {
    s = s.slice(cut + 9);
  } else if (s.indexOf("themoviedb.org") !== -1) {
    var t = s.split("themoviedb.org/")[1] || "";
    if (t.indexOf("network/") === 0) { s = t.slice(8); } else { return NaN; }
  }
  s = s.split(/[?#]/)[0].split(/[-_/]/)[0];
  return /^[0-9]{1,8}$/.test(s) ? parseInt(s, 10) : NaN;
}

async function networkIdRowHtml(id, inResults) {
  if (inResults) return '';
  try {
    const data = await (await fetch(ORIGIN + '/tmdb/network/' + id)).json();
    if (!data || data.error || !data.id) return '';
    const l = state.tmdb.lists[tmdbAdding.i];
    const idsKey = TMDB_FIELD_KEYS.network[tmdbAdding.side];
    const already = l && (l[idsKey] || []).includes(data.id);
    const excl = tmdbAdding.side === 'exclude';
    return '<div class="result-item' + (already ? ' disabled' : '') + '"' +
      (already ? '' : ' onclick="pickTmdbResult(' + tmdbAdding.i + ',\\\'network\\\',\\\'' + tmdbAdding.side + '\\\',' + data.id + ',\\\'' + escapeForOnclick(data.name) + '\\\')"') + '>' +
      (data.logo ? '<img class="result-thumb result-thumb-wide" src="' + escapeAttr(data.logo) + '">' : '<div class="result-thumb-placeholder result-thumb-wide">⬚</div>') +
      '<div><div class="result-title">' + escapeAttr(data.name) + ' · #' + data.id + '</div>' +
      '<div class="result-meta">' + (already ? (excl ? 'Already excluded' : 'Already added') : 'Exact network id - click to add') + '</div></div></div>';
  } catch { return ''; }
}

// Pasted-link parser for the keyword/company/collection pickers - same shape
// as tmdbNetworkIdFromQuery: sniff /<kind>/ in pasted text, strip ?# and the
// -slug tail, validate digits. Regex NOTE ([0-9] classes only) applies here
// too - this file renders inside one giant template literal.
function tmdbPastedIdFromQuery(q, marker) {
  var s = String(q).trim().toLowerCase();
  var cut = s.indexOf('/' + marker);
  if (cut !== -1) {
    s = s.slice(cut + marker.length + 1);
  } else if (s.indexOf('themoviedb.org') !== -1) {
    var t = s.split('themoviedb.org/')[1] || '';
    if (t.indexOf(marker) === 0) { s = t.slice(marker.length); } else { return NaN; }
  }
  s = s.split(/[?#]/)[0].split(/[-_/]/)[0];
  return /^[0-9]{1,8}$/.test(s) ? parseInt(s, 10) : NaN;
}

// Exact-id row for the keyword/company/collection search bars: resolves via
// the /tmdb/detail/<kind>/<id> API proxy. Company rows show the logo in the
// wide box, collection rows the poster, keyword rows are text-only (TMDB
// exposes no keyword image). Returns '' when unresolvable or already shown.
async function tmdbDetailRowHtml(kind, id, inResults) {
  if (inResults) return '';
  try {
    const data = await (await fetch(ORIGIN + '/tmdb/detail/' + kind + '/' + id)).json();
    if (!data || data.error || !data.id) return '';
    const l = state.tmdb.lists[tmdbAdding.i];
    const idsKey = TMDB_FIELD_KEYS[kind][tmdbAdding.side];
    const already = l && (l[idsKey] || []).includes(data.id);
    const excl = tmdbAdding.side === 'exclude';
    const thumb = data.image
      ? '<img class="result-thumb' + (data.wide ? ' result-thumb-wide' : '') + '" src="' + escapeAttr(data.image) + '">'
      : '<div class="result-thumb-placeholder">⬚</div>';
    return '<div class="result-item' + (already ? ' disabled' : '') + '"' +
      (already ? '' : ' onclick="pickTmdbResult(' + tmdbAdding.i + ',\\\'' + kind + '\\\',\\\'' + tmdbAdding.side + '\\\',' + data.id + ',\\\'' + escapeForOnclick(data.name) + '\\\')"') + '>' +
      thumb +
      '<div><div class="result-title">' + escapeAttr(data.name) + ' · #' + data.id + '</div>' +
      '<div class="result-meta">' + (already ? (excl ? 'Already excluded' : 'Already added') : 'Exact ' + kind + ' id - click to add') + '</div></div></div>';
  } catch { return ''; }
}

function runTmdbInlineSearchNow() {
  if (tmdbSearchTimer) clearTimeout(tmdbSearchTimer);
  runTmdbInlineSearch();
}

function invalidateTmdbPreview(l) {
  delete l.previewItems;
  delete l.count;
  if (l.previewOpen) loadTmdbPreview(state.tmdb.lists.indexOf(l));
}

function toggleTmdbPreview(i) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  l.previewOpen = !l.previewOpen;
  if (l.previewOpen && !l.previewItems) loadTmdbPreview(i);
  else renderTmdb();
}

function toggleTmdbPreviewView(i) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  // Owner: dead controls on disabled cards (span toggle, no disabled attr).
  if (!l.enabled) return;
  l.previewViewMode = (l.previewViewMode || 'grid') === 'grid' ? 'list' : 'grid';
  renderTmdb();
}

async function loadTmdbPreview(i) {
  const l = state.tmdb.lists[i];
  if (!l) return;
  l.previewLoading = true;
  l.previewError = null;
  renderTmdb();
  try {
    // B13: preview keys are UI-only state - posting them bloats the payload
    // for nothing (and previewItems can be hundreds of KB after a fetch).
    const { previewOpen, previewLoading, previewError, previewItems, previewTruncated, count, ...configOnly } = l;
    const res = await fetch(ORIGIN + '/tmdb/preview-discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(configOnly),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    l.previewItems = data.items;
    l.previewTruncated = !!data.truncated;
    l.count = data.items.length;
  } catch (e) {
    l.previewError = 'Could not load results: ' + e.message;
  } finally {
    l.previewLoading = false;
    renderTmdb();
  }
}

function tmdbPreviewHtml(i, l) {
  const isGrid = (l.previewViewMode || 'grid') === 'grid';
  // F33: preview metas carry year:'' when dateless - count them for the note
  // below (no server change needed).
  const dateless = (l.previewItems || []).filter((p) => !p.year).length;
  let body;
  if (l.previewLoading) body = '<div class="preview-msg">Loading…</div>';
  else if (l.previewError) body = '<div class="preview-msg error">' + escapeAttr(l.previewError) + '</div>';
  else if (!(l.previewItems || []).length) body = '<div class="preview-msg">No results found.</div>';
  else if (!isGrid) {
    body = '<div class="preview-list">' + l.previewItems.map((p, idx) =>
      '<div class="preview-list-item" data-pid="' + p.id + '">' +
        '<span class="preview-list-num">' + (idx + 1) + '.</span>' +
        '<span class="preview-list-name">' + escapeAttr(p.name) + (p.year ? ' (' + escapeAttr(p.year) + ')' : '') + '</span>' +
        '<a class="icon-btn preview-list-link" href="' + tmdbUrlFor(p) + '" target="_blank" rel="noopener noreferrer" title="Open on TMDB">' +
          '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></a>' +
        '<button type="button" class="icon-btn preview-list-x" onclick="excludeTmdbItem(' + i + ',' + p.id + ',\\\'' + escapeForOnclick(p.name + (p.year ? ' (' + p.year + ')' : '')) + '\\\')" title="Exclude from this list" aria-label="Exclude ' + escapeAttr(p.name) + ' from this list">' +
          '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
      '</div>').join('') + '</div>';
  } else {
    body = '<div class="preview-scroll">' + l.previewItems.map((p) =>
      '<div class="preview-item" data-pid="' + p.id + '">' +
        (p.poster ? '<img src="' + escapeAttr(p.poster) + '" alt="" loading="lazy">' : '<div class="preview-poster-placeholder"></div>') +
        '<button type="button" class="icon-btn preview-item-x" onclick="excludeTmdbItem(' + i + ',' + p.id + ',\\\'' + escapeForOnclick(p.name + (p.year ? ' (' + p.year + ')' : '')) + '\\\')" title="Exclude from this list" aria-label="Exclude ' + escapeAttr(p.name) + ' from this list">' +
          '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
        '<a class="icon-btn preview-item-link" href="' + tmdbUrlFor(p) + '" target="_blank" rel="noopener noreferrer" title="Open on TMDB">' +
          '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></a>' +
        '<div class="preview-item-title">' + escapeAttr(p.name) + '</div>' +
        '<div class="preview-item-year">' + escapeAttr(p.year || '') + '</div>' +
      '</div>').join('') + '</div>';
  }
  return '<div class="preview-row">' +
    '<div class="preview-toolbar">' +
    // F33 note lives in the toolbar row (left) instead of its own banner:
    // the row had dead space, and a full-width box for one short sentence
    // looked heavy. Wraps naturally on narrow screens - no ellipsis, the
    // info is the point.
    (dateless > 0
      ? '<span class="preview-note-inline" title="' + dateless + ' title' + (dateless === 1 ? '' : 's') + ' without a release date shown here but not in the catalog.">Titles without a date (' + dateless + ') shown here, not in the catalog.</span>'
      : '') +
      '<span class="icon-btn" onclick="toggleTmdbPreviewView(' + i + ')" title="' + (isGrid ? 'Switch to list view' : 'Switch to grid view') + '">' +
        (isGrid
          ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>'
          : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>') +
      '</span>' +
    '</div>' +
    (l.previewTruncated
      ? '<div class="sort-fallback-note">This filter combination matches a very large number of titles - showing the first ' + (l.previewItems || []).length + ' for preview. Your actual Stremio catalog will still show everything' + (dateless > 0 ? ' with a release date' : '') + ' as you scroll.</div>'
      : '') +
    body +
  '</div>';
}

// ─── Save (R6 trimmed per owner: dirty-gated button + amber dot only) ───

// Exact payload shape that gets POSTed - reused for dirty comparison so
// preview caches / cosmetic state never count as "changes".
function buildConfig() {
  // Drop blank tier fields so empty inputs persist as absent keys, not nulls.
  const simklClone = JSON.parse(JSON.stringify(state.simkl));
  for (const l of simklClone.lists) {
    l.filter.rating_tiers = l.filter.rating_tiers.map((t) => {
      const out = {};
      for (const k of ['min_rating', 'max_rating', 'min_votes', 'min_secondary_rating']) {
        if (t[k] != null && Number.isFinite(Number(t[k]))) out[k] = Number(t[k]);
      }
      return out;
    });
  }
  // Strip UI-only preview state (cached results, flags, counters) from
  // TMDB lists before posting - the server drops unknown fields anyway,
  // so this only saves uploading hundreds of dead objects per Save.
  const slimTmdb = {
    ...state.tmdb,
    lists: state.tmdb.lists.map(({ previewOpen, previewItems, previewTruncated, previewError, previewLoading, previewViewMode, count, ...rest }) => rest),
  };
  return { ...state, tmdb: slimTmdb, simkl: simklClone };
}

let lastSavedJson = null;
try { lastSavedJson = JSON.stringify(buildConfig()); } catch (e) {}
function isDirty() {
  try { return JSON.stringify(buildConfig()) !== lastSavedJson; } catch (e) { return false; }
}
function refreshDirtyUI() {
  const btn = document.getElementById('saveBtn');
  if (!btn.classList.contains('saving')) {
    btn.disabled = !isDirty();
    btn.title = isDirty() ? 'Save changes' : 'No changes to save';
  }
  btn.classList.toggle('dirty', isDirty());
}
document.addEventListener('input', refreshDirtyUI);
document.addEventListener('change', refreshDirtyUI);

async function saveAll() {
  // Global save: one config blob, all three modules. Zero scraper lists
  // is legal (official/simkl-only addon) - the server persists an empty
  // scraper section as-is and skips scraper dispatch.
  if (state.scraper.lists.some(l => !l.url.trim())) {
    setStatus('Every list needs an mdblist URL.', 'error');
    return;
  }
  if (state.tvstats.lists.some(l => !l.url.trim())) {
    setStatus('Every Television Stats list needs a chart URL.', 'error');
    return;
  }
  if (state.rt.lists.some(l => !l.url.trim())) {
    setStatus('Every RT list needs a chart URL.', 'error');
    return;
  }
  if (state.tmdb.lists.some(l => !l.discoverListId)) {
    setStatus('TMDB list is missing an id - delete and re-add it.', 'error');
    return;
  }
  // A1: a discover list with zero filters matches TMDB's entire database
  // (~1.1M titles) - almost certainly not what the operator wants.
  const emptyTmdb = state.tmdb.lists.find(l =>
    !(l.includeGenres || []).length && !(l.includeKeywords || []).length &&
    !(l.includeCompanies || []).length && !(l.includeReleaseTypes || []).length &&
    !(l.includeCollections || []).length && !(l.includeNetworks || []).length);
  if (emptyTmdb) {
    setStatus("List '" + (emptyTmdb.name || 'Untitled') + "' has no filters - it would match all 1.1M TMDB titles. Add at least one filter.", 'error');
    return;
  }
  const btn = document.getElementById('saveBtn');
  btn.disabled = true; btn.textContent = 'Saving…'; btn.classList.add('saving');
  try {
    const payload = buildConfig();
    const res = await fetch(ORIGIN + '/save-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    // Success copy reports what ACTUALLY dispatched - never raw change
    // lists (disabling a list is a change but regenerates nothing).
    const regen = [];
    const scraperNames = (data.dispatch || []).map((d) => d.name);
    if (scraperNames.length) regen.push('Regenerating: ' + scraperNames.join(', '));
    if (data.removed && data.removed.length) regen.push('Removing: ' + data.removed.join(', '));
    if (data.officialDispatched && data.officialDispatched.length) regen.push('Regenerating official: ' + data.officialDispatched.join(', '));
    if (data.officialRemoved && data.officialRemoved.length) regen.push('Removing official: ' + data.officialRemoved.join(', '));
    if (data.simklDispatched && data.simklDispatched.length) regen.push('Regenerating simkl: ' + data.simklDispatched.join(', '));
    const tvstatsLine = []
      .concat(data.tvstatsDispatched || [], (data.tvstatsRemoved || []).map((n) => n + ' (removed)'));
    if (tvstatsLine.length) regen.push('Regenerating Television Stats: ' + tvstatsLine.join(', '));
    const rtLine = []
      .concat(data.rtDispatched || [], (data.rtRemoved || []).map((n) => n + ' (removed)'));
    if (rtLine.length) regen.push('Regenerating RT: ' + rtLine.join(', '));
    const tmdbLine = []
      .concat(data.tmdbChanged || [], (data.tmdbRemoved || []).map((n) => n + ' (removed)'));
    if (tmdbLine.length) regen.push('Regenerating TMDB: ' + tmdbLine.join(', '));
    // F10: best-effort official cleanup failed - the save still persisted;
    // orphaned files clear on a later save or cron refresh.
    if (data.officialCleanupPending) regen.push('Note: data cleanup could not be dispatched - it will retry with a later save or refresh');

    const turnedOff = []
      .concat((data.officialChanged || []).filter((n) => !(data.officialDispatched || []).includes(n)))
      .concat((data.simklChanged || []).filter((n) => !(data.simklDispatched || []).includes(n)))
      .concat((data.tvstatsChanged || []).filter((n) => !(data.tvstatsDispatched || []).includes(n)))
      .concat((data.rtChanged || []).filter((n) => !(data.rtDispatched || []).includes(n)));

    let msg;
    const offNote = turnedOff.length ? ' ' + turnedOff.join(', ') + ' turned off - no rebuild needed.' : '';
    if (regen.length) msg = 'Saved. ' + regen.join('. ') + '.' + offNote;
    else if (turnedOff.length) msg = 'Saved. ' + turnedOff.join(', ') + ' turned off - no rebuild needed.';
    else msg = 'Saved - no regeneration needed.';
    setStatus(msg, 'ok');
    lastSavedJson = JSON.stringify(payload);
    if (schedIsOpen()) loadSchedNext();
  } catch (e) {
    setStatus('Save failed: ' + humanizeError(e.message), 'error');
  } finally {
    btn.classList.remove('saving');
    btn.textContent = 'Save';
    refreshDirtyUI();
  }
}

// R1: native <dialog>. showModal() supplies Escape-close, focus trap and
// focus-return to the invoker natively - the QW4/QW5 stopgaps are deleted.
function openRefreshConfirm() {
  const m = activeModule;
  const enabledCount = (m === 'official' ? state.official.lists : m === 'simkl' ? state.simkl.lists : m === 'tmdb' ? state.tmdb.lists : m === 'tvstats' ? state.tvstats.lists : m === 'rt' ? state.rt.lists : m === 'moctale' ? state.moctale.lists : state.scraper.lists)
    .filter((l) => l.enabled).length;
  document.getElementById('refreshAllTitle').textContent = 'Refresh all lists?';
  const timing = m === 'simkl' ? 'a few seconds each'
    : m === 'official' || m === 'tvstats' || m === 'rt' ? 'about a minute each'
    : '1-3 minutes each';
  // UI-F14: compose via a scope word with explicit single spacing - the old
  // inline ternary produced "enabled  lists" on the scraper tab (empty
  // module word + two surrounding spaces).
  const scope = m === 'scraper' ? '' : m + ' ';
  document.getElementById('refreshAllBody').textContent = 'Queues GitHub Actions rebuilds for ' + enabledCount + ' enabled ' + scope + 'lists. Typically takes ' + timing + '; progress shows on the Status page.';
  document.getElementById('refreshConfirmDlg').showModal();
}
function closeRefreshConfirm() { document.getElementById('refreshConfirmDlg').close(); }
async function confirmRefresh() {
  closeRefreshConfirm();
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('spinning'); btn.disabled = true;
  try {
    // Page-scoped: scraper tab refreshes scraper lists only, official tab
    // refreshes official lists only.
    const res = await fetch(ORIGIN + '/trigger-refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: activeModule }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    // The server returns an empty lists array when nothing is enabled (S5
    // guard, all four modules) - no workflow fired, so say so instead of
    // claiming a dispatch.
    if (!data.lists || data.lists.length === 0) {
      setStatus('Nothing to refresh - no enabled lists on this tab.', 'ok');
      return;
    }
    const msg = activeModule === 'official'
      ? 'Refresh dispatched - GitHub Actions is regenerating all enabled official lists (movies + shows).'
      : activeModule === 'simkl'
        ? 'Refresh dispatched - GitHub Actions is regenerating all enabled SIMKL lists.'
        : activeModule === 'tvstats'
          ? 'Refresh dispatched - GitHub Actions is regenerating all enabled Television Stats lists.'
          : activeModule === 'rt'
            ? 'Refresh dispatched - GitHub Actions is regenerating all enabled RT lists.'
            : 'Refresh dispatched - GitHub Actions is regenerating all enabled lists.';
    setStatus(msg, 'ok');
  } catch (e) {
    setStatus('Refresh failed: ' + humanizeError(e.message), 'error');
  } finally {
    btn.classList.remove('spinning'); btn.disabled = false;
  }
}

function openStatus() {
  const p = activeModule === 'official' ? 'official' : activeModule === 'simkl' ? 'simkl' : activeModule === 'tmdb' ? 'tmdb' : activeModule === 'tvstats' ? 'tvstats' : activeModule === 'rt' ? 'rt' : activeModule === 'moctale' ? 'moctale' : 'scraper';
  window.open(ORIGIN + '/status?page=' + p, '_blank');
}

document.getElementById('saveBtn').onclick = saveAll;
document.getElementById('menuBtn').onclick = toggleMenu;
document.getElementById('accentBtn').onclick = toggleAccentPopup;
document.getElementById('confirmRefreshBtn').onclick = confirmRefresh;
document.getElementById('confirmDeleteBtn').onclick = confirmDelete;
document.getElementById('confirmRefreshOneBtn').onclick = () => {
  const i = pendingRefreshIndex;
  closeRefreshOneConfirm();
  performSingleRefresh(i);
};

// R1: clicking the dim backdrop outside any confirm dialog closes it
// (per your call - including Delete; Escape and Cancel do the same).
function backdropCancels(dlg, closeFn) {
  dlg.addEventListener('click', (e) => {
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeFn();
  });
}
backdropCancels(document.getElementById('refreshConfirmDlg'), closeRefreshConfirm);
backdropCancels(document.getElementById('refreshOneDlg'), closeRefreshOneConfirm);
backdropCancels(document.getElementById('deleteConfirmDlg'), closeDeleteConfirm);
backdropCancels(document.getElementById('officialPickDlg'), closeOfficialPicker);

initSwatches();
let savedModule = 'tvstats';
try { savedModule = localStorage.getItem(MODULE_KEY) || 'tvstats'; } catch (e) {}
if (savedModule !== 'tvstats') activateModule(savedModule); else renderTvstats();
refreshDirtyUI();
</script>
</body>
</html>`;
}
