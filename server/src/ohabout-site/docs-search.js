(() => {
  const search = document.querySelector('.documentation-search');
  const directory = document.getElementById('documentation-directory');
  if (!search || !directory) return;

  const input = search.querySelector('input');
  const clear = search.querySelector('button');
  const status = search.querySelector('[role="status"]');
  const normalize = value => value.normalize('NFKC').toLowerCase();
  const groups = [...directory.querySelectorAll('.documentation-index-group')].map(group => ({
    group,
    guides: [...group.querySelectorAll('[data-guide-text]')].map(item => ({
      item,
      link: item.querySelector('a'),
      title: normalize(item.querySelector('strong').textContent).trim(),
      text: normalize(item.dataset.guideText),
    })),
  }));
  let preferredResult;

  function filter() {
    const query = normalize(input.value).trim();
    const words = query ? query.split(/\s+/) : [];
    let count = 0;
    let first;
    let exact;

    for (const { group, guides } of groups) {
      let visible = 0;
      for (const { item, link, title, text } of guides) {
        const matches = words.every(word => text.includes(word));
        item.hidden = !matches;
        if (!matches) continue;
        visible++;
        first ??= link;
        if (title === query) exact ??= link;
      }
      group.hidden = visible === 0;
      count += visible;
    }

    preferredResult = query ? exact ?? first : undefined;
    clear.hidden = !input.value;
    directory.hidden = count === 0;
    if (!query) {
      status.textContent = '';
    } else {
      const message = count === 0 ? status.dataset.empty : status.dataset[count === 1 ? 'one' : 'many'];
      status.textContent = message.replace('{count}', String(count));
    }
  }

  function reset() {
    input.value = '';
    filter();
    input.focus();
  }

  input.addEventListener('input', filter);
  clear.addEventListener('click', reset);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      reset();
    }
    if (event.key === 'Enter' && preferredResult) {
      event.preventDefault();
      preferredResult.focus();
    }
  });

  filter();
  search.hidden = false;
})();
