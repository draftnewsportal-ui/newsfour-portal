// Editorial CMS Admin Logic

let currentBreakingItems = [];
let allAdminArticles = [];
let savedAdminSettings = {};

function getCmsAuthHeaders(extra = {}) {
  const token = localStorage.getItem('cms_token');
  return {
    ...extra,
    ...(token ? { 'Authorization': 'Bearer ' + token, 'x-auth-token': token } : {})
  };
}

async function cmsFetch(url, options = {}) {
  const headers = getCmsAuthHeaders(options.headers || {});
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    localStorage.removeItem('cms_token');
    window.location.replace('/login.html');
    throw new Error('Unauthorized');
  }
  return res;
}

document.addEventListener('DOMContentLoaded', () => {
  loadAdminSettings();
  loadAdminArticles();
});

// 1. Load Settings (Breaking ticker, portal name & featured stories)
async function loadAdminSettings() {
  try {
    const res = await cmsFetch('/api/settings');
    const data = await res.json();
    savedAdminSettings = data || {};

    if (data.breakingNews) {
      const bn = data.breakingNews;
      document.getElementById('alertEnabledCheckbox').checked = Boolean(bn.enabled);

      if (Array.isArray(bn.items) && bn.items.length > 0) {
        currentBreakingItems = bn.items;
      } else if (bn.text) {
        currentBreakingItems = [{ id: 'brk-1', text: bn.text, link: bn.link || '' }];
      } else {
        currentBreakingItems = [];
      }

      updateTickerStatusUI(bn.enabled);
      renderBreakingItemsList();
    }

    if (allAdminArticles.length > 0) {
      populateFeaturedStoriesDropdowns(allAdminArticles, data.featuredStories);
    }

    if (data.location && document.getElementById('settingLocation')) {
      document.getElementById('settingLocation').value = data.location;
    }
    if (data.contactEmail && document.getElementById('settingContactEmail')) {
      document.getElementById('settingContactEmail').value = data.contactEmail;
    }
    if (data.contactPhone && document.getElementById('settingContactPhone')) {
      document.getElementById('settingContactPhone').value = data.contactPhone;
    }
    if (data.description && document.getElementById('settingDescription')) {
      document.getElementById('settingDescription').value = data.description;
    }

    initBannerAnimControls(data.bannerAnimation);
    updateSiteStatusUI(Boolean(data.siteMaintenance && data.siteMaintenance.enabled));
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

function updateSiteStatusUI(isDown) {
  const statEl = document.getElementById('statSiteMode');
  const btnEl = document.getElementById('toggleSiteDownBtn');
  if (statEl) {
    statEl.textContent = isDown ? 'DOWN' : 'LIVE';
    statEl.style.color = isDown ? '#dc2626' : '#16a34a';
  }
  if (btnEl) {
    if (isDown) {
      btnEl.style.background = '#16a34a';
      btnEl.innerHTML = '<i class="fa-solid fa-play"></i> Bring Website Live';
    } else {
      btnEl.style.background = '#991b1b';
      btnEl.innerHTML = '<i class="fa-solid fa-power-off"></i> Take Website Down';
    }
  }
}

async function toggleSiteMaintenance() {
  const currentlyDown = Boolean(savedAdminSettings?.siteMaintenance?.enabled);
  const nextDown = !currentlyDown;
  const btnEl = document.getElementById('toggleSiteDownBtn');
  if (btnEl) btnEl.disabled = true;

  try {
    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteMaintenance: { enabled: nextDown } })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      savedAdminSettings = data.settings;
      updateSiteStatusUI(nextDown);
      showNotice(
        nextDown
          ? 'Website is now DOWN (Maintenance Mode ON).'
          : 'Website is now LIVE again!',
        '/'
      );
    } else {
      alert('Failed to update website status.');
    }
  } catch (err) {
    alert('Error updating website status: ' + err.message);
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

function updateTickerStatusUI(isEnabled) {
  const statEl = document.getElementById('statBreakingStatus');
  const labelEl = document.getElementById('tickerStatusLabel');
  if (statEl) {
    statEl.textContent = isEnabled ? 'ACTIVE' : 'OFF';
    statEl.style.color = isEnabled ? '#dc2626' : '#6b7280';
  }
  if (labelEl) {
    labelEl.textContent = isEnabled ? 'LIVE' : 'OFF';
    labelEl.style.color = isEnabled ? '#dc2626' : '#6b7280';
  }
}

function renderBreakingItemsList() {
  const container = document.getElementById('breakingItemsContainer');
  if (!container) return;

  if (currentBreakingItems.length === 0) {
    container.innerHTML = `
      <div style="background:#f9fafb; border:1px dashed #d1d5db; border-radius:6px; padding:1rem; text-align:center; color:#6b7280; font-size:0.88rem;">
        No breaking box stories added yet. Pick a story or type a headline below to add to your 3-second Breaking Box.
      </div>
    `;
    return;
  }

  container.innerHTML = currentBreakingItems.map((item, idx) => `
    <div style="display:flex; justify-content:space-between; align-items:center; background:#ffffff; border:1.5px solid #e5e7eb; border-radius:8px; padding:0.65rem 0.9rem; gap:12px; box-shadow:0 1px 3px rgba(0,0,0,0.03); flex-wrap:wrap;">
      <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:220px;">
        <span style="background:#dc2626; color:#fff; font-weight:800; font-size:0.72rem; padding:0.18rem 0.5rem; border-radius:4px;">#${idx + 1}</span>
        ${item.imageUrl ? `<img src="${escapeHtml(item.imageUrl)}" alt="" style="width:38px; height:38px; object-fit:cover; border-radius:5px; border:1px solid #e5e7eb; flex-shrink:0;">` : ''}
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; color:#0f172a; font-size:0.94rem;">${escapeHtml(item.text)}</div>
          ${item.link ? `
            <a href="${escapeHtml(item.link)}" target="_blank" style="font-size:0.75rem; color:#2563eb; display:inline-flex; align-items:center; gap:4px; margin-top:2px; text-decoration:none;">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> Linked story
            </a>
          ` : '<span style="font-size:0.75rem; color:#9ca3af;">(Custom breaking text - no link)</span>'}
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <button type="button" onclick="moveBreakingItem(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up" style="background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; border-radius:6px; padding:0.35rem 0.55rem; font-size:0.78rem; cursor:pointer; opacity:${idx === 0 ? '0.4' : '1'};">
          <i class="fa-solid fa-arrow-up"></i>
        </button>
        <button type="button" onclick="moveBreakingItem(${idx}, 1)" ${idx === currentBreakingItems.length - 1 ? 'disabled' : ''} title="Move Down" style="background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; border-radius:6px; padding:0.35rem 0.55rem; font-size:0.78rem; cursor:pointer; opacity:${idx === currentBreakingItems.length - 1 ? '0.4' : '1'};">
          <i class="fa-solid fa-arrow-down"></i>
        </button>
        <button type="button" onclick="removeBreakingItem('${escapeHtml(item.id)}')" style="background:#fee2e2; color:#dc2626; border:none; border-radius:6px; padding:0.4rem 0.75rem; font-size:0.8rem; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:5px;">
          <i class="fa-solid fa-trash"></i> Remove
        </button>
      </div>
    </div>
  `).join('');
}

async function moveBreakingItem(idx, dir) {
  const newIdx = idx + dir;
  if (newIdx < 0 || newIdx >= currentBreakingItems.length) return;
  const temp = currentBreakingItems[idx];
  currentBreakingItems[idx] = currentBreakingItems[newIdx];
  currentBreakingItems[newIdx] = temp;
  await saveBreakingAlert();
}

// Add New Item to Breaking List
async function addBreakingItem() {
  const textInput = document.getElementById('newBreakingTextInput');
  const storySelect = document.getElementById('newBreakingStorySelect');
  const imageInput = document.getElementById('newBreakingImageInput');

  const text = textInput.value.trim();
  const link = storySelect.value;
  const imageUrl = imageInput ? imageInput.value.trim() : '';

  if (!text) {
    alert('Please enter a headline text for the breaking news item.');
    textInput.focus();
    return;
  }

  const newItem = {
    id: `brk-${Date.now()}`,
    text,
    link,
    ...(imageUrl ? { imageUrl } : {})
  };

  currentBreakingItems.push(newItem);
  textInput.value = '';
  storySelect.value = '';
  if (imageInput) imageInput.value = '';

  await saveBreakingAlert();
}

// Remove Item from Breaking List
async function removeBreakingItem(id) {
  currentBreakingItems = currentBreakingItems.filter(item => item.id !== id);
  await saveBreakingAlert();
}

// Save Breaking Alert (Master Save)
async function saveBreakingAlert() {
  const enabled = document.getElementById('alertEnabledCheckbox').checked;

  try {
    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        breakingNews: {
          enabled,
          items: currentBreakingItems
        }
      })
    });
    const result = await res.json();
    if (result.success) {
      updateTickerStatusUI(enabled);
      renderBreakingItemsList();
      showNotice(enabled ? `🚨 Live Breaking Ticker updated (${currentBreakingItems.length} active stories)!` : 'Breaking news banner turned OFF.');
    }
  } catch (err) {
    alert('Failed to update breaking ticker: ' + err.message);
  }
}

