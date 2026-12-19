(() => {
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      const text = button.getAttribute('data-copy') || '';
      const status = button.closest('.card, .copybox')?.querySelector('.copy-status') ?? null;
      try {
        await navigator.clipboard.writeText(text);
        if (status) status.textContent = button.dataset.msg || 'Copied.';
      } catch {
        if (status) status.textContent = 'Copy failed — select the address text and copy it manually.';
      }
    });
  });
})();
