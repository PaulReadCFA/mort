/**
 * calculator.js -- Main Entry Point
 * Mortgage Calculator with Monthly Chart and Annual Table
 * Follows accessibility best practices and modular architecture
 */

import { state, setState, subscribe } from './modules/state.js';
import { calculate, validateInput } from './modules/calculations.js';
import { renderResults } from './modules/results.js';
import { renderChart, destroyChart } from './modules/chart.js';
import { renderTable } from './modules/table.js';
import { renderEquations } from './modules/equations.js';
import {
  $,
  listen,
  debounce,
  clampNumericInputLength,
  NUMERIC_INPUT_MAX_CHARS,
  FORMATTED_NUMERIC_INPUT_MAX_CHARS,
  formatCurrencySpeech
} from './modules/utils.js';
import { validateAll, hasErrors } from './modules/validation.js';
import { allFinite } from './validation-ui.js';
import {
  applyChartTableVisibility,
  updateToggleButtonStates,
  announceView,
  VIEW_ANNOUNCEMENTS,
  announceResult,
  clearResultAnnouncement,
} from './view-toggle.js';

/* ---------- INITIALIZATION ---------- */
function init() {
  setupInputs();
  setupViewToggle();
  setupSkipLink();
  subscribe(updateAll);
  detectNarrowScreen();
  window.addEventListener('resize', debounce(detectNarrowScreen, 200));
  
  // Initial calculation
  updateAll(state);
  runSelfTests();
}

/* ---------- SKIP LINK HANDLER ---------- */
function setView(view) {
  const changed = state.view !== view;
  setState({ view });
  if (changed) announceView(VIEW_ANNOUNCEMENTS[view]);
}