// 3. Image Handling
function setPresetPhoto(url) {
  document.getElementById('storyImageUrl').value = url;
  updateImagePreview();
}

function updateImagePreview() {
  const url = document.getElementById('storyImageUrl').value.trim();
  const box = document.getElementById('imagePreviewBox');
  const img = document.getElementById('previewImg');

  if (url) {
    img.src = url;
    box.style.display = 'inline-block';
  } else {
    box.style.display = 'none';
  }
}

async function handleFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('image', file);

  try {
    const res = await cmsFetch('/api/upload', {
      method: 'POST',
      body: formData
    });
    const data = await res.json();
    if (data.success && data.url) {
      document.getElementById('storyImageUrl').value = data.url;
      updateImagePreview();
    } else {
      alert('Upload failed: ' + (data.error || 'Unknown error'));
    }
  } catch (err) {
    alert('Error uploading image: ' + err.message);
  }
}

// 3b. Extract News From External URL & Auto-Find 5 Suggested Photos
let cmsSuggestedPhotos = [];

async function handleExtractNewsUrl() {
  const urlInput = document.getElementById('extractUrlInput');
  const btn = document.getElementById('extractUrlBtn');
  const statusEl = document.getElementById('extractUrlStatus');
  const rawUrl = urlInput ? urlInput.value.trim() : '';

  if (!rawUrl) {
    alert('ദയവായി ഒരു ന്യൂസ് പോർട്ടൽ ലിങ്ക് നൽകുക (ഉദാ: https://...)');
    if (urlInput) urlInput.focus();
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Extracting...';
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.style.color = '#1e40af';
    statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> വാർത്ത എക്സ്ട്രാക്ട് ചെയ്ത് ഇൻപുട്ട് ബോക്സുകളിലേക്ക് നിറയ്ക്കുന്നു...';
  }

  try {
    const res = await cmsFetch('/api/cms/extract-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rawUrl })
    });
    const data = await res.json();

    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'വാർത്ത എക്സ്ട്രാക്ട് ചെയ്യാൻ സാധിച്ചില്ല.');
    }

    document.getElementById('storyTitle').value = data.title || '';
    if (document.getElementById('storyExcerpt')) {
      document.getElementById('storyExcerpt').value = data.excerpt || '';
    }
    document.getElementById('storyContent').value = data.content || '';
    if (data.suggestedCategory && document.getElementById('storyCategory')) {
      document.getElementById('storyCategory').value = data.suggestedCategory;
    }

    const queryInput = document.getElementById('cmsPhotoQuery');
    if (queryInput) {
      queryInput.value = data.imageQuery || data.title || '';
    }

    if (statusEl) {
      statusEl.style.color = '#15803d';
      statusEl.innerHTML = `<i class="fa-solid fa-circle-check"></i> <strong>${escapeHtml(data.sourceDomain || 'News Portal')}</strong>-ൽ നിന്ന് വാർത്ത എക്സ്ട്രാക്ട് ചെയ്തു${data.translatedToMalayalam ? ' (മലയാളത്തിലേക്ക് വിവർത്തനം ചെയ്തു)' : ''}. അനുയോജ്യമായ 5 ചിത്രങ്ങൾ കണ്ടെത്തുന്നു...`;
    }

    await searchAdminPhotos(data.imageQuery || data.title, data.title);
  } catch (err) {
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.style.color = '#dc2626';
      statusEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(err.message || 'Extraction failed')}`;
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Extract & Fill';
  }
}

async function searchAdminPhotos(overrideQuery, contextText) {
  const queryEl = document.getElementById('cmsPhotoQuery');
  const btn = document.getElementById('cmsFindPhotosBtn');
  const statusEl = document.getElementById('cmsPhotoStatus');
  const gridEl = document.getElementById('cmsPhotoGrid');

  const query = typeof overrideQuery === 'string' && overrideQuery.trim()
    ? overrideQuery.trim()
    : (queryEl?.value.trim() || document.getElementById('storyTitle')?.value.trim() || '');

  if (!query) {
    alert('ചിത്രങ്ങൾ തിരയാൻ ഒരു കീവേഡോ തലക്കെട്ടോ നൽകുക.');
    if (queryEl) queryEl.focus();
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Searching...';
  }
  if (statusEl) {
    statusEl.style.color = '#1e40af';
    statusEl.textContent = '5 ചിത്രങ്ങൾ കണ്ടെത്തുന്നു...';
  }
  if (gridEl) {
    gridEl.innerHTML = '<div style="grid-column:1/-1; font-size:0.82rem; color:#64748b; padding:0.5rem 0;">Loading 5 photo options...</div>';
  }

  try {
    const res = await cmsFetch('/api/cms/search-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, contextText: contextText || '', limit: 5 })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'ചിത്രങ്ങൾ കണ്ടെത്താൻ സാധിച്ചില്ല.');
    }

    cmsSuggestedPhotos = Array.isArray(data.images) ? data.images.slice(0, 5) : [];
    if (queryEl && !queryEl.value.trim() && data.queryUsed) {
      queryEl.value = data.queryUsed;
    }

    if (cmsSuggestedPhotos.length === 0) {
      if (statusEl) {
        statusEl.style.color = '#b45309';
        statusEl.textContent = 'ചിത്രങ്ങൾ ലഭിച്ചില്ല. മറ്റൊരു ഇംഗ്ലീഷ് കീവേഡ് നൽകി ശ്രമിക്കുക.';
      }
      if (gridEl) gridEl.innerHTML = '';
      return;
    }

    if (statusEl) {
      statusEl.style.color = '#15803d';
      statusEl.textContent = `${cmsSuggestedPhotos.length} ചിത്രങ്ങൾ തയ്യാർ — ക്ലിക്ക് ചെയ്ത് തിരഞ്ഞെടുക്കുക`;
    }
    renderCmsPhotoGrid(-1);
  } catch (err) {
    if (statusEl) {
      statusEl.style.color = '#dc2626';
      statusEl.textContent = err.message || 'Search failed';
    }
    if (gridEl) gridEl.innerHTML = '';
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Find 5 Photos';
    }
  }
}

function renderCmsPhotoGrid(selectedIndex, loadingIndex = -1) {
  const gridEl = document.getElementById('cmsPhotoGrid');
  if (!gridEl) return;

  gridEl.innerHTML = cmsSuggestedPhotos.map((img, idx) => {
    const isSelected = idx === selectedIndex;
    const isLoading = idx === loadingIndex;
    return `
      <button type="button" onclick="selectCmsSuggestedPhoto(${idx})" style="position:relative; padding:0; border:2px solid ${isSelected ? '#dc2626' : '#cbd5e1'}; border-radius:8px; overflow:hidden; background:#0f172a; cursor:pointer; text-align:left; transition:transform 0.15s;">
        <img src="${escapeHtml(img.thumbUrl || img.fullUrl)}" alt="${escapeHtml(img.title || '')}" referrerpolicy="no-referrer" style="width:100%; height:90px; object-fit:cover; display:block; opacity:${isLoading ? '0.45' : '1'};">
        <div style="padding:4px 6px; font-size:0.7rem; color:#f8fafc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; background:#0f172a;">
          ${isLoading ? 'Uploading...' : escapeHtml(img.title || `Photo ${idx + 1}`)}
        </div>
        ${isSelected ? '<span style="position:absolute; top:5px; right:5px; background:#dc2626; color:#fff; font-size:0.65rem; font-weight:800; padding:2px 6px; border-radius:999px;">Selected</span>' : ''}
      </button>
    `;
  }).join('');
}

async function selectCmsSuggestedPhoto(idx) {
  const img = cmsSuggestedPhotos[idx];
  if (!img) return;
  const statusEl = document.getElementById('cmsPhotoStatus');
  renderCmsPhotoGrid(-1, idx);
  if (statusEl) {
    statusEl.style.color = '#1e40af';
    statusEl.textContent = 'തിരഞ്ഞെടുത്ത ചിത്രം പോർട്ടലിലേക്ക് സേവ് ചെയ്യുന്നു...';
  }

  try {
    let res = await cmsFetch('/api/cms/import-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: img.fullUrl || img.thumbUrl })
    });
    let data = await res.json();

    if ((!res.ok || !data.url) && img.thumbUrl && img.thumbUrl !== img.fullUrl) {
      res = await cmsFetch('/api/cms/import-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: img.thumbUrl })
      });
      data = await res.json();
    }

    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Image import failed');
    }

    document.getElementById('storyImageUrl').value = data.url;
    updateImagePreview();
    renderCmsPhotoGrid(idx, -1);
    if (statusEl) {
      statusEl.style.color = '#15803d';
      statusEl.textContent = 'ചിത്രം തിരഞ്ഞെടുത്ത് സേവ് ചെയ്തു!';
    }
  } catch (err) {
    renderCmsPhotoGrid(-1, -1);
    if (statusEl) {
      statusEl.style.color = '#dc2626';
      statusEl.textContent = err.message || 'Image import failed';
    }
  }
}

// 9. Top Banner Newsroom Animation Studio Controller
function getBannerAnimFormValues() {
  return {
    style: document.getElementById('bannerAnimStyle')?.value || 'world-map',
    speed: parseFloat(document.getElementById('bannerAnimSpeed')?.value || '1.0'),
    intensity: parseFloat(document.getElementById('bannerAnimIntensity')?.value || '1.0'),
    direction: document.getElementById('bannerAnimDirection')?.value || 'normal'
  };
}

function initBannerAnimControls(saved) {
  const cfg = saved || { style: 'world-map', speed: 1.0, intensity: 1.0, direction: 'normal' };
  const styleEl = document.getElementById('bannerAnimStyle');
  const speedEl = document.getElementById('bannerAnimSpeed');
  const intensityEl = document.getElementById('bannerAnimIntensity');
  const dirEl = document.getElementById('bannerAnimDirection');

  if (styleEl && cfg.style) styleEl.value = cfg.style;
  if (speedEl && cfg.speed !== undefined) speedEl.value = String(cfg.speed);
  if (intensityEl && cfg.intensity !== undefined) intensityEl.value = String(cfg.intensity);
  if (dirEl && cfg.direction) dirEl.value = cfg.direction;

  updateBannerAnimPreview();
}

function updateBannerAnimPreview() {
  const vals = getBannerAnimFormValues();
  const speedLabel = document.getElementById('bannerAnimSpeedVal');
  const intensityLabel = document.getElementById('bannerAnimIntensityVal');
  if (speedLabel) speedLabel.textContent = `${vals.speed.toFixed(1)}x`;
  if (intensityLabel) intensityLabel.textContent = `${Math.round(vals.intensity * 100)}%`;

  const previewEl = document.getElementById('bannerAnimPreview');
  if (previewEl && typeof window.applyBannerAnimation === 'function') {
    window.applyBannerAnimation(previewEl, vals);
  }
}

async function saveBannerAnimation() {
  const bannerAnimation = getBannerAnimFormValues();
  const statusEl = document.getElementById('bannerAnimSaveStatus');

  if (statusEl) {
    statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving animation...';
  }

  try {
    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bannerAnimation })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      savedAdminSettings = data.settings;
      if (statusEl) {
        statusEl.innerHTML = '<span style="color:#16a34a; font-weight:700;"><i class="fa-solid fa-circle-check"></i> Top banner animation saved & live!</span>';
      }
      showNotice('Banner animation updated successfully!', '/');
    } else if (statusEl) {
      statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;">Failed to save banner animation.</span>';
    }
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;">Error saving: ' + err.message + '</span>';
    }
  }
}

// 4. Content Formatting Toolbar
function insertFormat(prefix, suffix) {
  const textarea = document.getElementById('storyContent');
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const selected = textarea.value.substring(start, end) || 'text';
  const replacement = prefix + selected + suffix;

  textarea.value = textarea.value.substring(0, start) + replacement + textarea.value.substring(end);
  textarea.focus();
  textarea.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
}

// 5. Post & Publish Story (or Update if Editing)
async function handlePublishStory(e) {
  e.preventDefault();

  const editId = document.getElementById('editingArticleId').value;
  const isEditing = Boolean(editId);

  const title = document.getElementById('storyTitle').value.trim();
  const excerpt = document.getElementById('storyExcerpt')?.value.trim() || '';
  const category = document.getElementById('storyCategory').value;
  const author = '';
  const imageUrl = document.getElementById('storyImageUrl').value.trim();
  const imageCaption = document.getElementById('storyImageCaption').value.trim();
  const isBreaking = document.getElementById('storyIsBreaking').checked;
  const isLead = document.getElementById('storyIsLead').checked;
  const content = document.getElementById('storyContent').value.trim();

  if (!title || !content) {
    alert('Please enter both a Headline and Story Content.');
    return;
  }

  const btn = document.getElementById('publishBtn');
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${isEditing ? 'Saving Changes...' : 'Publishing...'}`;

  try {
    const url = isEditing ? `/api/articles/${editId}` : '/api/articles';
    const method = isEditing ? 'PUT' : 'POST';

    const res = await cmsFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        excerpt,
        category,
        author,
        imageUrl,
        imageCaption,
        isBreaking,
        isLead,
        content
      })
    });

    const data = await res.json();
    if (res.ok && data.success) {
      showNotice(
        isEditing ? 'Story updated successfully!' : 'Story published successfully!',
        `/article.html?id=${data.article.id}`
      );

      // Reset editing state and form
      cancelEditStory();

      // Reload list and stats
      loadAdminArticles();
      loadAdminSettings();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      alert('Error: ' + (data.error || 'Server error'));
    }
  } catch (err) {
    alert('Failed to connect to newsroom server: ' + err.message);
  } finally {
    btn.disabled = false;
    if (document.getElementById('editingArticleId').value) {
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> SAVE & UPDATE STORY';
    } else {
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> POST & PUBLISH NOW';
    }
  }
}

