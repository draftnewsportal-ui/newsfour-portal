// Malayalam News Portal - Front Page Reader Logic

let currentCategory = 'All';
let allArticles = [];
let portalSettings = {};

document.addEventListener('DOMContentLoaded', () => {
  displayTodayDate();
  loadSettings();
  loadArticles();
  setupEventListeners();
});

function displayTodayDate() {
  const now = new Date();
  const weekdays = ['ഞായറാഴ്ച', 'തിങ്കളാഴ്ച', 'ചൊവ്വാഴ്ച', 'ബുധനാഴ്ച', 'വ്യാഴാഴ്ച', 'വെള്ളിയാഴ്ച', 'ശനിയാഴ്ച'];
  const months = [
    'ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മെയ്', 'ജൂൺ',
    'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'
  ];

  const dayName = weekdays[now.getDay()];
  const monthName = months[now.getMonth()];
  const dateNum = now.getDate();
  const yearNum = now.getFullYear();

  const el = document.getElementById('currentDate');
  if (el) el.textContent = `${dayName}, ${dateNum} ${monthName} ${yearNum} • ഡിജിറ്റൽ എഡിഷൻ`;
}

// English Segment Names Formatter
function formatSegmentName(cat) {
  if (!cat) return 'NEWS';
  const c = String(cat).trim();
  const map = {
    'കേരളം': 'KERALA',
    'ക്രൈം': 'CRIME',
    'പ്രാദേശികം': 'LOCAL',
    'ലോക്കൽ': 'LOCAL',
    'ദേശീയം': 'NATIONAL',
    'കായികം': 'SPORTS',
    'ബിസിനസ്': 'BUSINESS',
    'വിനോദം': 'ENTERTAINMENT',
    'സിനിമ': 'ENTERTAINMENT',
    'പ്രവാസം': 'GULF',
    'ജീവിതശൈലി': 'LIFESTYLE',
    'വാർത്തകൾ': 'NEWS',
    'kerala': 'KERALA',
    'crime': 'CRIME',
    'local': 'LOCAL',
    'national': 'NATIONAL',
    'sports': 'SPORTS',
    'business': 'BUSINESS',
    'entertainment': 'ENTERTAINMENT',
    'cinema': 'ENTERTAINMENT',
    'gulf': 'GULF'
  };
  return map[c] || c.toUpperCase();
}

