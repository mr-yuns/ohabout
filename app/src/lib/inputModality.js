// Focus styles depend on an attribute on <html>. A redundant write there
// invalidates selectors in the whole channel, even if the pointer never moved.
export function trackInputModality(target, root) {
  function update(mode) {
    if (root.dataset.input !== mode) root.dataset.input = mode;
  }
  function keydown(event) {
    if (!['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) update('key');
  }
  function pointerdown() { update('mouse'); }
  const options = { capture: true };
  target.addEventListener('keydown', keydown, options);
  target.addEventListener('pointerdown', pointerdown, options);
  return () => {
    target.removeEventListener('keydown', keydown, options);
    target.removeEventListener('pointerdown', pointerdown, options);
  };
}
