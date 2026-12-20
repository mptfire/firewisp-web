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

(() => {
  const root = document.querySelector('#catalog');
  if (!root) return;
  const track = root.querySelector('.track');
  const slides = Array.from(track.querySelectorAll(':scope > article.slide'));
  const dots = Array.from(root.querySelectorAll('[data-dot]'));
  const prev = root.querySelector('[data-prev]');
  const next = root.querySelector('[data-next]');
  const counter = root.querySelector('[data-counter]');
  const live = root.querySelector('[data-announcement]');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active = -1;
  let frame = 0;
  let announceTimer = 0;

  const title = (index) => slides[index].querySelector('.card-title').textContent.trim();
  const update = (index) => {
    if (index === active) return;
    active = index;
    prev.disabled = index === 0;
    next.disabled = index === slides.length - 1;
    if ((document.activeElement === prev && prev.disabled) || (document.activeElement === next && next.disabled)) {
      track.focus({ preventScroll: true });
    }
    counter.textContent = `${index + 1} / ${slides.length}`;
    dots.forEach((dot, i) => {
      if (i === index) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      live.textContent = `Napplet ${index + 1} of ${slides.length}: ${title(index)}`;
    }, 180);
  };
  const fromScroll = () => {
    const left = track.scrollLeft;
    const max = track.scrollWidth - track.clientWidth;
    if (left <= 1) return 0;
    if (left >= max - 1) return slides.length - 1;
    let nearest = 0;
    let distance = Infinity;
    slides.forEach((slide, i) => {
      const delta = Math.abs(slide.offsetLeft - left);
      if (delta < distance) { distance = delta; nearest = i; }
    });
    return nearest;
  };
  const readScroll = () => {
    frame = 0;
    update(fromScroll());
  };
  const queueRead = () => {
    if (!frame) frame = requestAnimationFrame(readScroll);
  };
  const go = (index) => {
    const target = Math.max(0, Math.min(slides.length - 1, index));
    track.scrollTo({ left: slides[target].offsetLeft, behavior: motion.matches ? 'auto' : 'smooth' });
  };

  prev.addEventListener('click', () => go(active - 1));
  next.addEventListener('click', () => go(active + 1));
  dots.forEach((dot, i) => dot.addEventListener('click', () => go(i)));
  track.addEventListener('scroll', queueRead, { passive: true });
  root.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const moves = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: slides.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    go(moves[event.key]);
  });
  window.addEventListener('resize', () => {
    track.scrollLeft = slides[Math.max(0, active)].offsetLeft;
    queueRead();
  }, { passive: true });

  root.classList.add('is-enhanced');
  update(fromScroll());
})();