// Start Editing an existing article
function startEditStory(id) {
  const art = allAdminArticles.find(a => a.id === id);
  if (!art) {
    alert('Article not found.');
    return;
  }

  document.getElementById('editingArticleId').value = art.id;
  document.getElementById('storyTitle').value = art.title || '';
  if (document.getElementById('storyExcerpt')) {
    document.getElementById('storyExcerpt').value = art.excerpt || '';
  }
  
  if (art.category) {
    const catSelect = document.getElementById('storyCategory');
    const mlToOpt = {
      'കേരളം': 'KERALA',
      'ക്രൈം': 'CRIME',
      'പ്രാദേശികം': 'LOCAL',
      'ദേശീയം': 'NATIONAL',
      'ഇന്റർനാഷണൽ': 'INTERNATIONAL',
      'കായികം': 'SPORTS',
      'ബിസിനസ്': 'BUSINESS',
      'വിനോദം': 'ENTERTAINMENT',
      'പ്രവാസം': 'GULF'
    };
    const mapped = mlToOpt[art.category] || art.category.toUpperCase();
    const options = Array.from(catSelect.options).map(o => o.value);
    catSelect.value = options.includes(mapped) ? mapped : 'KERALA';
  }

  document.getElementById('storyImageUrl').value = art.imageUrl || '';
  document.getElementById('storyImageCaption').value = art.imageCaption || '';
  document.getElementById('storyIsBreaking').checked = Boolean(art.isBreaking);
  document.getElementById('storyIsLead').checked = Boolean(art.isLead);
  document.getElementById('storyContent').value = art.content || '';

  updateImagePreview();

  // Show editing banner & change button
  const banner = document.getElementById('editingModeBanner');
  if (banner) {
    banner.style.display = 'flex';
    document.getElementById('editingArticleTitleText').textContent = art.title;
  }
  const cancelBtn = document.getElementById('cancelEditBtn');
  if (cancelBtn) cancelBtn.style.display = 'inline-block';

  const publishBtn = document.getElementById('publishBtn');
  if (publishBtn) {
    publishBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> SAVE & UPDATE STORY';
    publishBtn.style.background = '#0284c7';
    publishBtn.style.borderColor = '#0284c7';
  }

  const hint = document.getElementById('formStatusHint');
  if (hint) {
    hint.textContent = 'Editing article. Make your changes and click Save & Update.';
    hint.style.color = '#0284c7';
  }

  // Smooth scroll to form
  const formCard = document.getElementById('publishForm');
  if (formCard) formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Cancel Editing and reset form
function cancelEditStory() {
  document.getElementById('editingArticleId').value = '';
  document.getElementById('storyTitle').value = '';
  if (document.getElementById('storyExcerpt')) {
    document.getElementById('storyExcerpt').value = '';
  }
  document.getElementById('storyContent').value = '';
  document.getElementById('storyImageUrl').value = '';
  document.getElementById('storyImageCaption').value = '';
  document.getElementById('imagePreviewBox').style.display = 'none';
  document.getElementById('storyIsBreaking').checked = false;
  document.getElementById('storyIsLead').checked = false;

  const urlIn = document.getElementById('extractUrlInput');
  if (urlIn) urlIn.value = '';
  const urlSt = document.getElementById('extractUrlStatus');
  if (urlSt) { urlSt.style.display = 'none'; urlSt.innerHTML = ''; }
  const phQ = document.getElementById('cmsPhotoQuery');
  if (phQ) phQ.value = '';
  const phSt = document.getElementById('cmsPhotoStatus');
  if (phSt) phSt.textContent = '';
  const phGrid = document.getElementById('cmsPhotoGrid');
  if (phGrid) phGrid.innerHTML = '';
  cmsSuggestedPhotos = [];

  const banner = document.getElementById('editingModeBanner');
  if (banner) banner.style.display = 'none';

  const cancelBtn = document.getElementById('cancelEditBtn');
  if (cancelBtn) cancelBtn.style.display = 'none';

  const publishBtn = document.getElementById('publishBtn');
  if (publishBtn) {
    publishBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> POST & PUBLISH NOW';
    publishBtn.style.background = '';
    publishBtn.style.borderColor = '';
  }

  const hint = document.getElementById('formStatusHint');
  if (hint) {
    hint.textContent = 'Ready to go live? No extra steps required.';
    hint.style.color = '#6b7280';
  }
}

// 6. Manage Articles
async function loadAdminArticles() {
  try {
    const res = await cmsFetch('/api/articles');
    const articles = await res.json();
    allAdminArticles = articles;

    document.getElementById('statTotalStories').textContent = articles.length;
    const totalViews = articles.reduce((sum, a) => sum + (a.views || 0), 0);
    document.getElementById('statTotalViews').textContent = totalViews.toLocaleString();

    // Populate Top 3 Stories Selector Dropdowns
    populateFeaturedStoriesDropdowns(articles, savedAdminSettings?.featuredStories);

    // Populate breaking news story link dropdown
    const storySelect = document.getElementById('newBreakingStorySelect');
    if (storySelect) {
      storySelect.innerHTML = '<option value="">-- Choose Story To Link (Optional) --</option>' +
        articles.map(a => `<option value="/article.html?id=${a.id}">${escapeHtml(a.title)}</option>`).join('');

      storySelect.onchange = () => {
        const textInput = document.getElementById('newBreakingTextInput');
        const imgInput = document.getElementById('newBreakingImageInput');
        if (storySelect.value) {
          const selected = articles.find(a => `/article.html?id=${a.id}` === storySelect.value);
          if (selected) {
            if (textInput) textInput.value = selected.title;
            if (imgInput && selected.imageUrl) imgInput.value = selected.imageUrl;
          }
        }
      };
    }

    const tbody = document.getElementById('articlesTableBody');
    if (articles.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:1.5rem; color:#6b7280;">No stories published yet.</td></tr>';
      return;
    }

    tbody.innerHTML = articles.map(a => `
      <tr style="border-bottom:1px solid #f3f4f6;">
        <td style="padding:0.75rem 0.5rem; font-weight:700;">
          <a href="/article.html?id=${a.id}" target="_blank" style="color:#111827;">${escapeHtml(a.title)}</a>
          ${a.isBreaking ? '<span style="font-size:0.65rem; background:#fee2e2; color:#dc2626; padding:0.15rem 0.4rem; border-radius:3px; margin-left:6px; font-weight:800;">BREAKING</span>' : ''}
          ${a.isLead ? '<span style="font-size:0.65rem; background:#fef3c7; color:#b45309; padding:0.15rem 0.4rem; border-radius:3px; margin-left:4px; font-weight:800;">LEAD</span>' : ''}
        </td>
        <td style="padding:0.75rem 0.5rem; color:#4b5563; font-weight:600;">${escapeHtml(formatSegmentName(a.category))}</td>
        <td style="padding:0.75rem 0.5rem; color:#6b7280; font-size:0.8rem;">${formatDateShort(a.publishedAt)}</td>
        <td style="padding:0.75rem 0.5rem; white-space:nowrap;">
          <span style="background:#f1f5f9; padding:0.25rem 0.6rem; border-radius:12px; font-weight:700; font-size:0.8rem; color:#0f172a; display:inline-flex; align-items:center; gap:5px; border:1px solid #e2e8f0;">
            <i class="fa-regular fa-eye" style="color:#0284c7;"></i> ${(a.views || 0).toLocaleString()}
          </span>
        </td>
        <td style="padding:0.75rem 0.5rem; text-align:right; white-space:nowrap;">
          <button onclick="startEditStory('${a.id}')" style="padding:0.3rem 0.65rem; background:#eff6ff; color:#2563eb; border:1px solid #bfdbfe; border-radius:4px; font-weight:700; font-size:0.8rem; margin-right:6px; cursor:pointer;" title="Edit this story">
            <i class="fa-solid fa-pen-to-square"></i> Edit
          </button>
          <a href="/article.html?id=${a.id}" target="_blank" style="padding:0.3rem 0.6rem; background:#f3f4f6; border-radius:4px; font-weight:600; font-size:0.8rem; margin-right:6px; border:1px solid #e5e7eb; color:#374151;" title="View public story">
            <i class="fa-solid fa-eye"></i> View
          </a>
          <button onclick="deleteStory('${a.id}')" style="padding:0.3rem 0.6rem; background:#fee2e2; color:#dc2626; border:1px solid #fecaca; border-radius:4px; font-weight:600; font-size:0.8rem; cursor:pointer;" title="Delete this story">
            <i class="fa-solid fa-trash"></i> Delete
          </button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Failed to load articles list:', err);
  }
}

async function deleteStory(id) {
  if (!confirm('Are you sure you want to delete this story? This cannot be undone.')) {
    return;
  }

  try {
    const res = await cmsFetch(`/api/articles/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showNotice('Story deleted successfully.');
      loadAdminArticles();
    } else {
      alert('Failed to delete story.');
    }
  } catch (err) {
    alert('Error: ' + err.message);
  }
}

// Reset all article view counters to 0
async function confirmResetAllViews() {
  if (!confirm('Are you sure you want to reset ALL article view counters to 0? This will give you a fresh, accurate start for counting real live visitors.')) {
    return;
  }

  try {
    const res = await cmsFetch('/api/admin/reset-views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showNotice('All article view counters have been reset to 0!');
      loadAdminArticles();
    } else {
      alert('Failed to reset views: ' + (data.error || 'Unknown error'));
    }
  } catch (err) {
    alert('Failed to connect to newsroom server: ' + err.message);
  }
}

// Helpers
function showNotice(msg, link = null) {
  const banner = document.getElementById('noticeBanner');
  document.getElementById('noticeText').textContent = msg;
  const linkEl = document.getElementById('noticeLink');

  if (link) {
    linkEl.href = link;
    linkEl.style.display = 'inline';
  } else {
    linkEl.style.display = 'none';
  }

  banner.style.display = 'flex';
  setTimeout(() => {
    banner.style.display = 'none';
  }, 7000);
}

function formatDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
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

function toggleQrCode() {
  const box = document.getElementById('qrModalBox');
  if (!box) return;
  box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

// 7. Front Page Bottom Boxes (4 Bottom Stories) Controller
function populateFeaturedStoriesDropdowns(articles, featuredStories) {
  const selectB1 = document.getElementById('selectFeaturedBottom1');
  const selectB2 = document.getElementById('selectFeaturedBottom2');
  const selectB3 = document.getElementById('selectFeaturedBottom3');
  const selectB4 = document.getElementById('selectFeaturedBottom4');

  if (!selectB1 || !selectB2 || !selectB3 || !selectB4) return;

  const buildOptions = (placeholder) => {
    return `<option value="">${placeholder}</option>` +
      articles.map(a => `<option value="${a.id}">[${escapeHtml(formatSegmentName(a.category))}] ${escapeHtml(a.title)}</option>`).join('');
  };

  selectB1.innerHTML = buildOptions('-- Choose Bottom Box 1 --');
  selectB2.innerHTML = buildOptions('-- Choose Bottom Box 2 --');
  selectB3.innerHTML = buildOptions('-- Choose Bottom Box 3 --');
  selectB4.innerHTML = buildOptions('-- Choose Bottom Box 4 --');

  const feat = featuredStories || {};
  const used = [];
  const pickNext = (savedVal, el) => {
    if (savedVal && articles.some(a => a.id === savedVal)) {
      el.value = savedVal;
      used.push(savedVal);
    } else {
      const next = articles.find(a => !used.includes(a.id));
      if (next) {
        el.value = next.id;
        used.push(next.id);
      }
    }
  };

  pickNext(feat.bottom1Id || feat.bottomLeftId, selectB1);
  pickNext(feat.bottom2Id || feat.bottomRightId, selectB2);
  pickNext(feat.bottom3Id, selectB3);
  pickNext(feat.bottom4Id, selectB4);

  updateFeaturedPreview();
}

function updateFeaturedPreview() {
  const b1Id = document.getElementById('selectFeaturedBottom1')?.value;
  const b2Id = document.getElementById('selectFeaturedBottom2')?.value;
  const b3Id = document.getElementById('selectFeaturedBottom3')?.value;
  const b4Id = document.getElementById('selectFeaturedBottom4')?.value;

  const setBox = (elId, storyId, label) => {
    const el = document.getElementById(elId);
    if (!el) return;
    const story = allAdminArticles.find(a => a.id === storyId);
    el.innerHTML = story
      ? `<span style="color:#B30000; font-size:0.72rem; text-transform:uppercase; font-weight:800;">${label}:</span><br><strong>${escapeHtml(story.title)}</strong>`
      : `<span style="color:#9ca3af;">${label}: None selected</span>`;
  };

  setBox('previewBottom1Box', b1Id, 'Box 1');
  setBox('previewBottom2Box', b2Id, 'Box 2');
  setBox('previewBottom3Box', b3Id, 'Box 3');
  setBox('previewBottom4Box', b4Id, 'Box 4 (Desktop)');
}

async function saveFeaturedTopStories() {
  const bottom1Id = document.getElementById('selectFeaturedBottom1')?.value || '';
  const bottom2Id = document.getElementById('selectFeaturedBottom2')?.value || '';
  const bottom3Id = document.getElementById('selectFeaturedBottom3')?.value || '';
  const bottom4Id = document.getElementById('selectFeaturedBottom4')?.value || '';
  const statusEl = document.getElementById('featuredSaveStatus');

  if (statusEl) {
    statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving changes...';
  }

  try {
    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        featuredStories: {
          bottom1Id,
          bottom2Id,
          bottom3Id,
          bottom4Id,
          bottomLeftId: bottom1Id,
          bottomRightId: bottom2Id
        }
      })
    });

    const data = await res.json();
    if (res.ok && data.success) {
      savedAdminSettings = data.settings;
      if (statusEl) {
        statusEl.innerHTML = '<span style="color:#16a34a; font-weight:700;"><i class="fa-solid fa-circle-check"></i> Front page layout saved and live!</span>';
      }
      showNotice('Front page layout updated successfully!', '/');
    } else {
      if (statusEl) {
        statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;"><i class="fa-solid fa-triangle-exclamation"></i> Error saving stories.</span>';
      }
    }
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;">Connection failed: ' + err.message + '</span>';
    }
  }
}

