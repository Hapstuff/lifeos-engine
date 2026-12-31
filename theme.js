(() => {
  const key = 'lifeos.theme';
  const root = document.documentElement;
  const themes = new Set(['lifeos', 'light', 'black']);
  let theme = 'lifeos';
  try {
    const saved = localStorage.getItem(key);
    if (themes.has(saved)) theme = saved;
  } catch {
    // The theme can still be changed for the current page.
  }
  root.dataset.theme = theme;

  document.addEventListener('DOMContentLoaded', () => {
    const buttons = document.querySelectorAll('[data-theme-option]');
    const updateButtons = () => buttons.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.themeOption === theme));
    });
    updateButtons();
    buttons.forEach(button => button.addEventListener('click', () => {
      theme = button.dataset.themeOption;
      root.dataset.theme = theme;
      updateButtons();
      try {
        localStorage.setItem(key, theme);
      } catch {
        // Storage may be disabled in an embedded browser.
      }
    }));
  });
})();
