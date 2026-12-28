// Перемикач темної і світлої теми. Вибір зберігається в браузері.
(() => {
  const KEY = 'pianoTheme', root = document.documentElement, btn = document.getElementById('themeBtn');
  const meta = document.querySelector('meta[name="theme-color"]');
  const apply = light => {
    if (light) root.dataset.theme = 'light'; else delete root.dataset.theme;
    if (btn) {
      btn.querySelector('.th-text').textContent = light ? 'Темна тема' : 'Світла тема';
      btn.setAttribute('aria-pressed', String(light));
      btn.title = light ? 'Увімкнути темну тему' : 'Увімкнути світлу тему';
    }
    if (meta) meta.content = light ? '#f5f1ea' : '#0d0c0b';
    window.dispatchEvent(new Event('themechange'));
  };
  apply(root.dataset.theme === 'light');
  if (btn) btn.addEventListener('click', () => {
    const light = root.dataset.theme !== 'light';
    try { localStorage.setItem(KEY, light ? 'light' : 'dark'); } catch (e) {}
    apply(light);
    btn.blur(); // щоб пробіл далі працював як педаль, а не натискав кнопку
  });
})();