function setupSkipLink() {
  // Handle skip to data entry (first input field)
  const skipToEntry = document.querySelector('.skip-link[href="#principal"]');
  if (skipToEntry) {
    skipToEntry.addEventListener('click', (e) => {
      e.preventDefault();
      const principalInput = $('#principal');
      if (principalInput) {
        principalInput.focus();
        principalInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }
  
  // Handle skip to data table
  const skipToTable = document.querySelector('.skip-link[href="#data-table"]');
  if (skipToTable) {
    skipToTable.addEventListener('click', (e) => {
      e.preventDefault();
      // Switch to table view
      setView('table');
      updateButtonStates();
      // Focus after a short delay to ensure it's visible. The table itself is
      // not focusable; its region wrapper carries tabindex="0".
      setTimeout(() => {
        const tableRegion = $('#table-container');
        if (tableRegion) {
          tableRegion.focus();
          tableRegion.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
    });
  }
}

/* ---------- INPUT HANDLERS ---------- */
function setupInputs() {
  ['principal', 'rate', 'years'].forEach(id => {
    const element = $(`#${id}`);
    if (!element) return;

    const updateValue = debounce(() => {
      const rawValue = id === 'principal'
        ? element.value.replace(/,/g, '').trim()
        : element.value.trim();
      const value = rawValue === '' ? null : Number(rawValue);
      const newInputs = {
        ...state.inputs,
        [id]: Number.isFinite(value) ? value : null
      };
      setState({ inputs: newInputs });
    }, 300);

    const onInput = () => {
      clampNumericInputLength(
        element,
        id === 'principal' ? FORMATTED_NUMERIC_INPUT_MAX_CHARS : NUMERIC_INPUT_MAX_CHARS
      );
      updateValue();
    };
    listen(element, 'input', onInput);
    listen(element, 'change', onInput);

    // Principal: comma formatting on blur/focus, numeric-only keydown + paste
    if (id === 'principal') {
      /* Restore commas before the browser decides whether to fire change.
         A delayed rewrite left the raw digits in place, so leaving an
         unchanged principal counted as an edit and rebuilt the equations. */
      listen(element, 'blur', () => {
        const raw = element.value.replace(/,/g, '').trim();
        if (raw === '') return;
        const num = Number(raw);
        if (Number.isFinite(num) && num > 0) element.value = num.toLocaleString('en-US');
      });

      listen(element, 'focus', () => {
        element.value = element.value.replace(/,/g, '');
      });

      listen(element, 'keydown', (e) => {
        const actionKeys = ['Backspace','Delete','Tab','Escape','Enter','ArrowLeft','ArrowRight','Home','End'];
        if (actionKeys.includes(e.key)) return;
        if ((e.ctrlKey || e.metaKey) && ['a','c','v','x','z'].includes(e.key.toLowerCase())) return;
        if (!/^\d$/.test(e.key)) e.preventDefault();
      });

      listen(element, 'paste', (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData('text');
        const digits = text.replace(/[^\d]/g, '');
        if (digits) {
          const start = element.selectionStart;
          const end = element.selectionEnd;
          element.value = element.value.slice(0, start) + digits + element.value.slice(end);
          element.selectionStart = element.selectionEnd = start + digits.length;
          element.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }

    if (id === 'rate' || id === 'years') {
      listen(element, 'keydown', (e) => {
        const actionKeys = ['Backspace','Delete','Tab','Escape','Enter','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'];
        if (actionKeys.includes(e.key)) return;
        if ((e.ctrlKey || e.metaKey) && ['a','c','v','x','z'].includes(e.key.toLowerCase())) return;
        if (id === 'rate' && e.key === '.' && !element.value.includes('.')) return;
        if (id === 'years' && e.key === '.') { e.preventDefault(); return; }
        if (!/^\d$/.test(e.key)) e.preventDefault();
      });

      listen(element, 'paste', (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData('text');
        const allowed = id === 'rate'
          ? text.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')
          : text.replace(/[^\d]/g, '');
        if (allowed) {
          const start = element.selectionStart;
          const end = element.selectionEnd;
          element.value = element.value.slice(0, start) + allowed + element.value.slice(end);
          element.selectionStart = element.selectionEnd = start + allowed.length;
          element.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }
  });
}

/* ---------- VIEW TOGGLE WITH ARROW KEYS ---------- */
function setupViewToggle() {
  const chartBtn = $('#view-chart-btn');
  const tableBtn = $('#view-table-btn');

  updateButtonStates();

  // Chart button - use addEventListener directly with capture phase
  if (chartBtn) {
    chartBtn.addEventListener('click', (e) => {
      // FIRST: Check if narrow screen before anything else
      const isForced = document.body.classList.contains('force-table');
      
      if (isForced || chartBtn.disabled) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        
        // Visual feedback: briefly highlight table button
        if (tableBtn) {
          tableBtn.style.transition = 'transform 0.2s ease';
          tableBtn.style.transform = 'scale(1.05)';
          setTimeout(() => {
            tableBtn.style.transform = 'scale(1)';
          }, 200);
        }
        
        // Force table view
        setView('table');
        updateButtonStates();
        
        return false;
      }
      
      // Normal behavior - allow chart view
      setView('chart');
      updateButtonStates();
    }, true); // Use capture phase
  }

  listen(tableBtn, 'click', () => {
    setView('table');
    updateButtonStates();
  });

  // Keyboard navigation between toggle buttons
  [chartBtn, tableBtn].forEach(btn => {
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = btn === chartBtn ? tableBtn : chartBtn;
        next.focus();
        setView(next.id === 'view-chart-btn' ? 'chart' : 'table');
        updateButtonStates();
      }
    });
  });
}

/* ---------- BUTTON STATE MANAGEMENT ---------- */
function updateButtonStates() {
  const chartBtn = $('#view-chart-btn');
  const tableBtn = $('#view-table-btn');
  const isTable = state.view === 'table' || document.body.classList.contains('force-table');

  updateToggleButtonStates({
    chartBtn,
    tableBtn,
    showingChart: !isTable,
    forceTable: document.body.classList.contains('force-table'),
  });
}

/* ---------- RESPONSIVE BEHAVIOR ---------- */
function detectNarrowScreen() {
  const narrow = window.innerWidth < 768;
  const helper = $('#chart-helper-text');
  const chartBtn = $('#view-chart-btn');
  
  if (narrow) {
    document.body.classList.add('force-table');
    if (state.view !== 'table') {
      setView('table');
    }
    if (helper) helper.style.display = 'block';
    if (chartBtn) chartBtn.setAttribute('aria-describedby', 'chart-helper-text');
  } else {
    document.body.classList.remove('force-table');
    if (helper) helper.style.display = 'none';
    if (chartBtn) chartBtn.removeAttribute('aria-describedby');
  }
  
  updateButtonStates();
}

/* ---------- UPDATE ALL VIEWS ---------- */
function clearOutputsForInvalidInputs() {
  destroyChart();
  clearResultAnnouncement();

  const results = $('#results-content');
  if (results) {
    results.innerHTML = '<p class="equation-intro">Results will update when all inputs are valid.</p>';
  }

  ['pmt-equation', 'int-equation', 'prn-equation'].forEach(id => {
    const container = $(`#${id}`);
    if (container) container.innerHTML = '';
  });

  renderTable({ annualSchedule: [], monthlySchedule: [] });
}

function updateAll(currentState) {
  // Validate inputs
  const errors = validateAll(currentState.inputs);
  if (hasErrors(errors)) {
    clearOutputsForInvalidInputs();
    return;
  }

  // Calculate mortgage
  const result = calculate(currentState.inputs);
  if (!allFinite(
    result.monthlyPayment,
    result.annualPayment,
    result.totalInterest,
    result.totalPaid
  )) {
    clearOutputsForInvalidInputs();
    return;
  }
  
  // Update results
  renderResults(result, currentState.inputs);
  // Headline only: the monthly payment. Everything else stays in the Results card.
  announceResult(`Monthly payment, ${formatCurrencySpeech(result.monthlyPayment)}.`);
  renderTable(result);
  
  // Update dynamic equations
  renderEquations(result, currentState.inputs);

  // Update visualization based on view
  const isTableView = currentState.view === 'table' || 
                      document.body.classList.contains('force-table');

  applyChartTableVisibility({
    chartEl: $('#chart-container'),
    tableEl: $('#table-container'),
    canvas: $('#chart'),
    showChart: !isTableView,
  });

  if (isTableView) {
    destroyChart();
  } else {
    renderChart(result, currentState.inputs);
  }
}

/* ---------- START APPLICATION ---------- */
function logSelfTest(name, passed, detail) {
  if (passed) console.log(`✓ ${name}`);
  else console.warn(`✗ ${name}${detail ? ': ' + detail : ''}`);
}

function runSelfTests() {
  console.log('Running self-tests...');
  const result = calculate({ principal: 800000, rate: 6, years: 30 });
  logSelfTest('Defaults → monthly ≈ 4796.40', Math.abs(result.monthlyPayment - 4796.40) < 0.01, `got ${result.monthlyPayment}`);
  logSelfTest(
    'Valid outputs are finite',
    Number.isFinite(result.monthlyPayment) && Number.isFinite(result.totalInterest)
  );

  logSelfTest('Empty mortgage amount is required', Boolean(validateInput('principal', NaN)));
  logSelfTest('Amount below min is rejected', Boolean(validateInput('principal', 500)));
  logSelfTest('Non-integer term is rejected', Boolean(validateInput('years', 10.5)));
  logSelfTest('Zero rate is rejected', Boolean(validateInput('rate', 0)));

  console.log('Self-tests complete');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}