// 8. CMS Authentication & Session Management
async function handleLogout() {
  if (!confirm('Are you sure you want to sign out from the CMS?')) return;
  try {
    await cmsFetch('/api/auth/logout', { method: 'POST' });
  } catch (err) {}
  localStorage.removeItem('cms_token');
  window.location.replace('/login.html');
}

function openPasswordModal() {
  const modal = document.getElementById('passwordModal');
  const notice = document.getElementById('modalNotice');
  if (notice) notice.style.display = 'none';
  const cInput = document.getElementById('modalCurrentPassword');
  const nInput = document.getElementById('modalNewPassword');
  if (cInput) cInput.value = '';
  if (nInput) nInput.value = '';
  if (modal) modal.style.display = 'flex';
}

function closePasswordModal() {
  const modal = document.getElementById('passwordModal');
  if (modal) modal.style.display = 'none';
}

async function handleChangePassword(e) {
  e.preventDefault();
  const currentPassword = document.getElementById('modalCurrentPassword').value.trim();
  const newPassword = document.getElementById('modalNewPassword').value.trim();
  const btn = document.getElementById('modalSaveBtn');
  const notice = document.getElementById('modalNotice');

  if (!currentPassword || !newPassword) return;

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

  try {
    const res = await cmsFetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      notice.style.display = 'block';
      notice.style.background = '#dcfce7';
      notice.style.color = '#15803d';
      notice.style.border = '1px solid #86efac';
      notice.textContent = 'Password updated successfully!';
      setTimeout(() => {
        closePasswordModal();
        showNotice('CMS Password updated successfully!');
      }, 1200);
    } else {
      notice.style.display = 'block';
      notice.style.background = '#fee2e2';
      notice.style.color = '#b91c1c';
      notice.style.border = '1px solid #fca5a5';
      notice.textContent = data.error || 'Failed to update password.';
    }
  } catch (err) {
    notice.style.display = 'block';
    notice.style.background = '#fee2e2';
    notice.style.color = '#b91c1c';
    notice.style.border = '1px solid #fca5a5';
    notice.textContent = 'Error: ' + err.message;
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-check"></i> Update Password';
  }
}

