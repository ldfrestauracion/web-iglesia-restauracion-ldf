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

  function watchPublicationDates(getWindows, render) {
    let timeout;

    function sync() {
      window.clearTimeout(timeout);
      const now = Date.now();
      render(now);
      const boundaries = getWindows().filter(Boolean).flatMap(({ startsAt, endsAt }) => [startsAt, endsAt]).sort((a, b) => a - b);
      const next = boundaries.find(time => time > now);
      if (next) timeout = window.setTimeout(sync, Math.min(next - now, 2147483647));
    }

    sync();
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
    return sync;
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

  function facebookStream(stream, validUntil) {
    if (typeof stream.facebookUrl !== 'string') return null;
    const link = externalHttpsUrl(stream.facebookUrl);
    if (!link || link.port || link.hash) return null;
    const facebook = link.hostname === 'www.facebook.com';
    const direct = facebook && (/^\/watch\/\?v=\d{5,30}$/.test(link.pathname + link.search)
      || (!link.search && /^\/(?:[\w.-]{1,100}\/videos|reel)\/\d{5,30}\/$/.test(link.pathname)));
    const short = !link.search && ((facebook && /^\/share\/(?:(?:v|r|live)\/)?[\w-]{5,100}\/$/.test(link.pathname))
      || (link.hostname === 'fb.watch' && /^\/[\w-]{3,100}\/$/.test(link.pathname)));
    if (!direct && !short) return null;
    let embed = null;
    if (direct && stream.embeddable === true) {
      embed = new URL('https://www.facebook.com/plugins/video.php');
      embed.searchParams.set('href', link.href);
      embed.searchParams.set('show_text', 'false');
    }
    return { link, embed, validUntil, platform: 'Facebook' };
  }

  function liveSnapshot(payload) {
    const stream = payload?.stream;
    if (!stream || !Number.isFinite(payload.validUntil) || payload.validUntil <= Date.now()) return null;
    if (stream.platform === 'facebook') return facebookStream(stream, payload.validUntil);
    if (stream.platform && stream.platform !== 'youtube') return null;
    if (typeof stream.videoId !== 'string' || !/^[\w-]{11}$/.test(stream.videoId)) return null;

    return {
      platform: 'YouTube',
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
    const linkLabel = external.querySelector('.live-link-label');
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
    let portal = null;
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
      if (portal && portal.validUntil <= now) portal = null;
      if (automatic && automatic.validUntil <= now) automatic = null;
      const next = portal || (isPublished(dates, now) ? manual : automatic);
      if (current === next) return false;

      const visibilityChanged = Boolean(current) !== Boolean(next);
      if (current?.embed?.href !== next?.embed?.href) setPlayer(false);
      current = next;
      live.hidden = !next;
      play.hidden = !next?.embed;
      external.hidden = !next?.link;
      external.classList.toggle('is-primary', !next?.embed);
      if (next?.link) {
        external.href = next.link.href;
        if (linkLabel) linkLabel.textContent = next.platform ? 'Ver en ' + next.platform : 'Ver transmisión';
      } else external.removeAttribute('href');
      const title = next?.title || defaultTitle;
      const titleChanged = title !== heading.textContent;
      if (titleChanged) heading.textContent = title;
      return visibilityChanged || titleChanged;
    }

    function watchLive(onUpdate) {
      const endpoint = live.dataset.liveStatus;
      if (!/^https?:$/.test(location.protocol)) return;
      const portalUrl = new URL('/api/contenido/medios/directo', isLocalPreview() ? 'http://127.0.0.1:8788/' : location.href);
      let timeout;
      let checking = false;

      async function readStatus(url, previous) {
        try {
          const response = await fetch(url, {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(7000),
          });
          if (response.ok) return liveSnapshot(await response.json());
        } catch {
          // Un corte temporal permite conservar el último resultado hasta su vencimiento.
        }
        return previous?.validUntil > Date.now() ? previous : null;
      }

      async function check() {
        window.clearTimeout(timeout);
        if (checking || document.hidden) return;
        checking = true;
        portal = await readStatus(portalUrl, portal);
        if (portal) {
          automatic = null;
        } else if (endpoint) {
          onUpdate();
          automatic = await readStatus(endpoint, automatic);
        }
        checking = false;
        onUpdate();
        if (!document.hidden) {
          const active = portal || automatic;
          const remaining = active ? active.validUntil - Date.now() : 30_000;
          timeout = window.setTimeout(check, Math.min(30_000, Math.max(1000, remaining)));
        }
      }

      document.addEventListener('visibilitychange', check);
      check();
    }

    return { dates, refresh, watchLive };
  }

  function searchWords(text) {
    return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
  }

  function activityCountdown(startAt, now) {
    const remaining = Math.ceil((startAt - now) / 1000);
    if (remaining <= 0) return 'Ya comenzó';
    const days = Math.floor(remaining / 86400);
    const clock = [Math.floor(remaining / 3600) % 24, Math.floor(remaining / 60) % 60, remaining % 60];
    const time = clock.map(part => String(part).padStart(2, '0')).join(':');
    return days ? `${days} ${days === 1 ? 'día' : 'días'} - ${time}` : time;
  }

  function setupActivityCarousel() {
    const panel = document.getElementById('actividades');
    const list = panel.querySelector('.activity-list');
    const empty = document.getElementById('activities-empty');
    const viewer = document.getElementById('activity-viewer');
    const viewerImage = viewer.querySelector('img');
    function readPublications() {
      return [...list.querySelectorAll('.activity-card')].flatMap(element => {
        const dates = publicationWindow(element);
        const video = element.querySelector('video[data-video]');
        const trigger = video || element.querySelector('.activity-poster');
        const image = video ? null : trigger?.querySelector('img');
        const media = parseUrl(video?.dataset.video ?? trigger?.dataset.poster, document.baseURI);
        const localMedia = media && (media.origin === location.origin || isLocalPreview() && media.origin === 'http://127.0.0.1:8788')
          && (media.protocol === 'http:' || media.protocol === 'file:');
        if (!dates || !(video || image) || !(media?.protocol === 'https:' || localMedia)) return [];
        const countdownAt = parsePublicationTime(element.dataset.countdownAt);
        let countdown;
        if (Number.isFinite(countdownAt) && countdownAt < dates.endsAt) {
          const timer = document.createElement('p');
          timer.className = 'activity-countdown';
          timer.setAttribute('role', 'timer');
          const label = document.createElement('span');
          label.className = 'activity-countdown-label';
          label.textContent = 'Comienza en';
          const value = document.createElement('strong');
          value.className = 'activity-countdown-value';
          timer.append(label, value);
          element.querySelector('.activity-card-info').append(timer);
          countdown = { label, value };
        }
        return [{ element, dates, trigger, image, video, media, countdownAt, countdown }];
      });
    }
    let publications = readPublications();

    const controls = panel.querySelector('.activity-controls');
    const counter = controls.querySelector('.activity-count');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const canHover = window.matchMedia('(hover: hover)');
    let slides = null;
    let current = 0;
    let selected;
    let pendingVideo;
    let timer;
    let countdownTimer;
    let viewedPublication;
    let preferredCard;

    function renderCountdown() {
      window.clearTimeout(countdownTimer);
      if (!selected?.countdown) return;
      const now = Date.now();
      const started = now >= selected.countdownAt;
      selected.countdown.label.hidden = started;
      selected.countdown.value.textContent = activityCountdown(selected.countdownAt, now);
      if (!started && !document.hidden) countdownTimer = window.setTimeout(renderCountdown, 1000);
    }

    function show(index, announce = false) {
      const previous = selected;
      current = slides.length ? (index + slides.length) % slides.length : 0;
      selected = slides[current];
      const video = selected?.video;
      if (selected !== previous) {
        previous?.video?.pause();
        pendingVideo = video;
        if (video) {
          video.muted = true;
          if (video.hasAttribute('src')) video.currentTime = 0;
          else video.src = selected.media.href;
        }
      }

      if (selected?.image && !selected.image.hasAttribute('src')) selected.image.src = selected.media.href;
      slides.forEach((slide, position) => { slide.element.hidden = position !== current; });
      counter.setAttribute('aria-live', announce ? 'polite' : 'off');
      counter.textContent = selected ? (video ? 'Video ' : 'Afiche ') + (current + 1) + ' de ' + slides.length : '';
      renderCountdown();
      syncRotation();
    }

    function syncRotation() {
      window.clearTimeout(timer);
      const video = selected?.video;
      if (viewer.open || document.hidden) {
        if (video && !video.paused) {
          pendingVideo = video;
          video.pause();
        }
        return;
      }

      if (pendingVideo) {
        if (!reducedMotion.matches) pendingVideo.play().catch(() => {});
        pendingVideo = null;
      }

      if (!slides || slides.length < 2 || reducedMotion.matches || panel.querySelector(':focus-visible')) return;
      if (canHover.matches && panel.matches(':hover')) return;
      if (video && !video.ended && !video.error) return;
      timer = window.setTimeout(() => step(1, false), 7000);
    }

    function step(direction, announce = true) {
      if (slides.length < 2) return;
      const focusWasOnPoster = list.contains(document.activeElement);
      show(current + direction, announce);
      if (focusWasOnPoster) selected.trigger.focus({ preventScroll: true });
    }

    function reveal(id) {
      const index = slides.findIndex(slide => slide.element.id === id);
      if (index === -1) return;
      const element = slides[index].element;
      const wasHidden = element.hidden;
      show(index);
      if (wasHidden) return element;
    }

    function refresh(now) {
      const active = publications.filter(publication => isPublished(publication.dates, now));
      if (slides && slides.length === active.length && slides.every((slide, index) => slide === active[index])) return false;

      const activeElement = document.activeElement;
      const expiredViewer = viewer.open && !active.includes(viewedPublication);
      const targetId = location.hash.slice(1) || preferredCard;
      const requested = active.findIndex(slide => slide.element.id === targetId);
      preferredCard = undefined;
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
      if (expiredViewer) viewer.close();
      if (expiredViewer || (list.contains(activeElement) && retainedIndex === -1) || (controls.hidden && controls.contains(activeElement))) {
        (slides[current]?.trigger || empty.querySelector('a')).focus({ preventScroll: true });
      }
      return true;
    }

    window.addEventListener('hashchange', () => reveal(location.hash.slice(1))?.scrollIntoView());
    panel.addEventListener('mouseenter', syncRotation);
    panel.addEventListener('mouseleave', syncRotation);
    document.addEventListener('visibilitychange', syncRotation);
    document.addEventListener('visibilitychange', renderCountdown);
    reducedMotion.addEventListener('change', syncRotation);
    panel.addEventListener('focusin', syncRotation);
    panel.addEventListener('focusout', () => window.requestAnimationFrame(syncRotation));
    for (const button of controls.querySelectorAll('[data-activity-step]')) {
      button.addEventListener('click', () => step(Number(button.dataset.activityStep)));
    }
    panel.addEventListener('keydown', event => {
      if (slides.length < 2 || event.target instanceof HTMLVideoElement) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    });
    enableSwipe(list, step);
    list.addEventListener('ended', event => {
      if (event.target === selected?.video && !reducedMotion.matches && !document.hidden && !viewer.open) step(1, false);
    }, true);
    list.addEventListener('error', event => { if (event.target === selected?.video) syncRotation(); }, true);
    list.addEventListener('click', event => {
      if (event.defaultPrevented || viewer.open || !selected?.image || !selected.trigger.contains(event.target)) return;
      viewedPublication = selected;
      viewerImage.alt = selected.image.alt;
      viewerImage.src = selected.media.href;
      selected.trigger.focus({ preventScroll: true });
      viewer.showModal();
      syncRotation();
    });
    viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
    viewer.addEventListener('close', syncRotation);
    return {
      windows: () => publications.map(publication => publication.dates),
      refresh,
      reveal,
      replace(cards) {
        const currentCard = selected?.element.id;
        list.replaceChildren(...cards);
        publications = readPublications();
        preferredCard = currentCard;
      },
    };
  }

  function enableSwipe(list, step) {
    let start;
    let suppressClick = false;

    list.addEventListener('pointerdown', event => {
      suppressClick = false;
      start = event.pointerType === 'touch' && event.isPrimary && !event.target.closest('video[controls]') ? event : undefined;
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

  function setupWelcome(banners, endpoint) {
    const panel = document.querySelector('.welcome-banner');
    const controls = panel?.querySelector('.welcome-controls');
    if (!controls || !Array.isArray(banners?.slides)) return;
    const slides = banners.slides.filter(slide => ['banner', 'photo', 'video'].includes(slide?.mode)
      && typeof slide.alt === 'string' && /^\/api\/contenido\/medios\/[0-9a-f-]{36}$/.test(slide.url));
    if (!slides.length) return;
    // La bienvenida del HTML sirve como respaldo mientras carga la primera imagen.
    const welcomeIndex = Number.isInteger(banners.welcomeIndex) && banners.welcomeIndex >= 0
      && banners.welcomeIndex <= slides.length ? banners.welcomeIndex : 0;
    slides.splice(welcomeIndex, 0, null);
    const delay = [5, 7, 10, 15].includes(banners.seconds) ? banners.seconds * 1000 : 7000;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const viewer = document.getElementById('welcome-viewer');
    const zoom = controls.querySelector('[data-welcome-zoom]');
    const sound = controls.querySelector('[data-welcome-sound]');
    const pause = controls.querySelector('[data-welcome-pause]');
    const count = controls.querySelector('.welcome-count');
    const content = panel.querySelector('.welcome-banner-content');
    let current = welcomeIndex;
    let paused = reduced.matches;
    let timer;
    let pending;
    let video;

    function loadImage(slide) {
      if (!slide.image) {
        const image = new Image();
        image.className = 'welcome-image';
        image.alt = slide.alt;
        image.src = new URL(slide.url, endpoint).href;
        slide.image = image;
      }
      return slide.image;
    }

    function schedule() {
      clearTimeout(timer);
      if (video) {
        if (paused || document.hidden || pending) video.pause();
        else if (video.ended) step(1);
        else if (video.paused) {
          const playing = video;
          playing.play().catch(error => {
            if (video === playing && error.name === 'NotAllowedError') setPaused(true);
          });
        }
        return;
      }
      if (paused || document.hidden || viewer.open || slides.length < 2 || pending
        || content.contains(document.activeElement) || zoom.matches(':focus-visible')) return;
      // Descarga la siguiente imagen durante la espera, sin adelantar la carga de videos.
      const next = slides[(current + 1) % slides.length];
      if (next && next.mode !== 'video') loadImage(next);
      timer = setTimeout(() => step(1), delay);
    }

    function setPaused(value) {
      paused = value;
      pause.setAttribute('aria-label', paused ? 'Reanudar carrusel' : 'Pausar carrusel');
      pause.firstElementChild.className = paused ? 'fa fa-play' : 'fa fa-pause';
      schedule();
    }

    function step(direction) {
      if (slides.length < 2 || viewer.open || content.contains(document.activeElement)) return;
      goTo((current + direction + slides.length) % slides.length, direction);
    }

    function goTo(index, direction = 1) {
      clearTimeout(timer);
      video?.pause();
      const slide = slides[index];
      function skipUnavailable() {
        pending = null;
        slides.splice(index, 1);
        if (index < current) current--;
        if (slides.length === 1) {
          controls.hidden = true;
          panel.removeAttribute('data-carousel');
          panel.removeAttribute('aria-roledescription');
        }
        const next = direction < 0 ? index - 1 : index;
        goTo((next + slides.length) % slides.length, direction);
      }
      function show(media) {
        pending = null;
        if (video) {
          video.onended = video.onerror = null;
          video.removeAttribute('src');
          video.load();
        }
        panel.querySelector('.welcome-image')?.remove();
        current = index;
        video = slide?.mode === 'video' ? media : null;
        content.inert = Boolean(slide && slide.mode !== 'photo');
        if (slide) {
          panel.dataset.slide = slide.mode;
          content.before(media);
        } else delete panel.dataset.slide;
        zoom.hidden = !slide || Boolean(video) || typeof viewer.showModal !== 'function';
        if (sound) sound.hidden = !video;
        if (video) {
          updateSound();
          video.onended = () => {
            if (!paused && !document.hidden && !pending) step(1);
          };
          video.onerror = () => { if (!pending) skipUnavailable(); };
        }
        count.textContent = (current + 1) + ' / ' + slides.length;
        schedule();
      }
      if (slide?.mode === 'video') {
        const clip = document.createElement('video');
        clip.className = 'welcome-image';
        clip.setAttribute('aria-label', slide.alt);
        clip.muted = true;
        clip.playsInline = true;
        clip.preload = 'metadata';
        clip.src = new URL(slide.url, endpoint).href;
        return show(clip);
      }
      if (!slide) return show();
      const image = loadImage(slide);
      if (image.complete) return image.naturalWidth ? show(image) : skipUnavailable();
      pending = image;
      image.onload = () => {
        image.onload = image.onerror = null;
        if (pending !== image) return;
        if (content.contains(document.activeElement) || viewer.open) {
          pending = null;
          return;
        }
        show(image);
      };
      image.onerror = () => { if (pending === image) skipUnavailable(); };
    }

    controls.hidden = false;
    panel.setAttribute('data-carousel', '');
    panel.setAttribute('aria-roledescription', 'carrusel');
    count.textContent = (current + 1) + ' / ' + slides.length;
    function updateSound() {
      if (!sound) return;
      sound.setAttribute('aria-label', video.muted ? 'Activar sonido' : 'Silenciar video');
      sound.firstElementChild.className = video.muted ? 'fa fa-volume-off' : 'fa fa-volume-up';
    }
    sound?.addEventListener('click', () => {
      if (!video) return;
      video.muted = !video.muted;
      updateSound();
    });
    pause.addEventListener('click', () => setPaused(!paused));
    for (const button of controls.querySelectorAll('[data-welcome-step]')) {
      button.addEventListener('click', () => step(Number(button.dataset.welcomeStep)));
    }
    panel.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || !controls.contains(event.target)) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    });
    zoom.addEventListener('click', () => {
      const image = viewer.querySelector('img');
      image.src = slides[current].image.src;
      image.alt = slides[current].alt;
      viewer.showModal();
      schedule();
    });
    viewer.addEventListener('close', schedule);
    enableSwipe(panel, step);
    panel.addEventListener('focusin', schedule);
    panel.addEventListener('focusout', () => requestAnimationFrame(schedule));
    document.addEventListener('visibilitychange', schedule);
    reduced.addEventListener('change', () => setPaused(reduced.matches));
    setPaused(paused);
    if (welcomeIndex > 0 && !content.contains(document.activeElement)) goTo(0);
  }

  function isLocalPreview() {
    return location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  }

  function buildActivityCard(activity, endpoint) {
    if (!activity || !/^[a-z0-9-]{1,64}$/.test(activity.id) || typeof activity.title !== 'string' || !activity.title.trim()) return null;
    if (!Number.isFinite(parsePublicationTime(activity.expiresAt))) return null;
    const media = activity.media;
    if (!media || !['image', 'video'].includes(media.type) || typeof media.url !== 'string') return null;
    const apiMedia = /^\/api\/contenido\/medios\/[0-9a-f-]+$/.test(media.url);
    const existingPoster = /^\/images\/[\w./-]+\.(?:png|jpe?g|webp)$/i.test(media.url) && !media.url.includes('..');
    if (!apiMedia && !existingPoster) return null;

    const card = document.createElement('article');
    card.className = 'activity-card';
    card.id = activity.id;
    card.hidden = true;
    card.dataset.publishAt = activity.publishAt || '';
    card.dataset.expiresAt = activity.expiresAt;
    card.dataset.countdownAt = activity.countdownAt || '';

    const assetUrl = new URL(media.url, apiMedia ? endpoint : location.href).href;
    const control = document.createElement(media.type === 'video' ? 'video' : 'button');
    if (media.type === 'video') {
      control.className = 'activity-video';
      control.dataset.video = assetUrl;
      control.controls = true;
      control.muted = true;
      control.playsInline = true;
      control.preload = 'none';
      control.setAttribute('aria-label', activity.title);
    } else {
      control.type = 'button';
      control.className = 'activity-poster';
      control.dataset.poster = assetUrl;
      control.setAttribute('aria-haspopup', 'dialog');
      control.setAttribute('aria-controls', 'activity-viewer');
      control.setAttribute('aria-label', 'Ampliar afiche de ' + activity.title);
      const image = document.createElement('img');
      image.alt = media.alt || activity.title;
      image.decoding = 'async';
      const icon = document.createElement('span');
      icon.setAttribute('aria-hidden', 'true');
      const magnifier = document.createElement('i');
      magnifier.className = 'fa fa-search-plus';
      icon.append(magnifier);
      control.append(image, icon);
    }

    const info = document.createElement('div');
    info.className = 'activity-card-info';
    const title = document.createElement('h3');
    title.textContent = activity.title;
    const detail = document.createElement('p');
    detail.textContent = activity.description || '';
    info.append(title, detail);
    card.append(control, info);
    return card;
  }

  async function loadPublishedContent(activities, refresh, refreshSearch) {
    const route = document.getElementById('actividades').dataset.contentUrl;
    if (!route || !/^https?:$/.test(location.protocol)) return;
    const endpoint = new URL(route, isLocalPreview() ? 'http://127.0.0.1:8788/' : location.href);
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(4000) });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
      const content = await response.json();
      if (content.version !== 1) return;
      for (const link of document.querySelectorAll('[data-membership-link]')) {
        link.hidden = content.membershipEnabled !== true;
      }
      refreshSearch?.();
      if (!Array.isArray(content.activities)) return;
      const cards = content.activities.map(activity => buildActivityCard(activity, endpoint));
      if (cards.some(card => !card)) return;
      for (const field of document.querySelectorAll('[data-editable]')) {
        const value = content.texts?.[field.dataset.editable];
        if (typeof value === 'string' && value.trim()) field.textContent = value;
      }
      for (const field of document.querySelectorAll('[data-editable-time]')) {
        const value = content.texts?.[field.dataset.editableTime];
        if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) continue;
        const [hour, minute] = value.split(':');
        field.dateTime = value;
        field.textContent = (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' a. m.' : ' p. m.');
      }
      activities.replace(cards);
      refresh();
      setupWelcome(content.banners, endpoint);
    } catch {
      // Keep the HTML version available when the content service is offline.
    }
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
      const focusedResult = results.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
      const index = [...document.querySelectorAll(searchTargets)].map(section => {
        const target = section.matches('a[href]') ? section : section.querySelector('h2, h3');
        const title = target.textContent.trim();
        const detail = section.querySelector('.activity-card-info p')?.textContent || '';
        const keywords = searchWords([title, section.dataset.search, detail].join(' '));
        return { href: target.getAttribute('href') || '#' + section.id, title, keywords };
      });
      const matches = index.filter(entry => words.every(word => entry.keywords.some(keyword => keyword.startsWith(word))));
      const items = matches.map(entry => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = entry.href;
        link.textContent = entry.title;
        item.append(link);
        return item;
      });
      results.replaceChildren(...items);
      emptyMessage.hidden = matches.length !== 0;
      if (focusedResult) {
        const replacement = [...results.querySelectorAll('a')].find(link => link.getAttribute('href') === focusedResult);
        (replacement || input).focus();
      }
    }

    function openSearch() {
      if (document.querySelector('dialog[open]')) return;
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
      if (result?.hash) revealActivity?.(result.hash.slice(1));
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
  const refreshPublications = watchPublicationDates(() => [...activities.windows(), live.dates], now => {
    const agendaChanged = activities.refresh(now);
    const liveChanged = live.refresh(now);
    if (agendaChanged || liveChanged) refreshSearch?.();
  });
  live.watchLive(() => { if (live.refresh(Date.now())) refreshSearch?.(); });
  void loadPublishedContent(activities, refreshPublications, refreshSearch);
})();