// 1. Load Settings (Breaking News Ticker & Portal Name & Featured Stories)
async function loadSettings() {
  try {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    const data = await res.json();
    portalSettings = data || {};

    if (data.portalName) {
      const titleEl = document.getElementById('mastheadTitle');
      if (titleEl) titleEl.textContent = data.portalName;
    }
    if (data.tagline) {
      const tagEl = document.getElementById('mastheadTagline');
      if (tagEl) tagEl.textContent = data.tagline;
    }
    if (data.description) {
      const descEl = document.getElementById('footerDescription');
      if (descEl) descEl.textContent = data.description;
    }
    if (data.location) {
      const locEl = document.getElementById('footerLocation');
      if (locEl) locEl.innerHTML = `<i class="fa-solid fa-location-dot" style="color:#FFC400; margin-right:6px;"></i> ${escapeHtml(data.location)}`;
    }
    if (data.contactEmail) {
      const mailEl = document.getElementById('footerContactEmail');
      if (mailEl) {
        mailEl.textContent = data.contactEmail;
        mailEl.href = `mailto:${data.contactEmail}`;
      }
    }
    if (data.contactPhone) {
      const phoneEl = document.getElementById('footerContactPhone');
      if (phoneEl) phoneEl.textContent = data.contactPhone;
    }

    // Apply CMS-selected top banner animation (colors kept fixed)
    if (typeof window.applyBannerAnimation === 'function') {
      window.applyBannerAnimation(document.querySelector('.masthead'), data.bannerAnimation);
    }

    // Breaking news continuous banner (safe no-op if legacy #breakingBar is absent)
    renderBreakingTicker(data.breakingNews);

    // If articles already loaded, re-render while preserving any active search query
    if (allArticles.length > 0) {
      const searchEl = document.getElementById('searchInput');
      if (searchEl && searchEl.value.trim()) {
        applySearchFilter(searchEl.value);
      } else {
        renderPage();
      }
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

let breakingSlideTimer = null;

function renderBreakingTicker(breakingData) {
  const bar = document.getElementById('breakingBar');
  if (!bar) return;
  const group1 = document.getElementById('breakingGroup1');
  const group2 = document.getElementById('breakingGroup2');

  if (!breakingData || !breakingData.enabled) {
    if (bar) bar.classList.add('hidden');
    return;
  }

  let items = [];
  if (Array.isArray(breakingData.items) && breakingData.items.length > 0) {
    items = breakingData.items;
  } else if (breakingData.text) {
    items = [{ text: breakingData.text, link: breakingData.link || '' }];
  }

  if (items.length === 0) {
    if (bar) bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  if (group2) group2.style.display = 'none';

  let currentIndex = 0;

  function startTimer() {
    if (breakingSlideTimer) clearInterval(breakingSlideTimer);
    if (items.length > 1) {
      breakingSlideTimer = setInterval(() => {
        currentIndex = (currentIndex + 1) % items.length;
        showSlide(currentIndex);
      }, 5500);
    }
  }

  function showSlide(idx) {
    const item = items[idx];
    const thumb = item.imageUrl
      ? `<img src="${escapeHtml(item.imageUrl)}" alt="" class="breaking-slide-thumb">`
      : '<span class="breaking-live-dot" aria-hidden="true"></span>';

    const navHtml = items.length > 1
      ? `<div class="breaking-controls">
           <span class="breaking-counter">${idx + 1}/${items.length}</span>
           <button type="button" class="breaking-nav-btn" data-dir="-1" title="Previous"><i class="fa-solid fa-chevron-left"></i></button>
           <button type="button" class="breaking-nav-btn" data-dir="1" title="Next"><i class="fa-solid fa-chevron-right"></i></button>
         </div>`
      : '';

    if (group1) {
      group1.innerHTML = `
        <div class="breaking-box-shell">
          <a href="${item.link ? escapeHtml(item.link) : '#'}" class="breaking-slide-box">
            ${thumb}
            <span class="breaking-slide-text">${escapeHtml(item.text)}</span>
          </a>
          ${navHtml}
        </div>
      `;

      const btns = group1.querySelectorAll('.breaking-nav-btn');
      btns.forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const dir = Number(btn.getAttribute('data-dir'));
          currentIndex = (currentIndex + dir + items.length) % items.length;
          showSlide(currentIndex);
          startTimer();
        });
      });
    }
  }

  showSlide(0);
  startTimer();

  bar.onmouseenter = () => {
    if (breakingSlideTimer) clearInterval(breakingSlideTimer);
  };
  bar.onmouseleave = () => {
    startTimer();
  };
}

// 2. Load Articles
async function loadArticles() {
  try {
    const res = await fetch('/api/articles');
    allArticles = await res.json();
    const q = new URLSearchParams(window.location.search).get('search');
    if (q && q.trim()) {
      applySearchFilter(q.trim());
    } else {
      renderPage();
    }
  } catch (err) {
    console.error('Failed to load articles:', err);
    document.getElementById('leadArticleContainer').innerHTML =
      '<p style="padding:2rem; color:red;">വാർത്തകൾ ലഭ്യമാക്കുന്നതിൽ തടസ്സം നേരിട്ടു. സെർവർ പരിശോധിക്കുക.</p>';
  }
}

function renderPage() {
  const filtered = currentCategory === 'All'
    ? allArticles
    : allArticles.filter(a => {
        if (!a.category) return false;
        const mapped = formatSegmentName(a.category);
        return mapped.toLowerCase() === currentCategory.toLowerCase() ||
               a.category.toLowerCase() === currentCategory.toLowerCase();
      });

  const excludedIds = renderHeroTrio(filtered);
  renderGrid(filtered, excludedIds);

  const countEl = document.getElementById('storyCountText');
  if (countEl) countEl.textContent = `${filtered.length} Stories`;
}

// 🏆 HERO BREAKING CAROUSEL (1 Rotating Breaking Box on Top + 4 Bottom Desktop / 3 Mobile)
// + Synced Scroll-to-Dock Mini Breaking Band
let heroCarouselTimer = null;
let heroSlides = [];
let heroIndex = 0;
let scrollWatcherAttached = false;

function stopHeroCarousel() {
  if (heroCarouselTimer) {
    clearInterval(heroCarouselTimer);
    heroCarouselTimer = null;
  }
  const card = document.getElementById('heroBreakingCard');
  const dock = document.getElementById('dockedBreakingBar');
  if (card) card.classList.add('carousel-paused');
  if (dock) dock.classList.add('carousel-paused');
}

