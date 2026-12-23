const entries = document.querySelector('#entries');
const range = document.querySelector('#entriesRange');
const cake = document.querySelector('.cake');
const MAX_ENTRIES = 1000000;
const FULL_CAKE_ENTRIES = 1000;
const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function show(value) {
  const count = Math.min(MAX_ENTRIES, Math.max(0, Math.floor(Number(value) || 0)));
  document.querySelector('#hostingOut').textContent = money(count * 64);
  document.querySelector('#creatorOut').textContent = money(count * 16);
  document.querySelector('#platformOut').textContent = money(count * 20);
  cake.style.setProperty('--cake', (0.7 + 0.3 * Math.sqrt(Math.min(1, count / FULL_CAKE_ENTRIES))).toFixed(3));
  return count;
}

entries.addEventListener('input', () => { range.value = String(show(entries.value)); });
// Leaving the field shows the number the totals were worked out from.
entries.addEventListener('change', () => { entries.value = String(show(entries.value)); });
range.addEventListener('input', () => { entries.value = String(show(range.value)); });
show(entries.value);
