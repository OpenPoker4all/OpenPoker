// Role tabs and the one-time reveal of the dollar diagram. Without this file every panel simply shows.
const tablist = document.querySelector('.tabs');
const tabs = [...tablist.querySelectorAll('[role=tab]')];
const panelOf = (tab) => document.getElementById(tab.getAttribute('aria-controls'));

function select(tab, focus = false) {
  for (const other of tabs) {
    const on = other === tab;
    other.setAttribute('aria-selected', String(on));
    other.tabIndex = on ? 0 : -1;
    panelOf(other).hidden = !on;
  }
  if (focus) tab.focus();
}

const fromHash = () => tabs.find((tab) => `#${tab.getAttribute('aria-controls')}` === location.hash);

for (const tab of tabs) {
  const panel = panelOf(tab);
  panel.setAttribute('role', 'tabpanel');
  panel.tabIndex = 0;
  tab.addEventListener('click', () => {
    select(tab);
    history.replaceState(null, '', `#${panel.id}`);
  });
}

const KEY_TARGETS = {
  ArrowRight: (index) => (index + 1) % tabs.length,
  ArrowLeft: (index) => (index + tabs.length - 1) % tabs.length,
  Home: () => 0,
  End: () => tabs.length - 1,
};
tablist.addEventListener('keydown', (event) => {
  const target = KEY_TARGETS[event.key];
  if (!target) return;
  event.preventDefault();
  select(tabs[target(tabs.indexOf(document.activeElement))], true);
});

select(fromHash() ?? tabs[0]);
tablist.hidden = false;
// A shared link such as /openpoker#players opens that tab; its scroll margin keeps the tabs in view.
if (fromHash()) panelOf(fromHash()).scrollIntoView();
window.addEventListener('hashchange', () => {
  const tab = fromHash();
  if (tab) select(tab);
});

const figure = document.querySelector('.follow figure');
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  figure.classList.add('flow-wait');
  const observer = new IntersectionObserver((records) => {
    if (!records.some((record) => record.isIntersecting)) return;
    figure.classList.remove('flow-wait');
    observer.disconnect();
  }, { threshold: 0.25 });
  observer.observe(figure);
}