async function handleSaveContactSettings(e) {
  e.preventDefault();
  const statusEl = document.getElementById('contactSettingsSaveStatus');
  const location = document.getElementById('settingLocation').value.trim();
  const contactEmail = document.getElementById('settingContactEmail').value.trim();
  const contactPhone = document.getElementById('settingContactPhone').value.trim();
  const description = document.getElementById('settingDescription').value.trim();

  try {
    statusEl.textContent = 'Saving...';
    statusEl.style.color = '#2563eb';

    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location,
        contactEmail,
        contactPhone,
        description
      })
    });

    if (res.ok) {
      statusEl.textContent = '✓ Contact details saved successfully!';
      statusEl.style.color = '#16a34a';
      setTimeout(() => { statusEl.textContent = ''; }, 3500);
    } else {
      statusEl.textContent = 'Failed to save settings.';
      statusEl.style.color = '#dc2626';
    }
  } catch (err) {
    statusEl.textContent = 'Error saving settings.';
    statusEl.style.color = '#dc2626';
  }
}




// Upload image from PC for Breaking News Box
async function handleBreakingFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const formData = new FormData();
  formData.append('image', file);
  try {
    const res = await cmsFetch('/api/upload', { method: 'POST', body: formData });
    const data = await res.json();
    const uploadedUrl = data.url || data.imageUrl;
    if (res.ok && uploadedUrl) {
      document.getElementById('newBreakingImageInput').value = uploadedUrl;
      showNotice('Breaking news image uploaded!');
    } else {
      alert('Upload failed: ' + (data.error || 'Unknown error'));
    }
  } catch (err) {
    alert('Error uploading image: ' + err.message);
  }
}