function startHeroCarousel() {
  if (heroCarouselTimer) {
    clearInterval(heroCarouselTimer);
    heroCarouselTimer = null;
  }
  const card = document.getElementById('heroBreakingCard');
  const dock = document.getElementById('dockedBreakingBar');
  if (card) card.classList.remove('carousel-paused');
  if (dock) dock.classList.remove('carousel-paused');

  if (heroSlides.length > 1) {
    heroCarouselTimer = setInterval(() => {
      advanceHeroSlide(1);
    }, 3000);
  }
}

function advanceHeroSlide(dirOrIdx, isExact = false) {
  if (heroSlides.length <= 1) return;
  const goingBack = isExact ? dirOrIdx < heroIndex : dirOrIdx < 0;
  const stage = document.getElementById('heroSlideStage');
  if (stage) {
    stage.classList.add(goingBack ? 'hero-sliding-out-right' : 'hero-sliding-out');
  }
  setTimeout(() => {
    heroIndex = isExact
      ? dirOrIdx
      : (heroIndex + dirOrIdx + heroSlides.length) % heroSlides.length;
    renderActiveHeroSlide(goingBack ? 'left' : 'right');
    renderDockedBreakingBar();
  }, 160);
}

function renderActiveHeroSlide(enterFrom = 'right') {
  const card = document.getElementById('heroBreakingCard');
  if (!card || heroSlides.length === 0) return;

  const story = heroSlides[heroIndex];
  const fallbackImg = 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?auto=format&fit=crop&w=1000&q=80';
  const storyHref = story.href || (story.id ? `/article.html?id=${story.id}` : '#');

  const dotsHtml = heroSlides.length > 1
    ? `<div class="hero-carousel-controls">
         <div class="hero-dots">
           ${heroSlides.map((_, i) => `<button type="button" class="hero-dot ${i === heroIndex ? 'active' : ''}" data-idx="${i}" aria-label="Story ${i + 1}"></button>`).join('')}
         </div>
         <div class="hero-arrows">
           <button type="button" class="hero-arrow-btn" data-dir="-1" title="Previous"><i class="fa-solid fa-chevron-left"></i></button>
           <button type="button" class="hero-arrow-btn" data-dir="1" title="Next"><i class="fa-solid fa-chevron-right"></i></button>
         </div>
       </div>`
    : '';

  const progressBar = heroSlides.length > 1
    ? `<div class="hero-progress-track"><div class="hero-progress-fill"></div></div>`
    : '';

  const isBreakingActive = story.isBreakingSlide !== false;
  const labelHtml = isBreakingActive
    ? `<span class="hero-breaking-label"><span class="radar-dot"></span> BREAKING</span>`
    : '';
  const slideAnimClass = enterFrom === 'left' ? 'hero-slide-in-left' : 'hero-slide-in';

  card.innerHTML = `
    <div id="heroSlideStage" class="hero-slide-stage ${slideAnimClass}">
      <a href="${escapeHtml(storyHref)}" class="trio-top-img-wrap">
        <img src="${escapeHtml(story.imageUrl || fallbackImg)}" alt="${escapeHtml(story.title)}" loading="lazy" onerror="this.onerror=null;this.src='${fallbackImg}';">
      </a>
      <div class="trio-top-body">
        <div class="hero-label-row">
          ${labelHtml}
          <span class="category-tag">${escapeHtml(formatSegmentName(story.category || 'BREAKING'))}</span>
        </div>
        <h2 class="trio-top-title">
          <a href="${escapeHtml(storyHref)}">${escapeHtml(story.title)}</a>
        </h2>
        <p class="trio-top-excerpt">${escapeHtml(story.excerpt || '')}</p>
        <div class="hero-footer-row">
          <div class="trio-meta">
            <span><i class="fa-regular fa-clock"></i> ${formatTimeAgo(story.publishedAt)}</span>
          </div>
          ${dotsHtml}
        </div>
      </div>
    </div>
    ${progressBar}
  `;

  card.querySelectorAll('.hero-dot').forEach(dot => {
    dot.addEventListener('click', (e) => {
      e.preventDefault();
      const idx = Number(dot.getAttribute('data-idx'));
      if (idx !== heroIndex) {
        advanceHeroSlide(idx, true);
        startHeroCarousel();
      }
    });
  });

  card.querySelectorAll('.hero-arrow-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const dir = Number(btn.getAttribute('data-dir'));
      advanceHeroSlide(dir, false);
      startHeroCarousel();
    });
  });
}

