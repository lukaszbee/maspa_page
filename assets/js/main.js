/* ==========================================================================
   MASPA – Odnowa Biologiczna (Gliwice)
   Progressive-enhancement ES6+ interactions
   ========================================================================== */

(() => {
  'use strict';

  const normalizePL = (str) =>
    (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ł/g, 'l')
      .trim();

  /* 1. Sticky Header Elevation */
  const header = document.querySelector('.site-header');
  if (header) {
    const onScroll = () => {
      header.classList.toggle('is-scrolled', window.scrollY > 12);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* 2. Mobile Navigation Drawer */
  const navToggle = document.getElementById('nav-toggle');
  const mobileDrawer = document.getElementById('mobile-drawer');

  const setDrawerState = (open) => {
    if (!navToggle || !mobileDrawer) return;
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Zamknij menu nawigacji' : 'Otwórz menu nawigacji');
    mobileDrawer.classList.toggle('is-open', open);
    mobileDrawer.setAttribute('aria-hidden', String(!open));
    document.body.classList.toggle('nav-open', open);
  };

  if (navToggle && mobileDrawer) {
    navToggle.addEventListener('click', () => {
      const isOpen = navToggle.getAttribute('aria-expanded') === 'true';
      setDrawerState(!isOpen);
    });

    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => setDrawerState(false));
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mobileDrawer.classList.contains('is-open')) {
        setDrawerState(false);
        navToggle.focus();
      }
    });
  }

  /* 3. Active Section Highlighting (ScrollSpy) */
  const navLinks = Array.from(document.querySelectorAll('.nav-links a[href^="#"]'));
  const observedSections = navLinks
    .map((a) => document.querySelector(a.getAttribute('href')))
    .filter(Boolean);

  if ('IntersectionObserver' in window && observedSections.length > 0) {
    const spyObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = `#${entry.target.id}`;
          navLinks.forEach((link) => {
            link.classList.toggle('is-active', link.getAttribute('href') === id);
          });
        });
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: 0 }
    );
    observedSections.forEach((sec) => spyObserver.observe(sec));
  }

  /* 4. Interactive Pricing Filter & Live Search */
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn[data-category]'));
  const searchInput = document.getElementById('pricing-search');
  const priceCategories = Array.from(document.querySelectorAll('.price-category[data-category]'));
  const emptyState = document.getElementById('pricing-empty');

  let activeCategory = 'all';

  const filterPricing = () => {
    const query = normalizePL(searchInput ? searchInput.value : '');
    let totalVisibleCategories = 0;

    priceCategories.forEach((cat) => {
      const catKey = cat.getAttribute('data-category');
      const matchesTab = activeCategory === 'all' || catKey === activeCategory;
      const rows = Array.from(cat.querySelectorAll('.price-row'));
      let visibleRows = 0;

      rows.forEach((row) => {
        const text = normalizePL(row.textContent);
        const matchesQuery = !query || text.includes(query);
        const showRow = matchesTab && matchesQuery;
        row.classList.toggle('is-hidden', !showRow);
        if (showRow) visibleRows += 1;
      });

      const showCategory = matchesTab && (visibleRows > 0 || !query);
      cat.classList.toggle('is-hidden', !showCategory);
      if (showCategory) totalVisibleCategories += 1;
    });

    if (emptyState) {
      emptyState.classList.toggle('is-visible', totalVisibleCategories === 0);
    }
  };

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCategory = btn.getAttribute('data-category') || 'all';
      tabButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      filterPricing();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', filterPricing);
  }

  /* 5. Calm Scroll Reveal */
  const revealItems = Array.from(document.querySelectorAll('.reveal'));
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!prefersReducedMotion && 'IntersectionObserver' in window && revealItems.length > 0) {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    revealItems.forEach((el) => revealObserver.observe(el));
  } else {
    revealItems.forEach((el) => el.classList.add('is-visible'));
  }

  /* 6. Click-to-Load Interactive Google Map */
  const loadMapBtn = document.getElementById('load-map-btn');
  const mapPanel = document.getElementById('map-panel');

  if (loadMapBtn && mapPanel) {
    loadMapBtn.addEventListener('click', () => {
      const iframe = document.createElement('iframe');
      iframe.className = 'map-frame';
      iframe.title = 'Mapa dojazdu – MASPA Odnowa Biologiczna, ul. Jana Pawła II 16, Gliwice';
      iframe.loading = 'lazy';
      iframe.referrerPolicy = 'no-referrer-when-downgrade';
      iframe.src =
        'https://www.google.com/maps?q=ul.+Jana+Paw%C5%82a+II+16,+44-100+Gliwice&output=embed';
      mapPanel.innerHTML = '';
      mapPanel.appendChild(iframe);
    });
  }
})();
