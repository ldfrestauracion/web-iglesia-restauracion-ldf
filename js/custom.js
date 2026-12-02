
  $(function () {

    if ('IntersectionObserver' in window && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      const revealObserver = new IntersectionObserver(entries => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          target.classList.remove('reveal-pending');
          revealObserver.unobserve(target);
        }
      }, { rootMargin: '0px 0px -24px' });

      for (const element of document.querySelectorAll('[data-reveal]')) {
        element.classList.add('reveal-pending');
        revealObserver.observe(element);
      }
    }

    const header = document.querySelector('.site-header');
    const navigation = [...header.querySelectorAll('.site-nav a[href^="#"]')]
      .map(link => ({ link, section: document.getElementById(link.hash.slice(1)) }))
      .filter(({ section }) => section);
    let currentLink;
    let navigationFrame = null;

    function updateNavigation() {
      navigationFrame = null;
      const headerBottom = header.getBoundingClientRect().bottom;
      const readingLine = Math.min(headerBottom + 64, window.innerHeight - 1);
      const nextLink = navigation.find(({ section }) => {
        const { top, bottom } = section.getBoundingClientRect();
        return top <= readingLine && bottom > readingLine;
      })?.link;

      if (nextLink === currentLink) return;
      currentLink?.removeAttribute('aria-current');
      nextLink?.setAttribute('aria-current', 'location');
      currentLink = nextLink;
    }

    function scheduleNavigationUpdate() {
      if (navigationFrame === null) navigationFrame = window.requestAnimationFrame(updateNavigation);
    }

    window.addEventListener('scroll', scheduleNavigationUpdate, { passive: true });
    window.addEventListener('resize', scheduleNavigationUpdate);
    window.addEventListener('pageshow', scheduleNavigationUpdate);
    scheduleNavigationUpdate();

    // Lazy load map only when needed.
    const mapFrame = document.getElementById('location-map');
    const mapPlaceholder = document.getElementById('map-placeholder');
    const mapButton = document.getElementById('load-map-btn');

    function loadMap() {
      if (!mapFrame || mapFrame.src) return;
      mapFrame.src = mapFrame.dataset.src;
      mapFrame.addEventListener('load', function onLoad() {
        mapFrame.classList.add('is-loaded');
        if (mapPlaceholder) {
          mapPlaceholder.classList.add('is-hidden');
        }
        mapFrame.removeEventListener('load', onLoad);
      });
    }

    if (mapButton) {
      mapButton.addEventListener('click', loadMap);
    }

    if (mapFrame && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(function(entries) {
        entries.forEach(function(entry) {
          if (entry.isIntersecting) {
            loadMap();
            observer.disconnect();
          }
        });
      }, { rootMargin: '180px 0px' });

      observer.observe(mapFrame);
    } else {
      loadMap();
    }
  });


    