function renderDockedBreakingBar() {
  const dock = document.getElementById('dockedBreakingBar');
  if (!dock || heroSlides.length === 0) return;

  const bnEnabled = portalSettings?.breakingNews?.enabled !== false;
  if (!bnEnabled && heroSlides.length <= 1) {
    dock.classList.remove('visible');
    dock.innerHTML = '';
    return;
  }

  const story = heroSlides[heroIndex];
  const fallbackImg = 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?auto=format&fit=crop&w=1000&q=80';
  const storyHref = story.href || (story.id ? `/article.html?id=${story.id}` : '#');
  const progressBar = heroSlides.length > 1
    ? `<div class="docked-progress-track"><div class="docked-progress-fill"></div></div>`
    : '';

  dock.innerHTML = `
    <div class="docked-breaking-inner">
      <a href="${escapeHtml(storyHref)}" class="docked-mini-box docked-slide-in">
        <img src="${escapeHtml(story.imageUrl || fallbackImg)}" alt="" class="docked-mini-thumb" onerror="this.onerror=null;this.src='${fallbackImg}';">
        <span class="radar-dot" aria-hidden="true"></span>
        <span class="docked-breaking-text">${escapeHtml(story.title)}</span>
        ${progressBar}
      </a>
    </div>
  `;
}