// 9. Top Banner Newsroom Animation Studio Controller
function getBannerAnimFormValues() {
  return {
    style: document.getElementById('bannerAnimStyle')?.value || 'world-map',
    speed: parseFloat(document.getElementById('bannerAnimSpeed')?.value || '1.0'),
    intensity: parseFloat(document.getElementById('bannerAnimIntensity')?.value || '1.0'),
    direction: document.getElementById('bannerAnimDirection')?.value || 'normal'
  };
}

function initBannerAnimControls(saved) {
  const cfg = saved || { style: 'world-map', speed: 1.0, intensity: 1.0, direction: 'normal' };
  const styleEl = document.getElementById('bannerAnimStyle');
  const speedEl = document.getElementById('bannerAnimSpeed');
  const intensityEl = document.getElementById('bannerAnimIntensity');
  const dirEl = document.getElementById('bannerAnimDirection');

  if (styleEl && cfg.style) styleEl.value = cfg.style;
  if (speedEl && cfg.speed !== undefined) speedEl.value = String(cfg.speed);
  if (intensityEl && cfg.intensity !== undefined) intensityEl.value = String(cfg.intensity);
  if (dirEl && cfg.direction) dirEl.value = cfg.direction;

  updateBannerAnimPreview();
}

function updateBannerAnimPreview() {
  const vals = getBannerAnimFormValues();
  const speedLabel = document.getElementById('bannerAnimSpeedVal');
  const intensityLabel = document.getElementById('bannerAnimIntensityVal');
  if (speedLabel) speedLabel.textContent = `${vals.speed.toFixed(1)}x`;
  if (intensityLabel) intensityLabel.textContent = `${Math.round(vals.intensity * 100)}%`;

  const previewEl = document.getElementById('bannerAnimPreview');
  if (previewEl && typeof window.applyBannerAnimation === 'function') {
    window.applyBannerAnimation(previewEl, vals);
  }
}

async function saveBannerAnimation() {
  const bannerAnimation = getBannerAnimFormValues();
  const statusEl = document.getElementById('bannerAnimSaveStatus');

  if (statusEl) {
    statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving animation...';
  }

  try {
    const res = await cmsFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bannerAnimation })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      savedAdminSettings = data.settings;
      if (statusEl) {
        statusEl.innerHTML = '<span style="color:#16a34a; font-weight:700;"><i class="fa-solid fa-circle-check"></i> Top banner animation saved & live!</span>';
      }
      showNotice('Banner animation updated successfully!', '/');
    } else if (statusEl) {
      statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;">Failed to save banner animation.</span>';
    }
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = '<span style="color:#dc2626; font-weight:700;">Error saving: ' + err.message + '</span>';
    }
  }
}

