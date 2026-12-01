(() => {
  function parsePublicationTime(value) {
    const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
    return timestamp.test(value) ? Date.parse(value) : NaN;
  }

  function publicationWindow(element) {
    const startsAt = element.dataset.publishAt ? parsePublicationTime(element.dataset.publishAt) : -Infinity;
    const endsAt = parsePublicationTime(element.dataset.expiresAt);
    return startsAt < endsAt ? { startsAt, endsAt } : null;
  }

  function isPublished(dates, now) {
    return dates && dates.startsAt <= now && now < dates.endsAt;
  }

  function watchPublicationDates(windows, render) {
    const boundaries = windows.filter(Boolean).flatMap(({ startsAt, endsAt }) => [startsAt, endsAt]).sort((a, b) => a - b);
    let timeout;

    function sync() {
      window.clearTimeout(timeout);
      const now = Date.now();
      render(now);
      const next = boundaries.find(time => time > now);
      if (next) timeout = window.setTimeout(sync, Math.min(next - now, 2147483647));
    }

    sync();
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }

  function parseUrl(value, base) {
    if (!value?.trim()) return null;
    try {
      return new URL(value, base);
    } catch {
      return null;
    }
  }

  function externalHttpsUrl(value) {
    const url = parseUrl(value);
    return url?.protocol === 'https:' && !url.username && !url.password ? url : null;
  }

  function youtubePlayerUrl(value) {
    const url = externalHttpsUrl(value);
    const youtubeHosts = ['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com'];
    if (!url || url.port || !youtubeHosts.includes(url.hostname) || !/^\/embed\/[\w-]{11}$/.test(url.pathname)) return null;
    const embed = new URL(url.pathname, 'https://www.youtube-nocookie.com');
    embed.searchParams.set('autoplay', '1');
    return embed;
  }

  function youtubeLiveSnapshot(payload) {
    const stream = payload?.stream;
    if (!stream || typeof stream.videoId !== 'string' || !/^[\w-]{11}$/.test(stream.videoId)
      || !Number.isFinite(payload.validUntil) || payload.validUntil <= Date.now()) return null;

    return {
      link: new URL('https://www.youtube.com/watch?v=' + stream.videoId),
      embed: stream.embeddable === true ? youtubePlayerUrl('https://www.youtube.com/embed/' + stream.videoId) : null,
      title: typeof stream.title === 'string' ? stream.title.trim().slice(0, 120) : '',
      validUntil: payload.validUntil,
    };
  }

  function setupLiveFeature() {
    const live = document.getElementById('envivo');
    const play = document.getElementById('live-play');
    const external = document.getElementById('live-link');
    const player = document.getElementById('live-player');
    const frame = player.querySelector('iframe');
    const heading = live.querySelector('h2');
    const defaultTitle = heading.textContent;
    const manual = {
      link: externalHttpsUrl(live.dataset.liveUrl),
      embed: youtubePlayerUrl(live.dataset.liveEmbed),
      title: defaultTitle,
    };
    const dates = manual.link || manual.embed ? publicationWindow(live) : null;
    let automatic = null;
    let current = null;

    function setPlayer(open) {
      if (open) frame.src = current.embed.href;
      else frame.removeAttribute('src');
      player.hidden = !open;
      play.setAttribute('aria-expanded', String(open));
      play.textContent = open ? 'Cerrar reproductor' : 'Reproducir aquí';
    }

    play.addEventListener('click', () => { if (current?.embed) setPlayer(player.hidden); });

    function refresh(now) {
      if (automatic && automatic.validUntil <= now) automatic = null;
      const next = isPublished(dates, now) ? manual : automatic;
      if (current === next) return false;

      const visibilityChanged = Boolean(current) !== Boolean(next);
      if (current?.embed?.href !== next?.embed?.href) setPlayer(false);
      current = next;
      live.hidden = !next;
      play.hidden = !next?.embed;
      external.hidden = !next?.link;
      external.classList.toggle('is-primary', !next?.embed);
      if (next?.link) external.href = next.link.href;
      else external.removeAttribute('href');
      const title = next?.title || defaultTitle;
      const titleChanged = title !== heading.textContent;
      if (titleChanged) heading.textContent = title;
      return visibilityChanged || titleChanged;
    }

    function watchYoutube(onUpdate) {
      const endpoint = live.dataset.liveStatus;
      if (!endpoint || !/^https?:$/.test(location.protocol)) return;
      let timeout;
      let checking = false;

      async function check() {
        window.clearTimeout(timeout);
        if (checking || document.hidden) return;
        checking = true;
        try {
          const response = await fetch(endpoint, {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(7000),
          });
          if (response.ok) automatic = youtubeLiveSnapshot(await response.json());
        } catch {
          // A temporary failure can reuse only the latest unexpired snapshot.
        } finally {
          checking = false;
          onUpdate();
          if (!document.hidden) {
            const remaining = automatic ? automatic.validUntil - Date.now() : 30_000;
            timeout = window.setTimeout(check, Math.min(30_000, Math.max(1000, remaining)));
          }
        }
      }

      document.addEventListener('visibilitychange', check);
      check();
    }

    return { dates, refresh, watchYoutube };
  }

  function searchWords(text) {
    return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
  }

  function setupActivityCarousel() {
    const panel = document.getElementById('actividades');
    const list = panel.querySelector('.activity-list');
    const empty = document.getElementById('activities-empty');
    const publications = [...list.querySelectorAll('.activity-card')].flatMap(element => {
      const dates = publicationWindow(element);
      const link = element.querySelector('.activity-poster');
      const poster = parseUrl(link?.dataset.poster, document.baseURI);
      const localPoster = poster && poster.origin === location.origin && (poster.protocol === 'http:' || poster.protocol === 'file:');
      return dates && (poster?.protocol === 'https:' || localPoster) ? [{ element, dates, link, poster }] : [];
    });

    const controls = panel.querySelector('.activity-controls');
    const counter = controls.querySelector('.activity-count');
    const rotationButton = controls.querySelector('[data-activity-rotation]');
    const rotationIcon = rotationButton.querySelector('.fa');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rotating = !reducedMotion.matches;
    let slides = null;
    let current = 0;
    let timer;

    function show(index) {
      if (!slides.length) return;
      current = (index + slides.length) % slides.length;
      const selected = slides[current];
      if (!selected.link.hasAttribute('href')) {
        selected.link.href = selected.poster.href;
        selected.link.querySelector('img').src = selected.poster.href;
      }
      slides.forEach((slide, position) => { slide.element.hidden = position !== current; });
      counter.textContent = 'Afiche ' + (current + 1) + ' de ' + slides.length;
    }

    function syncRotation() {
      window.clearInterval(timer);
      const label = rotating ? 'Pausar rotación' : 'Reproducir automáticamente';
      rotationButton.setAttribute('aria-label', label);
      rotationButton.title = label;
      rotationIcon.classList.toggle('fa-pause', rotating);
      rotationIcon.classList.toggle('fa-play', !rotating);
      counter.setAttribute('aria-live', rotating ? 'off' : 'polite');
      if (slides?.length > 1 && rotating && !document.hidden && !panel.matches(':hover')) {
        timer = window.setInterval(() => show(current + 1), 7000);
      }
    }

    function setRotation(enabled) {
      rotating = enabled;
      syncRotation();
    }

    function step(direction) {
      if (slides.length < 2) return;
      const focusWasOnPoster = list.contains(document.activeElement);
      setRotation(false);
      show(current + direction);
      if (focusWasOnPoster) slides[current].link.focus({ preventScroll: true });
    }

    function reveal(id) {
      const index = slides.findIndex(slide => slide.element.id === id);
      if (index === -1) return;
      const element = slides[index].element;
      const wasHidden = element.hidden;
      setRotation(false);
      show(index);
      if (wasHidden) return element;
    }

    function refresh(now) {
      const active = publications.filter(publication => isPublished(publication.dates, now));
      if (slides && slides.length === active.length && slides.every((slide, index) => slide === active[index])) return false;

      const selected = slides?.[current];
      const activeElement = document.activeElement;
      const requested = active.findIndex(slide => '#' + slide.element.id === location.hash);
      for (const publication of publications) {
        const published = active.includes(publication);
        publication.element.toggleAttribute('data-published', published);
        if (!published) publication.element.hidden = true;
      }
      slides = active;
      const hasCarousel = slides.length > 1;
      list.hidden = slides.length === 0;
      empty.hidden = !list.hidden;
      controls.hidden = !hasCarousel;
      panel.toggleAttribute('data-carousel', hasCarousel);
      if (hasCarousel) panel.setAttribute('aria-roledescription', 'carrusel');
      else panel.removeAttribute('aria-roledescription');

      const retainedIndex = slides.indexOf(selected);
      show(Math.max(0, retainedIndex === -1 ? requested : retainedIndex));
      if (retainedIndex === -1 && requested >= 0) rotating = false;
      if ((list.contains(activeElement) && retainedIndex === -1) || (controls.hidden && controls.contains(activeElement))) {
        (slides[current]?.link || empty.querySelector('a')).focus({ preventScroll: true });
      }
      syncRotation();
      return true;
    }

    window.addEventListener('hashchange', () => reveal(location.hash.slice(1))?.scrollIntoView());
    panel.addEventListener('mouseenter', syncRotation);
    panel.addEventListener('mouseleave', syncRotation);
    document.addEventListener('visibilitychange', syncRotation);
    reducedMotion.addEventListener('change', event => { if (event.matches) setRotation(false); });
    panel.addEventListener('focusin', event => {
      if (event.target.matches(':focus-visible')) setRotation(false);
    });
    rotationButton.addEventListener('click', () => setRotation(!rotating));
    for (const button of controls.querySelectorAll('[data-activity-step]')) {
      button.addEventListener('click', () => step(Number(button.dataset.activityStep)));
    }
    panel.addEventListener('keydown', event => {
      if (slides.length < 2) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    });
    enableActivitySwipe(list, step);
    return { windows: publications.map(publication => publication.dates), refresh, reveal };
  }

  function enableActivitySwipe(list, step) {
    let start;
    let suppressClick = false;

    list.addEventListener('pointerdown', event => {
      suppressClick = false;
      start = event.pointerType === 'touch' && event.isPrimary ? event : undefined;
    });
    list.addEventListener('pointercancel', () => { start = undefined; });
    list.addEventListener('pointerup', event => {
      if (!start || start.pointerId !== event.pointerId) return;
      const horizontal = event.clientX - start.clientX;
      const vertical = event.clientY - start.clientY;
      start = undefined;
      if (Math.abs(horizontal) < 45 || Math.abs(horizontal) <= Math.abs(vertical)) return;
      suppressClick = true;
      step(horizontal < 0 ? 1 : -1);
    });
    list.addEventListener('click', event => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
    }, true);
  }

  function setupSiteSearch(revealActivity) {
    const dialog = document.getElementById('site-search');
    if (typeof dialog.showModal !== 'function') return;

    const trigger = document.querySelector('.site-search-trigger');
    const input = document.getElementById('site-search-input');
    const results = document.getElementById('site-search-results');
    const emptyMessage = document.getElementById('site-search-empty');
    const searchTargets = '[id][data-search]:not(.activity-card):not([hidden]), .activity-card[id][data-published]';

    function renderResults() {
      const words = searchWords(input.value);
      const focusedResult = results.contains(document.activeElement) ? document.activeElement.hash : null;
      const index = [...document.querySelectorAll(searchTargets)].map(section => {
        const title = section.querySelector('h2, h3').textContent.trim();
        const detail = section.querySelector('.activity-card-info p')?.textContent || '';
        const keywords = searchWords([title, section.dataset.search, detail].join(' '));
        return { id: section.id, title, keywords };
      });
      const matches = index.filter(entry => words.every(word => entry.keywords.some(keyword => keyword.startsWith(word))));
      const items = matches.map(entry => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = '#' + entry.id;
        link.textContent = entry.title;
        item.append(link);
        return item;
      });
      results.replaceChildren(...items);
      emptyMessage.hidden = matches.length !== 0;
      if (focusedResult) {
        const replacement = [...results.querySelectorAll('a')].find(link => link.hash === focusedResult);
        (replacement || input).focus();
      }
    }

    function openSearch() {
      if (dialog.open) return;
      input.value = '';
      renderResults();
      dialog.showModal();
      input.focus();
    }

    function moveThroughResults(event) {
      const links = [...results.querySelectorAll('a')];
      if (!links.length) return;
      if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        links[0].click();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const position = links.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') {
        links[(position + 1) % links.length].focus();
      } else {
        links[position > 0 ? position - 1 : links.length - 1].focus();
      }
    }

    trigger.hidden = false;
    if (navigator.userAgent.includes('Macintosh')) trigger.querySelector('kbd').textContent = '⌘ K';
    trigger.addEventListener('click', openSearch);
    input.addEventListener('input', renderResults);
    dialog.addEventListener('keydown', moveThroughResults);
    dialog.addEventListener('click', event => {
      const result = event.target.closest('#site-search-results a');
      if (result) revealActivity?.(result.hash.slice(1));
      if (result || event.target === dialog) dialog.close();
    });
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openSearch();
      }
    });
    return () => { if (dialog.open) renderResults(); };
  }

  const activities = setupActivityCarousel();
  const live = setupLiveFeature();
  const refreshSearch = setupSiteSearch(activities.reveal);
  watchPublicationDates([...activities.windows, live.dates], now => {
    const agendaChanged = activities.refresh(now);
    const liveChanged = live.refresh(now);
    if (agendaChanged || liveChanged) refreshSearch?.();
  });
  live.watchYoutube(() => { if (live.refresh(Date.now())) refreshSearch?.(); });
})();