function attachScrollDockWatcher() {
  if (scrollWatcherAttached) return;
  scrollWatcherAttached = true;

  const onScroll = () => {
    const dock = document.getElementById('dockedBreakingBar');
    const card = document.getElementById('heroBreakingCard');
    if (!dock || !card || heroSlides.length === 0) return;

    const bnEnabled = portalSettings?.breakingNews?.enabled !== false;
    if (!bnEnabled && heroSlides.length <= 1) {
      dock.classList.remove('visible');
      return;
    }

    const rect = card.getBoundingClientRect();
    if (rect.bottom < 12) {
      dock.classList.add('visible');
    } else {
      dock.classList.remove('visible');
    }
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

function buildBreakingSlidesFromSettings(articles) {
  const bn = portalSettings?.breakingNews;
  if (!bn || bn.enabled === false) return [];
  const items = Array.isArray(bn.items) ? bn.items : [];
  if (items.length === 0) return [];

  return items.slice(0, 6).map(item => {
    let matchedArticle = null;
    if (item.link && item.link.includes('id=')) {
      const m = item.link.match(/id=([^&]+)/);
      if (m) matchedArticle = allArticles.find(a => a.id === m[1]) || articles.find(a => a.id === m[1]);
    }
    return {
      id: matchedArticle ? matchedArticle.id : item.id,
      href: item.link || (matchedArticle ? `/article.html?id=${matchedArticle.id}` : '#'),
      title: item.text || (matchedArticle ? matchedArticle.title : ''),
      imageUrl: item.imageUrl || (matchedArticle ? matchedArticle.imageUrl : ''),
      excerpt: matchedArticle ? matchedArticle.excerpt : '',
      category: matchedArticle ? matchedArticle.category : 'BREAKING',
      author: matchedArticle ? matchedArticle.author : 'NEWSFOUR Desk',
      publishedAt: matchedArticle ? matchedArticle.publishedAt : (bn.updatedAt || new Date().toISOString()),
      isBreakingSlide: true
    };
  }).filter(s => s.title);
}

function renderHeroTrio(articles) {
  const container = document.getElementById('leadSection');
  if (!container) return [];

  if (!articles || articles.length === 0) {
    container.style.display = 'none';
    stopHeroCarousel();
    return [];
  }
  container.style.display = 'flex';

  // 1. Identify Primary Lead Story + Build Breaking Box Carousel from CMS Settings
  const feat = portalSettings?.featuredStories || {};
  let topStory = null;
  if (feat.topId) {
    topStory = articles.find(a => a.id === feat.topId);
  }
  if (!topStory) {
    topStory = articles.find(a => a.isLead) || articles[0];
  }

  const bnEnabled = portalSettings?.breakingNews?.enabled !== false;
  const cmsSlides = currentCategory === 'All' ? buildBreakingSlidesFromSettings(articles) : [];

  if (cmsSlides.length > 0) {
    heroSlides = cmsSlides;
  } else if (bnEnabled) {
    heroSlides = [{ ...topStory, isBreakingSlide: true }];
    for (const art of articles) {
      if (heroSlides.length >= 4) break;
      if (art.isBreaking && !heroSlides.some(s => s.id === art.id)) {
        heroSlides.push({ ...art, isBreakingSlide: true });
      }
    }
    for (const art of articles) {
      if (heroSlides.length >= 4) break;
      if (!heroSlides.some(s => s.id === art.id)) {
        heroSlides.push({ ...art, isBreakingSlide: true });
      }
    }
  } else {
    heroSlides = [{ ...topStory, isBreakingSlide: false }];
  }
  heroIndex = 0;

  // 2. Automatically pick the Top 4 Most-Read stories in the last 24 hours (3 shown on mobile, 4 on desktop)
  const usedIds = cmsSlides.length > 0 ? [] : [topStory.id];
  const heroIdsSet = new Set([...usedIds, ...heroSlides.map(s => s.id).filter(Boolean)]);
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const sortByLast24hReads = (a, b) => {
    const v24Diff = (Number(b.views24h) || 0) - (Number(a.views24h) || 0);
    if (v24Diff !== 0) return v24Diff;

    const aRecent = (nowMs - new Date(a.publishedAt).getTime()) <= dayMs ? 1 : 0;
    const bRecent = (nowMs - new Date(b.publishedAt).getTime()) <= dayMs ? 1 : 0;
    if (bRecent !== aRecent) return bRecent - aRecent;

    const viewsDiff = (Number(b.views) || 0) - (Number(a.views) || 0);
    if (viewsDiff !== 0) return viewsDiff;

    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  };

  const preferredPool = articles.filter(a => !heroIdsSet.has(a.id)).sort(sortByLast24hReads);
  const bottomStories = [];

  for (const art of preferredPool) {
    if (bottomStories.length >= 4) break;
    bottomStories.push(art);
    usedIds.push(art.id);
  }

  if (bottomStories.length < 4) {
    const remainingPool = articles
      .filter(a => !bottomStories.some(b => b.id === a.id))
      .sort(sortByLast24hReads);
    for (const art of remainingPool) {
      if (bottomStories.length >= 4) break;
      bottomStories.push(art);
      usedIds.push(art.id);
    }
  }

  // 3. Render Carousel Shell + Bottom Stories Row
  const fallbackImg = 'https://images.unsplash.com/photo-1585829365295-ab7cd400c167?auto=format&fit=crop&w=1000&q=80';
  let bottomHtml = '';
  if (bottomStories.length > 0) {
    bottomHtml = `
      <div class="trio-bottom-row">
        ${bottomStories.map((bStory) => `
          <article class="trio-sub-card">
            <a href="/article.html?id=${bStory.id}" class="trio-sub-img-wrap">
              <img src="${escapeHtml(bStory.imageUrl || fallbackImg)}" alt="${escapeHtml(bStory.title)}" loading="lazy" onerror="this.onerror=null;this.src='${fallbackImg}';">
            </a>
            <div class="trio-sub-body">
              <span class="category-tag">${escapeHtml(formatSegmentName(bStory.category))}</span>
              <h3 class="trio-sub-title">
                <a href="/article.html?id=${bStory.id}">${escapeHtml(bStory.title)}</a>
              </h3>
              <div class="trio-meta">
                <span><i class="fa-regular fa-clock"></i> ${formatTimeAgo(bStory.publishedAt)}</span>
              </div>
            </div>
          </article>
        `).join('')}
      </div>
    `;
  }

  container.innerHTML = `<article id="heroBreakingCard" class="trio-top-card"></article>${bottomHtml}`;

  const card = document.getElementById('heroBreakingCard');
  if (card) {
    card.onmouseenter = stopHeroCarousel;
    card.onmouseleave = startHeroCarousel;

    // Mobile touch-and-hold pause + horizontal swipe navigation
    let touchStartX = 0;
    let touchStartY = 0;
    let suppressNextClick = false;

    card.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length > 0) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
      suppressNextClick = false;
      stopHeroCarousel();
    }, { passive: true });

    card.addEventListener('touchend', (e) => {
      if (e.changedTouches && e.changedTouches.length > 0) {
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          suppressNextClick = true;
          advanceHeroSlide(dx < 0 ? 1 : -1, false);
        }
      }
      startHeroCarousel();
    }, { passive: true });

    card.addEventListener('touchcancel', () => {
      suppressNextClick = false;
      startHeroCarousel();
    }, { passive: true });

    card.addEventListener('click', (e) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
      }
    }, true);
  }

  const dock = document.getElementById('dockedBreakingBar');
  if (dock) {
    dock.onmouseenter = stopHeroCarousel;
    dock.onmouseleave = startHeroCarousel;
  }

  renderActiveHeroSlide();
  renderDockedBreakingBar();
  startHeroCarousel();
  attachScrollDockWatcher();

  return usedIds;
}

