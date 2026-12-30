(() => {
  const key = 'lifeos.theme';
  const root = document.documentElement;
  let theme = 'dark';
  try {
    if (localStorage.getItem(key) === 'light') theme = 'light';
  } catch {
    // The theme can still be changed for the current page.
  }
  root.dataset.theme = theme;

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('light-theme');
    if (!toggle) return;
    toggle.checked = root.dataset.theme === 'light';
    toggle.addEventListener('change', () => {
      const selected = toggle.checked ? 'light' : 'dark';
      root.dataset.theme = selected;
      try {
        localStorage.setItem(key, selected);
      } catch {
        // Storage may be disabled in an embedded browser.
      }
    });
  });
})();
