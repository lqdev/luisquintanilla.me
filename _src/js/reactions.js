(function () {
  'use strict';

  const filters = document.querySelector('[data-reaction-filters]');
  const rows = Array.from(document.querySelectorAll('.reaction-row'));
  const days = Array.from(document.querySelectorAll('[data-reaction-day]'));
  const count = document.querySelector('[data-reaction-count]');
  if (!filters || !count) return;

  const reactions = new Map();
  rows.forEach((row, index) => {
    const emoji = row.querySelector('.reaction-emoji').textContent.trim();
    if (!reactions.has(emoji)) reactions.set(emoji, { count: 0, first: index });
    reactions.get(emoji).count += 1;
  });

  const ordered = Array.from(reactions, ([emoji, data]) => ({ emoji, ...data }))
    .sort((a, b) => b.count - a.count || a.first - b.first);
  const buttons = new Map();

  function addButton(value, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reaction-filter';
    button.dataset.emoji = value;
    button.textContent = label;
    button.setAttribute('aria-pressed', 'false');
    filters.append(button);
    buttons.set(value, button);
  }

  addButton('', 'All');
  ordered.forEach(({ emoji, count: total }) => addButton(emoji, `${emoji} ${total}`));

  function apply(value, updateUrl) {
    const selected = buttons.has(value) ? value : '';
    let visible = 0;
    rows.forEach((row) => {
      const show = !selected || row.querySelector('.reaction-emoji').textContent.trim() === selected;
      row.hidden = !show;
      if (show) visible += 1;
    });
    days.forEach((day) => {
      day.hidden = !day.querySelector('.reaction-row:not([hidden])');
    });
    buttons.forEach((button, emoji) => button.setAttribute('aria-pressed', String(emoji === selected)));
    count.textContent = `${visible} ${visible === 1 ? 'reaction' : 'reactions'}`;

    if (updateUrl) {
      const url = new URL(window.location.href);
      if (selected) url.searchParams.set('emoji', selected);
      else url.searchParams.delete('emoji');
      window.history.pushState({}, '', url);
    }
  }

  filters.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-emoji]');
    if (button && filters.contains(button)) apply(button.dataset.emoji, true);
  });
  window.addEventListener('popstate', () => apply(new URL(window.location.href).searchParams.get('emoji') || '', false));

  const requested = new URL(window.location.href).searchParams.get('emoji') || '';
  apply(requested, false);
  filters.hidden = false;
})();