function renderGrid(articles, excludedIds = []) {
  const grid = document.getElementById('storiesGrid');
  const title = document.getElementById('gridSectionTitle');

  title.textContent = currentCategory === 'All' ? 'LATEST NEWS' : `${formatSegmentName(currentCategory)} NEWS`;

  // Exclude the 3 top stories from repeating in the grid below
  const gridArticles = articles.filter(a => !excludedIds.includes(a.id));

  if (gridArticles.length === 0) {
    grid.innerHTML = '<div style="grid-column:1/-1; padding:2rem; text-align:center; color:var(--text-secondary); background:white; border-radius:8px;">No stories available in this segment yet.</div>';
    return;
  }

  grid.innerHTML = gridArticles.map(a => `
    <article class="story-card">
      <div class="story-card-img-wrap">
        <a href="/article.html?id=${a.id}">
          <img src="${escapeHtml(a.imageUrl)}" alt="${escapeHtml(a.title)}" loading="lazy">
        </a>
        ${a.isBreaking ? '<span class="breaking-flag"><i class="fa-solid fa-bolt"></i> BREAKING</span>' : ''}
      </div>
      <div class="story-card-body">
        <span class="category-tag">${escapeHtml(formatSegmentName(a.category))}</span>
        <h3 class="story-card-title">
          <a href="/article.html?id=${a.id}">${escapeHtml(a.title)}</a>
        </h3>
        <p class="story-card-excerpt">${escapeHtml(a.excerpt || '')}</p>
        <div class="article-meta">
          <span><i class="fa-regular fa-clock"></i> ${formatTimeAgo(a.publishedAt)}</span>
        </div>
      </div>
    </article>
  `).join('');
}

function applySearchFilter(rawQuery) {
  const q = rawQuery.toLowerCase().trim();
  if (!q) {
    renderPage();
    return;
  }
  const matched = allArticles.filter(a =>
    a.title.toLowerCase().includes(q) ||
    (a.excerpt && a.excerpt.toLowerCase().includes(q)) ||
    (a.content && a.content.toLowerCase().includes(q))
  );
  const excludedIds = renderHeroTrio(matched);
  renderGrid(matched, excludedIds);
}

// 3. Event Listeners (Category tabs & search)
function setupEventListeners() {
  const urlParams = new URLSearchParams(window.location.search);
  const initialCat = urlParams.get('category');
  const initialSearch = urlParams.get('search');
  if (initialCat) {
    currentCategory = initialCat;
  }

  const tabs = document.querySelectorAll('.category-tab');
  tabs.forEach(tab => {
    if (initialCat) {
      const tCat = tab.getAttribute('data-category') || '';
      tab.classList.toggle('active', tCat.toLowerCase() === initialCat.toLowerCase());
    }
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentCategory = tab.getAttribute('data-category');
      renderPage();
    });
  });

  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    if (initialSearch) searchInput.value = initialSearch;
    searchInput.addEventListener('input', (e) => {
      applySearchFilter(e.target.value);
    });
  }
}

function filterByCat(cat) {
  currentCategory = cat;
  const tabs = document.querySelectorAll('.category-tab');
  tabs.forEach(t => {
    if (t.getAttribute('data-category')?.toLowerCase() === cat.toLowerCase()) t.classList.add('active');
    else t.classList.remove('active');
  });
  renderPage();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// English Time Ago & Publishing Time Formatter
function formatTimeAgo(isoDate) {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  const now = new Date();
  const diffSec = Math.floor((now - date) / 1000);

  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    return m === 1 ? '1 min ago' : `${m} mins ago`;
  }
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    return h === 1 ? '1 hr ago' : `${h} hrs ago`;
  }

  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'Yesterday';
  if (days <= 7) return `${days} days ago`;

  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
