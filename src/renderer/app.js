// ─── App State ────────────────────────────────────────────────────────────────
const State = {
  repoPath: null,
  repoName: null,
  currentBranch: null,
  branches: [],
  allBranches: [],
  status: null,
  log: [],
  filteredLog: [],
  remotes: [],
  selectedFile: null,
  selectedFileStaged: false,
  selectedCommit: null,
  activeTab: 'changes',
  gitUser: { name: 'Git User', email: '' },
  toastTimer: null,
  settings: {
    keepHomeOpen: true,
    autoFetchOnFocus: true,
    fetchInterval: 15,
    theme: 'dark',
    appendTrailer: false
  },
  auth: null,          // { provider, username, name?, email?, avatarUrl? } — token never stored in renderer
  authGatePassed: false,
  selectedFiles: new Set() // multi-select paths
};

let periodicFetchTimer = null;
let _gateProvider = 'github';
let _initRepoPath = null;
let _removeRepoPath = null;

// ─── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  try {
    await loadSettings();
    await loadGitConfig();
    await loadAuth();
    await loadRecentRepos();
    setupMenuListeners();
    setupKeyboardShortcuts();
    setupFocusFetch();
    if (State.authGatePassed) {
      // Already authenticated — restore last repo silently
      const lastRepo = await window.git.getLastRepo();
      if (lastRepo) App.openRepo(lastRepo);
    } else {
      App.showAuthGate();
    }
  } catch (err) {
    console.error('[init] Fatal startup error:', err);
    showToast('Startup error: ' + err.message, 'error');
  }
});

async function loadSettings() {
  const saved = await window.git.getSettings();
  Object.assign(State.settings, saved);
  applyTheme(State.settings.theme);
  applySettingsToUI();
  App.setupPeriodicFetch();
}

function applyTheme(theme) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = theme === 'auto' ? (prefersDark ? 'dark' : 'light') : (theme || 'dark');
  document.documentElement.setAttribute('data-theme', resolved);
}

// Keep auto mode in sync when Windows changes its theme preference
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (State.settings.theme === 'auto') applyTheme('auto');
});

async function loadAuth() {
  const auth = await window.git.getAuth();
  State.auth = auth;
  if (auth) State.authGatePassed = true;
  applyAuthToUI();
}

function applySettingsToUI() {
  const s = State.settings;
  const elHome = document.getElementById('pref-keep-home');
  const elSHome = document.getElementById('s-keep-home');
  const elFocus = document.getElementById('s-auto-fetch-focus');
  const elInterval = document.getElementById('s-fetch-interval');
  const elTrailer = document.getElementById('s-append-trailer');
  if (elHome) elHome.checked = !!s.keepHomeOpen;
  if (elSHome) elSHome.checked = !!s.keepHomeOpen;
  if (elFocus) elFocus.checked = !!s.autoFetchOnFocus;
  if (elInterval) elInterval.value = String(s.fetchInterval ?? 15);
  if (elTrailer) elTrailer.checked = !!s.appendTrailer;
  // Theme picker active state
  ['dark', 'light', 'auto'].forEach(t => {
    const el = document.getElementById(`theme-opt-${t}`);
    if (el) el.classList.toggle('active', (s.theme || 'dark') === t);
  });
}

function applyAuthToUI() {
  const authStatus = document.getElementById('auth-creds-status');
  const form = document.getElementById('auth-form');
  if (!authStatus || !form) return;

  const signOutBtn = document.getElementById('btn-signout');
  if (signOutBtn) signOutBtn.style.display = State.auth ? '' : 'none';

  // Always show the git identity from git config (user.name / user.email)
  const gitName = State.gitUser?.name || '';
  const gitEmail = State.gitUser?.email || '';
  const initials = gitName
    ? gitName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
    : '?';
  const avatarEl = document.getElementById('auth-avatar-display');
  const nameEl = document.getElementById('auth-username-display');
  const emailEl = document.getElementById('auth-email-display');
  setAvatarEl(avatarEl, State.auth?.avatarUrl || '', initials);
  if (nameEl) nameEl.textContent = gitName || 'Not configured';
  if (emailEl) emailEl.textContent = gitEmail;

  // Pre-fill the editable git config fields
  const nameInput = document.getElementById('git-config-name');
  const emailInput = document.getElementById('git-config-email');
  if (nameInput && !nameInput.matches(':focus')) nameInput.value = gitName;
  if (emailInput && !emailInput.matches(':focus')) emailInput.value = gitEmail;

  // Credentials status block
  const auth = State.auth;
  if (auth) {
    const providerLabel = auth.provider === 'bitbucket' ? 'Bitbucket' : 'GitHub';
    authStatus.innerHTML = `
      <div class="auth-creds-row auth-creds-ok">
        <span class="auth-creds-icon">✓</span>
        <div class="auth-creds-text">
          <span>${auth.username} · ${providerLabel}</span>
          <small>Token saved — used for push / pull / fetch</small>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="auth-action-btn" onclick="App.showAuthForm()">Change</button>
          <button class="auth-disconnect-btn" onclick="App.clearAuth()">Sign Out</button>
        </div>
      </div>`;
    form.style.display = 'none';
  } else {
    authStatus.innerHTML = `
      <div class="auth-creds-row auth-creds-system">
        <span class="auth-creds-icon">⚙</span>
        <div class="auth-creds-text">
          <span>Using system git credentials</span>
          <small>Git Credential Manager handles authentication automatically</small>
        </div>
        <button class="auth-action-btn" onclick="App.showAuthForm()">Configure</button>
      </div>`;
  }
}

function setupFocusFetch() {
  window.addEventListener('focus', () => {
    if (State.repoPath && State.settings.autoFetchOnFocus) {
      App.silentFetch();
    }
  });
}

async function loadGitConfig() {
  const cfg = await window.git.getGitConfig();
  if (cfg.success) {
    State.gitUser = { name: cfg.name || '', email: cfg.email || '' };
    const nameEl = document.getElementById('user-name-display');
    const avatarEl = document.getElementById('user-avatar');
    if (nameEl) nameEl.textContent = cfg.name || 'Git User';
    const initials = (cfg.name || 'G').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    setAvatarEl(avatarEl, State.auth?.avatarUrl || '', initials);
  }
}

async function loadRecentRepos() {
  const repos = await window.git.getRecentRepos();
  const el = document.getElementById('recent-repos-list');
  if (!repos || repos.length === 0) {
    el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📂</div>No recent repositories</div>';
    return;
  }
  el.innerHTML = repos.map(r => `
    <div class="recent-repo-item" data-repopath="${escHtml(r.path)}" onclick="App.openRepo(this.dataset.repopath)">
      <div class="commit-avatar" style="width:32px;height:32px;font-size:13px;flex-shrink:0">${r.name[0].toUpperCase()}</div>
      <div style="flex:1;min-width:0">
        <div class="recent-repo-name">${escHtml(r.name)}</div>
        <div class="recent-repo-path">${escHtml(r.path)}</div>
      </div>
      <button class="recent-repo-remove-btn" title="Remove repository"
        onclick="event.stopPropagation(); App.showRemoveRepoModal('${escHtml(r.path)}', '${escHtml(r.name)}')">✕</button>
    </div>
  `).join('');
}

function setupMenuListeners() {
  window.git.on('menu-clone', () => App.showCloneModal());
  window.git.on('menu-open', () => App.openRepo());
  window.git.on('menu-push', () => App.push());
  window.git.on('menu-pull', () => App.pull());
  window.git.on('menu-fetch', () => App.fetch());
  window.git.on('menu-new-branch', () => App.showBranchModal());
  window.git.on('clone-progress', (_, data) => {
    document.getElementById('clone-status').textContent = data.message;
  });
  // Live file change updates from main process watcher
  window.git.on('status-changed', (_, data) => {
    if (State.repoPath) App.renderStatus(data.status);
  });
  window.git.on('github-oauth-result', (_, result) => {
    App.handleOAuthResult(result);
  });
}

function setupKeyboardShortcuts() {
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') App.closePopups();
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') App.commit();
  });
  document.getElementById('statusbar-msg').addEventListener('contextmenu', e => {
    const msg = e.currentTarget.dataset.msg;
    if (msg) { e.preventDefault(); copyToClipboard(msg); }
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#repo-menu') && !e.target.closest('#repo-selector-btn')) closeEl('repo-menu');
    if (!e.target.closest('#branch-menu') && !e.target.closest('#branch-selector-btn')) closeEl('branch-menu');
    if (!e.target.closest('#file-ctx-menu')) App.closeFileContextMenu();
    if (!e.target.closest('#commit-ctx-menu')) App.closeCommitContextMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { App.closeFileContextMenu(); App.closeCommitContextMenu(); }
  });
}

// ─── App Namespace ────────────────────────────────────────────────────────────
const App = {

  // ── Repo Actions ──────────────────────────────────────────────────────────

  async openRepo(path) {
    closeEl('repo-menu');
    setStatus('Opening repository…');
    const result = await window.git.openRepo(path || null);
    if (!result.success) {
      if (result.notARepo) {
        setStatus('');
        App.showInitRepoModal(result.repoPath);
        return;
      }
      showToast(result.error, 'error');
      setStatus(result.error, 'error');
      return;
    }
    App.loadRepoData(result);
    showToast(`Opened ${result.repoName}`, 'success');
  },

  loadRepoData(result) {
    State.repoPath = result.repoPath;
    State.repoName = result.repoName;
    State.currentBranch = result.currentBranch;
    State.branches = result.branches || [];
    State.allBranches = result.branches || [];
    State.log = result.log || [];
    State.filteredLog = [...State.log];
    State.remotes = result.remotes || [];

    document.getElementById('current-repo-name').textContent = result.repoName;
    document.getElementById('current-branch-name').textContent = result.currentBranch || '—';
    document.getElementById('commit-branch-name').textContent = result.currentBranch || 'main';
    document.getElementById('statusbar-branch').textContent = `⎇ ${result.currentBranch || '—'}`;

    if (!State.settings.keepHomeOpen) {
      App.hideWelcome();
    } else {
      // Hide only the content views; keep welcome screen
      document.getElementById('diff-view').style.display = 'none';
      document.getElementById('conflict-view').style.display = 'none';
      document.getElementById('commit-detail-view').style.display = 'none';
      document.getElementById('welcome-screen').style.display = '';
    }

    App.renderStatus(result.status);
    App.renderHistory(State.log);
    setStatus(`Opened ${result.repoName}`);

    const removeItem = document.getElementById('remove-current-repo-item');
    const removeDivider = document.getElementById('remove-repo-divider');
    if (removeItem) removeItem.style.display = '';
    if (removeDivider) removeDivider.style.display = '';
  },

  hideWelcome() {
    document.getElementById('welcome-screen').style.display = 'none';
    document.getElementById('diff-view').style.display = 'none';
    document.getElementById('conflict-view').style.display = 'none';
    document.getElementById('commit-detail-view').style.display = 'none';
  },

  // ── Add / Initialize Repository ───────────────────────────────────────────

  async showAddRepoModal() {
    const dir = await window.git.pickDirectory();
    if (!dir) return;
    setStatus('Checking folder…');
    const result = await window.git.openRepo(dir);
    setStatus('');
    if (result.success) {
      App.loadRepoData(result);
      showToast(`Opened ${result.repoName}`, 'success');
    } else if (result.notARepo) {
      App.showInitRepoModal(dir);
    } else {
      showToast(result.error, 'error');
    }
  },

  async showInitRepoModal(repoPath) {
    _initRepoPath = repoPath;
    const folderName = repoPath.split(/[/\\]/).pop();
    document.getElementById('init-repo-path').textContent = repoPath;
    document.getElementById('init-repo-name').value = folderName;
    document.getElementById('init-repo-desc').value = '';
    document.getElementById('init-repo-status').textContent = '';
    document.getElementById('init-repo-status').className = 'status-msg';

    const hasGithub = State.auth?.provider === 'github';
    document.getElementById('btn-publish-repo').style.display = hasGithub ? '' : 'none';
    document.getElementById('init-repo-vis-group').style.display = hasGithub ? '' : 'none';
    document.getElementById('init-repo-no-auth').style.display = hasGithub ? 'none' : '';

    // Restore gitignore defaults
    const gitignoreCheck = document.getElementById('init-gitignore-check');
    const gitignoreSelect = document.getElementById('init-gitignore-template');
    if (gitignoreCheck) gitignoreCheck.checked = true;
    if (gitignoreSelect) gitignoreSelect.disabled = false;

    showModal('modal-init-repo');
    setTimeout(() => document.getElementById('init-repo-name').focus(), 100);

    // Auto-detect project type in background
    try {
      const detected = await window.git.detectProjectType({ repoPath });
      if (detected && gitignoreSelect) {
        gitignoreSelect.value = detected;
        const hint = document.getElementById('init-gitignore-hint');
        if (hint) hint.textContent = `Auto-detected: ${gitignoreSelect.options[gitignoreSelect.selectedIndex]?.text || detected}`;
      }
    } catch {}
  },

  _gitignoreTemplate() {
    const check = document.getElementById('init-gitignore-check');
    const select = document.getElementById('init-gitignore-template');
    return check?.checked ? select?.value : null;
  },

  onGitignoreCheckChange() {
    const check = document.getElementById('init-gitignore-check');
    const select = document.getElementById('init-gitignore-template');
    if (select) select.disabled = !check?.checked;
  },

  async initLocalOnly() {
    const statusEl = document.getElementById('init-repo-status');
    const btn = document.getElementById('btn-init-local');
    btn.disabled = true;
    statusEl.textContent = 'Initializing…';
    statusEl.className = 'status-msg loading';

    const result = await window.git.initRepo({ repoPath: _initRepoPath, gitignoreTemplate: App._gitignoreTemplate() });
    btn.disabled = false;

    if (!result.success) {
      statusEl.textContent = result.error;
      statusEl.className = 'status-msg error';
      return;
    }

    closeModal('modal-init-repo');
    App.loadRepoData(result);
    showToast(`Initialized ${result.repoName}`, 'success');
  },

  async initAndPublish() {
    const name = document.getElementById('init-repo-name').value.trim();
    const description = document.getElementById('init-repo-desc').value.trim();
    const isPrivate = document.querySelector('input[name="init-vis"]:checked')?.value === 'private';
    if (!name) { showToast('Repository name is required', 'error'); return; }

    const statusEl = document.getElementById('init-repo-status');
    const btn = document.getElementById('btn-publish-repo');
    const localBtn = document.getElementById('btn-init-local');
    btn.disabled = true;
    localBtn.disabled = true;

    statusEl.textContent = 'Initializing local repository…';
    statusEl.className = 'status-msg loading';
    const initResult = await window.git.initRepo({ repoPath: _initRepoPath, gitignoreTemplate: App._gitignoreTemplate() });
    if (!initResult.success) {
      statusEl.textContent = initResult.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false; localBtn.disabled = false;
      return;
    }

    statusEl.textContent = 'Creating GitHub repository…';
    const ghResult = await window.git.createGithubRepo({ name, description, isPrivate });
    if (!ghResult.success) {
      statusEl.textContent = ghResult.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false; localBtn.disabled = false;
      return;
    }

    statusEl.textContent = 'Publishing to GitHub…';
    const publishResult = await window.git.publishRepo({
      repoPath: _initRepoPath,
      cloneUrl: ghResult.cloneUrl,
      commitMessage: 'Initial commit',
    });
    if (!publishResult.success) {
      statusEl.textContent = publishResult.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false; localBtn.disabled = false;
      return;
    }

    closeModal('modal-init-repo');
    App.loadRepoData(publishResult);
    showToast(`Published ${name} to GitHub!`, 'success');
    btn.disabled = false; localBtn.disabled = false;
  },

  // ── Remove Repository ─────────────────────────────────────────────────────

  showRemoveRepoModal(repoPath, repoName) {
    _removeRepoPath = repoPath;
    const name = repoName || repoPath.split(/[/\\]/).pop();
    document.getElementById('remove-repo-name-display').textContent = name;
    document.getElementById('remove-confirm-name-hint').textContent = name;
    document.querySelector('input[name="remove-mode"][value="list"]').checked = true;
    document.getElementById('remove-confirm-section').style.display = 'none';
    document.getElementById('remove-confirm-input').value = '';
    document.getElementById('btn-confirm-remove').disabled = false;
    document.getElementById('btn-confirm-remove').textContent = 'Remove';
    showModal('modal-remove-repo');
  },

  onRemoveModeChange() {
    const mode = document.querySelector('input[name="remove-mode"]:checked')?.value;
    const section = document.getElementById('remove-confirm-section');
    const btn = document.getElementById('btn-confirm-remove');
    const input = document.getElementById('remove-confirm-input');
    if (mode === 'all') {
      section.style.display = '';
      input.value = '';
      btn.disabled = true;
      btn.textContent = 'Delete Forever';
      setTimeout(() => input.focus(), 50);
    } else {
      section.style.display = 'none';
      btn.disabled = false;
      btn.textContent = 'Remove';
    }
  },

  onRemoveConfirmInput() {
    const input = document.getElementById('remove-confirm-input');
    const expected = document.getElementById('remove-repo-name-display').textContent;
    document.getElementById('btn-confirm-remove').disabled = input.value.trim() !== expected.trim();
  },

  showRemoveCurrentRepo() {
    if (!State.repoPath) return;
    App.showRemoveRepoModal(State.repoPath, State.repoName);
  },

  async confirmRemoveRepo() {
    const mode = document.querySelector('input[name="remove-mode"]:checked')?.value || 'list';

    const btn = document.getElementById('btn-confirm-remove');
    btn.disabled = true;

    const result = await window.git.removeRepo({ repoPath: _removeRepoPath, mode });
    btn.disabled = false;

    if (!result.success) { showToast(result.error, 'error'); return; }

    const wasCurrentRepo = _removeRepoPath === State.repoPath;
    closeModal('modal-remove-repo');
    await loadRecentRepos();

    if (wasCurrentRepo) {
      State.repoPath = null;
      State.repoName = null;
      State.currentBranch = null;
      document.getElementById('current-repo-name').textContent = 'No Repository';
      document.getElementById('current-branch-name').textContent = '—';
      document.getElementById('statusbar-branch').textContent = '⎇ —';
      document.getElementById('welcome-screen').style.display = '';
      document.getElementById('diff-view').style.display = 'none';
      document.getElementById('conflict-view').style.display = 'none';
      document.getElementById('commit-detail-view').style.display = 'none';
      document.getElementById('changes-list').innerHTML = '<div class="empty-state" style="padding:16px 12px;font-size:11px">No changes</div>';
      document.getElementById('commit-list').innerHTML = '';
      document.getElementById('remove-repo-divider').style.display = 'none';
      document.getElementById('remove-current-repo-item').style.display = 'none';
    }

    const modeLabel = mode === 'all' ? 'deleted' : mode === 'git' ? 'git history removed' : 'removed from list';
    showToast(`Repository ${modeLabel}`, 'success');
  },

  // ── Clone ─────────────────────────────────────────────────────────────────

  showCloneModal() {
    showModal('modal-clone');
    document.getElementById('clone-url').value = '';
    document.getElementById('clone-path').value = '';
    document.getElementById('clone-status').textContent = '';
    document.getElementById('btn-clone-go').disabled = true;
    setTimeout(() => document.getElementById('clone-url').focus(), 100);
  },

  onCloneUrlChange() {
    const url = document.getElementById('clone-url').value.trim();
    const path = document.getElementById('clone-path').value.trim();
    document.getElementById('btn-clone-go').disabled = !(url && path);
    if (url && !path) {
      const name = url.split('/').pop().replace(/\.git$/, '');
      if (name) document.getElementById('clone-path').value = `C:\\Users\\${name}`;
    }
  },

  async pickClonePath() {
    const dir = await window.git.pickDirectory();
    if (dir) {
      const url = document.getElementById('clone-url').value.trim();
      const repoName = url ? url.split('/').pop().replace(/\.git$/, '') : 'repo';
      document.getElementById('clone-path').value = dir + '\\' + repoName;
      App.onCloneUrlChange();
    }
  },

  async doClone() {
    const url = document.getElementById('clone-url').value.trim();
    const localPath = document.getElementById('clone-path').value.trim();
    const statusEl = document.getElementById('clone-status');

    if (!url || !localPath) return;

    document.getElementById('btn-clone-go').disabled = true;
    statusEl.textContent = 'Cloning…';
    statusEl.className = 'status-msg loading';

    const result = await window.git.cloneRepo({ url, localPath });

    if (!result.success) {
      statusEl.textContent = result.error;
      statusEl.className = 'status-msg error';
      document.getElementById('btn-clone-go').disabled = false;
      return;
    }

    closeModal('modal-clone');
    App.loadRepoData(result);
    showToast('Clone complete!', 'success');
  },

  // ── Status & Files ────────────────────────────────────────────────────────

  async refreshStatus() {
    const result = await window.git.getStatus();
    if (result.success) App.renderStatus(result.status);
  },

  renderStatus(status) {
    if (!status) return;
    State.status = status;

    // Collect unique files with stable alphabetical order so staging doesn't reorder the list
    const pathMap = new Map();
    for (const f of (status.staged || []))    pathMap.set(f, { path: f, type: 'M', staged: true });
    for (const f of (status.created || []))   pathMap.set(f, { path: f, type: 'A', staged: true });
    for (const r of (status.renamed || [])) {
      const p = typeof r === 'string' ? r : `${r.from} → ${r.to}`;
      pathMap.set(p, { path: p, type: 'R', staged: true });
    }
    for (const f of (status.modified || []))  if (!pathMap.has(f)) pathMap.set(f, { path: f, type: 'M', staged: false });
    for (const f of (status.deleted || []))   if (!pathMap.has(f)) pathMap.set(f, { path: f, type: 'D', staged: false });
    for (const f of (status.not_added || [])) if (!pathMap.has(f)) pathMap.set(f, { path: f, type: 'A', staged: false });

    const allFiles = Array.from(pathMap.values()).sort((a, b) => a.path.localeCompare(b.path));

    document.getElementById('changes-count').textContent = allFiles.length;
    const listEl = document.getElementById('changes-list');
    listEl.innerHTML = allFiles.length
      ? allFiles.map(f => App.renderFileItem(f)).join('')
      : '<div class="empty-state" style="padding:16px 12px;font-size:11px;color:var(--text-muted)">No changes</div>';

    // Re-highlight selected / multi-selected files
    listEl.querySelectorAll('.file-item').forEach(el =>
      el.classList.toggle('selected',
        el.dataset.path === State.selectedFile || State.selectedFiles.has(el.dataset.path)
      )
    );

    // Conflicts
    const conflictFiles = status.conflicted || [];
    const conflictSection = document.getElementById('conflict-section');
    if (conflictFiles.length > 0) {
      conflictSection.style.display = '';
      document.getElementById('conflict-count').textContent = conflictFiles.length;
      document.getElementById('conflict-list').innerHTML = conflictFiles.map(f =>
        App.renderConflictItem(f)
      ).join('');
    } else {
      conflictSection.style.display = 'none';
    }

    App.updateCommitBtn();
  },

  renderFileItem(file) {
    const parts = file.path.replace(/\\/g, '/').split('/');
    const basename = parts.pop();
    const dir = parts.join('/');
    // Keep the most specific part of long paths: truncate from the left, show end
    const dirShort = dir.length > 33 ? '…/' + dir.slice(dir.indexOf('/', dir.length - 32) + 1) : dir;
    const checked = file.staged ? 'checked' : '';

    return `<div class="file-item" data-path="${escHtml(file.path)}" data-staged="${file.staged}" data-type="${file.type}"
        onclick="App.handleFileClick(event, this)"
        oncontextmenu="App.showFileContextMenu(event, this)">
      <label class="file-check" onclick="event.stopPropagation()">
        <input type="checkbox" ${checked}
          onchange="App.toggleFileStaged('${escHtml(file.path)}', ${!!file.staged}, this.checked)" />
      </label>
      <span class="file-status ${file.type}">${file.type}</span>
      <div class="file-label" title="${escHtml(file.path)}">
        ${dir ? `<div class="file-dir">${escHtml(dirShort)}</div>` : ''}
        <div class="file-basename">${escHtml(basename)}</div>
      </div>
    </div>`;
  },

  renderConflictItem(filePath) {
    const name = filePath.split(/[/\\]/).pop();
    return `<div class="file-item conflict-item" onclick="App.showConflict('${escHtml(filePath)}')">
      <span class="file-status C">C</span>
      <div class="file-name">${escHtml(name)}</div>
      <div class="file-actions" style="display:flex">
        <button class="file-action-btn" onclick="event.stopPropagation(); App.resolveConflictFile('${escHtml(filePath)}', 'ours')">Ours</button>
        <button class="file-action-btn" onclick="event.stopPropagation(); App.resolveConflictFile('${escHtml(filePath)}', 'theirs')">Theirs</button>
      </div>
    </div>`;
  },

  async toggleFileStaged(filePath, wasStaged, shouldBeStaged) {
    if (shouldBeStaged && !wasStaged) {
      const r = await window.git.stageFile(filePath);
      if (r.success) App.renderStatus(r.status);
      else showToast(r.error, 'error');
    } else if (!shouldBeStaged && wasStaged) {
      const r = await window.git.unstageFile(filePath);
      if (r.success) App.renderStatus(r.status);
      else showToast(r.error, 'error');
    }
  },

  async checkAll() {
    const r = await window.git.stageAll();
    if (r.success) { App.renderStatus(r.status); showToast('All changes staged'); }
    else showToast(r.error, 'error');
  },

  async uncheckAll() {
    if (!State.status) return;
    const staged = [...(State.status.staged || []), ...(State.status.created || [])];
    for (const f of staged) await window.git.unstageFile(f);
    await App.refreshStatus();
    showToast('All changes unstaged');
  },

  async selectFile(filePath, staged) {
    State.selectedFile = filePath;
    State.selectedFileStaged = staged;

    document.querySelectorAll('#changes-list .file-item').forEach(el =>
      el.classList.toggle('selected',
        el.dataset.path === filePath || State.selectedFiles.has(el.dataset.path)
      )
    );

    const result = await window.git.getDiff({ filePath, staged });

    // Always hide welcome when viewing a file
    document.getElementById('welcome-screen').style.display = 'none';
    document.getElementById('conflict-view').style.display = 'none';
    document.getElementById('commit-detail-view').style.display = 'none';

    const diffView = document.getElementById('diff-view');
    diffView.style.display = 'flex';

    document.getElementById('diff-file-name').textContent = filePath;
    document.getElementById('diff-file-status').textContent = staged ? 'staged' : 'unstaged';

    const actionsEl = document.getElementById('diff-actions');
    if (staged) {
      actionsEl.innerHTML = `<button class="diff-action-btn" onclick="App.unstageFileDirect('${escHtml(filePath)}')">Unstage</button>`;
    } else {
      actionsEl.innerHTML = `
        <button class="diff-action-btn" onclick="App.stageFileDirect('${escHtml(filePath)}')">Stage</button>
        <button class="diff-action-btn danger" onclick="App.discardFile('${escHtml(filePath)}')">Discard</button>
      `;
    }

    if (!result.success) {
      document.getElementById('diff-content').innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠</div>${escHtml(result.error)}</div>`;
      return;
    }

    document.getElementById('diff-content').innerHTML = App.renderDiff(result.diff);
  },

  showConflict(filePath) {
    State.selectedFile = filePath;
    document.getElementById('welcome-screen').style.display = 'none';
    document.getElementById('diff-view').style.display = 'none';
    document.getElementById('commit-detail-view').style.display = 'none';
    document.getElementById('conflict-view').style.display = 'flex';
    document.getElementById('conflict-file-name').textContent = filePath;
  },

  renderDiff(raw) {
    if (!raw || !raw.trim()) return '<div class="empty-state"><div class="empty-state-icon">✓</div>No changes to display</div>';

    // git show includes commit metadata before the diff; skip it
    const diffStart = raw.indexOf('\ndiff --git ');
    const stripped = diffStart >= 0 ? raw.slice(diffStart + 1) : raw;

    const lang = detectDiffLanguage(stripped);
    const lines = stripped.split('\n');
    let html = '';
    let lineNum = 0;
    let i = 0;

    // hl() returns highlighted HTML or falls back to escaped plain text
    const hl = (code) => hlLine(code, lang) ?? escHtml(code);

    while (i < lines.length) {
      const line = lines[i];

      if (line.startsWith('@@')) {
        const match = line.match(/@@ -\d+(?:,\d+)? \+(\d+)/);
        if (match) lineNum = parseInt(match[1]) - 1;
        html += `<div class="diff-hunk-header">${escHtml(line)}</div>`;
        i++;
      } else if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('---') || line.startsWith('+++')) {
        i++;
      } else if (line.startsWith('-')) {
        const dels = [], adds = [];
        while (i < lines.length && lines[i].startsWith('-') && !lines[i].startsWith('---')) {
          dels.push(lines[i].slice(1));
          i++;
        }
        while (i < lines.length && lines[i].startsWith('+') && !lines[i].startsWith('+++')) {
          adds.push(lines[i].slice(1));
          i++;
        }
        const pairCount = Math.min(dels.length, adds.length);
        for (let j = 0; j < dels.length; j++) {
          // With syntax highlighting use hl(); without it use char-level diff
          const content = lang ? hl(dels[j]) : (j < pairCount ? charDiffDel(dels[j], adds[j]) : escHtml(dels[j]));
          html += `<div class="diff-line del"><span class="diff-line-num"></span><span class="diff-line-content">${content}</span></div>`;
        }
        for (let j = 0; j < adds.length; j++) {
          lineNum++;
          const content = lang ? hl(adds[j]) : (j < pairCount ? charDiffAdd(dels[j], adds[j]) : escHtml(adds[j]));
          html += `<div class="diff-line add"><span class="diff-line-num">${lineNum}</span><span class="diff-line-content">${content}</span></div>`;
        }
      } else if (line.startsWith('+')) {
        lineNum++;
        html += `<div class="diff-line add"><span class="diff-line-num">${lineNum}</span><span class="diff-line-content">${hl(line.slice(1))}</span></div>`;
        i++;
      } else {
        lineNum++;
        html += `<div class="diff-line ctx"><span class="diff-line-num">${lineNum}</span><span class="diff-line-content">${hl(line.slice(1) || '')}</span></div>`;
        i++;
      }
    }

    return html || '<div class="empty-state">Binary file</div>';
  },

  // ── Stage / Unstage (direct from diff header buttons) ─────────────────────

  async stageFileDirect(path) {
    const r = await window.git.stageFile(path);
    if (r.success) { App.renderStatus(r.status); showToast(`Staged ${path.split(/[/\\]/).pop()}`); }
    else showToast(r.error, 'error');
  },

  async unstageFileDirect(path) {
    const r = await window.git.unstageFile(path);
    if (r.success) { App.renderStatus(r.status); showToast(`Unstaged ${path.split(/[/\\]/).pop()}`); }
    else showToast(r.error, 'error');
  },

  async discardFile(path) {
    if (!confirm(`Discard changes to "${path}"? This cannot be undone.`)) return;
    const r = await window.git.discardFile(path);
    if (r.success) { App.renderStatus(r.status); showToast('Changes discarded'); }
    else showToast(r.error, 'error');
  },

  // ── Commit ────────────────────────────────────────────────────────────────

  updateCommitBtn() {
    const summary = document.getElementById('commit-summary').value.trim();
    document.getElementById('summary-len').textContent = summary.length;
    const hasStaged = State.status && (
      (State.status.staged || []).length > 0 ||
      (State.status.created || []).length > 0 ||
      (State.status.renamed || []).length > 0
    );
    document.getElementById('btn-commit').disabled = !(summary && hasStaged);
  },

  async commit() {
    const message = document.getElementById('commit-summary').value.trim();
    const description = document.getElementById('commit-description').value.trim();
    if (!message) return;

    const trailer = State.settings.appendTrailer ? 'Committed-via: OtterDesktop' : null;
    setStatus('Committing…');
    const r = await window.git.commit({ message, description, trailer });
    if (!r.success) { showToast(r.error, 'error'); setStatus(r.error, 'error'); return; }

    document.getElementById('commit-summary').value = '';
    document.getElementById('commit-description').value = '';
    document.getElementById('summary-len').textContent = '0';

    App.renderStatus(r.status);
    App.renderHistory(r.log);
    showToast('Commit created!', 'success');
    setStatus('Committed successfully');
  },

  // ── Push / Pull / Fetch ───────────────────────────────────────────────────

  async push() {
    if (!State.repoPath) return;
    setBtnLoading('btn-push', true, '↑', 'Push origin');
    setStatus('Pushing…');
    const r = await window.git.push({ branch: State.currentBranch });
    setBtnLoading('btn-push', false, '↑', 'Push origin');
    if (r.success) { showToast('Pushed successfully', 'success'); setStatus('Push complete'); }
    else if (r.noRemote) { App.showAddRemoteModal(true); }
    else { showToast(r.error, 'error'); setStatus(r.error, 'error'); }
  },

  async pull() {
    if (!State.repoPath) return;
    setBtnLoading('btn-pull', true, '↓', 'Pull');
    setStatus('Pulling…');
    const r = await window.git.pull({ branch: State.currentBranch });
    setBtnLoading('btn-pull', false, '↓', 'Pull');
    if (r.success) {
      App.renderStatus(r.status);
      App.renderHistory(r.log);
      showToast('Pull complete', 'success');
      setStatus('Pull complete');
    } else {
      showToast(r.error, 'error');
      setStatus(r.error, 'error');
    }
  },

  async fetch() {
    if (!State.repoPath) return;
    setBtnLoading('btn-fetch', true, '↓↑', 'Fetch origin');
    setStatus('Fetching…');
    const r = await window.git.fetch({ prune: true });
    setBtnLoading('btn-fetch', false, '↓↑', 'Fetch origin');
    if (r.success) {
      await App.checkBehind();
      showToast('Fetch complete', 'success');
      setStatus('Fetch complete');
    } else {
      showToast(r.error, 'error');
      setStatus(r.error, 'error');
    }
  },

  async silentFetch() {
    if (!State.repoPath) return;
    try {
      const r = await window.git.fetch({ prune: true });
      if (r.success) await App.checkBehind();
    } catch {}
  },

  async checkBehind() {
    const r = await window.git.getStatus();
    if (!r.success) return;
    const { ahead, behind } = r.status;
    const badge = document.getElementById('behind-badge');
    if (behind > 0) {
      document.getElementById('behind-count').textContent = behind;
      badge.style.display = '';
      setStatus(`↓ ${behind} behind origin`);
    } else {
      badge.style.display = 'none';
      if (ahead > 0) setStatus(`↑ ${ahead} ahead of origin`);
    }
  },

  setupPeriodicFetch() {
    clearInterval(periodicFetchTimer);
    const mins = State.settings.fetchInterval || 0;
    if (mins > 0) {
      periodicFetchTimer = setInterval(() => {
        if (State.repoPath) App.silentFetch();
      }, mins * 60 * 1000);
    }
  },

  // ── History ───────────────────────────────────────────────────────────────

  renderHistory(log) {
    State.log = log || [];
    State.filteredLog = [...State.log];
    App._renderCommitList(State.filteredLog);
  },

  _renderCommitList(commits) {
    const el = document.getElementById('commit-list');
    if (!commits.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📋</div>No commits yet</div>';
      return;
    }
    // Commits at indices 0..aheadCount-1 have not been pushed
    const aheadCount = State.remotes.length === 0 ? commits.length : (State.status?.ahead || 0);
    el.innerHTML = commits.map((c, i) => {
      const initials = (c.author_name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      const date = new Date(c.date).toLocaleDateString();
      const msg = c.message.split('\n')[0];
      const isLocal = i < aheadCount;
      const localBadge = isLocal
        ? `<span class="commit-local-badge" title="Not pushed to remote">↑ local</span>`
        : '';
      // Only the topmost local commit can be undone via soft-reset
      const ctxAttr = (isLocal && i === 0)
        ? `oncontextmenu="App.showCommitContextMenu(event, '${c.hash}')"`
        : '';
      return `<div class="commit-item" onclick="App.selectCommit('${c.hash}')" ${ctxAttr}>
        <div class="commit-avatar" title="${escHtml(c.author_email || '')}">${initials}</div>
        <div class="commit-info">
          <div class="commit-msg" title="${escHtml(msg)}">${escHtml(msg)}</div>
          <div class="commit-meta">${escHtml(c.author_name || '')} · ${date}</div>
        </div>
        <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
          ${localBadge}
          <span class="commit-hash">${c.hash.slice(0, 7)}</span>
        </div>
      </div>`;
    }).join('');
  },

  filterHistory(query) {
    const q = query.toLowerCase();
    State.filteredLog = State.log.filter(c =>
      c.message.toLowerCase().includes(q) ||
      (c.author_name || '').toLowerCase().includes(q) ||
      c.hash.startsWith(q)
    );
    App._renderCommitList(State.filteredLog);
  },

  async selectCommit(hash) {
    State.selectedCommit = hash;
    document.querySelectorAll('.commit-item').forEach(el =>
      el.classList.toggle('selected', el.querySelector('.commit-hash')?.textContent === hash.slice(0, 7))
    );

    const commit = State.log.find(c => c.hash === hash);
    if (!commit) return;

    // Always hide welcome when viewing a commit
    document.getElementById('welcome-screen').style.display = 'none';
    document.getElementById('diff-view').style.display = 'none';
    document.getElementById('conflict-view').style.display = 'none';
    document.getElementById('commit-detail-view').style.display = 'flex';

    const initials = (commit.author_name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    document.getElementById('commit-detail-avatar').textContent = initials;
    document.getElementById('commit-detail-message').textContent = commit.message.split('\n')[0];
    document.getElementById('commit-detail-info').textContent =
      `${commit.author_name} <${commit.author_email}> · ${new Date(commit.date).toLocaleString()}`;
    document.getElementById('commit-detail-hash').textContent = hash.slice(0, 7);

    document.getElementById('commit-files-list').innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    document.getElementById('commit-file-diff').innerHTML =
      '<div class="empty-state" style="padding-top:60px"><div class="empty-state-icon">📄</div>Select a file to view its diff</div>';

    const r = await window.git.getCommitFiles(hash);
    if (!r.success) {
      document.getElementById('commit-files-list').innerHTML = `<div class="empty-state">${escHtml(r.error)}</div>`;
      return;
    }

    document.getElementById('commit-files-count').textContent = r.files.length;
    document.getElementById('commit-files-list').innerHTML = r.files.map(f => {
      const name = f.path.split(/[/\\]/).pop();
      const dir = f.path.includes('/') ? f.path.substring(0, f.path.lastIndexOf('/')) : '';
      return `<div class="file-item commit-file-item" data-path="${escHtml(f.path)}"
          onclick="App.selectCommitFile('${hash}', this.dataset.path)">
        <span class="file-status ${f.status}">${f.status}</span>
        <div class="file-name" title="${escHtml(f.path)}">${escHtml(name)}${dir ? `<br><span class="file-dir">${escHtml(dir)}</span>` : ''}</div>
      </div>`;
    }).join('');
  },

  async selectCommitFile(hash, filePath) {
    document.querySelectorAll('.commit-file-item').forEach(el =>
      el.classList.toggle('selected', el.dataset.path === filePath)
    );
    document.getElementById('commit-file-diff').innerHTML = '<div class="empty-state"><div class="spinner"></div></div>';
    const r = await window.git.getCommitFileDiff({ hash, filePath });
    document.getElementById('commit-file-diff').innerHTML = r.success
      ? (App.renderDiff(r.diff) || '<div class="empty-state">No changes</div>')
      : `<div class="empty-state">${escHtml(r.error)}</div>`;
  },

  // ── Branches ──────────────────────────────────────────────────────────────

  async showBranchMenu() {
    const btn = document.getElementById('branch-selector-btn');
    const rect = btn.getBoundingClientRect();
    const menu = document.getElementById('branch-menu');

    await App.refreshBranches();
    App.renderBranchMenu(State.branches);

    menu.style.display = '';
    menu.style.top = (rect.bottom + 4) + 'px';
    menu.style.left = rect.left + 'px';
    menu.style.minWidth = rect.width + 'px';
    setTimeout(() => document.getElementById('branch-filter').focus(), 50);
  },

  async refreshBranches() {
    const r = await window.git.getBranches();
    if (r.success) {
      State.branches = r.local;
      State.allBranches = r.local;
      State.currentBranch = r.current;
    }
  },

  renderBranchMenu(branches) {
    const list = document.getElementById('branch-menu-list');
    list.innerHTML = branches.map(b => `
      <div class="popup-menu-item ${b === State.currentBranch ? 'current' : ''}" onclick="App.switchBranch('${escHtml(b)}')">
        ⎇ ${escHtml(b)}
      </div>
    `).join('');
  },

  filterBranches(q) {
    const filtered = State.allBranches.filter(b => b.toLowerCase().includes(q.toLowerCase()));
    App.renderBranchMenu(filtered);
  },

  async switchBranch(name) {
    closeEl('branch-menu');
    if (name === State.currentBranch) return;
    setStatus(`Switching to ${name}…`);
    const r = await window.git.switchBranch(name);
    if (!r.success) { showToast(r.error, 'error'); setStatus(r.error, 'error'); return; }

    State.currentBranch = r.currentBranch;
    document.getElementById('current-branch-name').textContent = r.currentBranch;
    document.getElementById('commit-branch-name').textContent = r.currentBranch;
    document.getElementById('statusbar-branch').textContent = `⎇ ${r.currentBranch}`;

    App.renderStatus(r.status);
    App.renderHistory(r.log);
    showToast(`Switched to ${name}`, 'success');
    setStatus(`On branch ${name}`);
  },

  showBranchModal() {
    const select = document.getElementById('branch-from');
    select.innerHTML = State.branches.map(b =>
      `<option value="${escHtml(b)}" ${b === State.currentBranch ? 'selected' : ''}>${escHtml(b)}</option>`
    ).join('');
    showModal('modal-branch');
    setTimeout(() => document.getElementById('new-branch-name').focus(), 100);
  },

  async createBranch() {
    const name = document.getElementById('new-branch-name').value.trim();
    const from = document.getElementById('branch-from').value;
    if (!name) return;

    const r = await window.git.createBranch({ name, from });
    if (!r.success) { showToast(r.error, 'error'); return; }

    State.currentBranch = r.currentBranch;
    State.branches = r.branches;
    document.getElementById('current-branch-name').textContent = r.currentBranch;
    document.getElementById('commit-branch-name').textContent = r.currentBranch;
    document.getElementById('statusbar-branch').textContent = `⎇ ${r.currentBranch}`;

    closeModal('modal-branch');
    showToast(`Created branch ${name}`, 'success');
  },

  // ── Stash ─────────────────────────────────────────────────────────────────

  showStashModal() {
    if (!State.status) return;
    const hasChanges = (State.status.modified || []).length + (State.status.staged || []).length + (State.status.not_added || []).length > 0;
    if (!hasChanges) { showToast('No changes to stash', 'error'); return; }
    document.getElementById('stash-message').value = '';
    showModal('modal-stash');
    setTimeout(() => document.getElementById('stash-message').focus(), 100);
  },

  async doStash() {
    const message = document.getElementById('stash-message').value.trim();
    const r = await window.git.stashSave({ message });
    if (!r.success) { showToast(r.error, 'error'); return; }
    closeModal('modal-stash');
    App.renderStatus(r.status);
    showToast('Changes stashed', 'success');
  },

  async showStashListModal() {
    const r = await window.git.getStashList();
    const el = document.getElementById('stash-list-content');
    if (!r.success) { el.innerHTML = `<div class="empty-state">${r.error}</div>`; showModal('modal-stash-list'); return; }

    const stashes = r.stashList;
    if (!stashes.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📦</div>No stashes</div>';
    } else {
      el.innerHTML = stashes.map((s, i) => `
        <div class="stash-item">
          <div class="stash-info">
            <div class="stash-msg">${escHtml(s.message || s.body || `stash@{${i}}`)}</div>
            <div class="stash-meta">${s.date ? new Date(s.date).toLocaleString() : ''}</div>
          </div>
          <div class="stash-actions">
            <button class="stash-action-btn" onclick="App.popStash(${i})">Pop</button>
            <button class="stash-action-btn danger" onclick="App.dropStash(${i})">Drop</button>
          </div>
        </div>
      `).join('');
    }
    showModal('modal-stash-list');
  },

  async popStash(index) {
    const r = await window.git.stashPop({ index });
    if (!r.success) { showToast(r.error, 'error'); return; }
    closeModal('modal-stash-list');
    App.renderStatus(r.status);
    showToast('Stash applied', 'success');
  },

  async dropStash(index) {
    if (!confirm('Drop this stash? This cannot be undone.')) return;
    const r = await window.git.stashDrop({ index });
    if (!r.success) { showToast(r.error, 'error'); return; }
    showToast('Stash dropped');
    App.showStashListModal();
  },

  // ── Conflicts ─────────────────────────────────────────────────────────────

  async resolveConflictFile(filePath, strategy) {
    const r = await window.git.resolveConflict({ filePath, strategy });
    if (r.success) { App.renderStatus(r.status); showToast('Conflict resolved', 'success'); }
    else showToast(r.error, 'error');
  },

  resolveConflict(strategy) {
    if (State.selectedFile) App.resolveConflictFile(State.selectedFile, strategy);
  },

  // ── Repo Menu ─────────────────────────────────────────────────────────────

  async showRepoMenu() {
    const btn = document.getElementById('repo-selector-btn');
    const rect = btn.getBoundingClientRect();
    const menu = document.getElementById('repo-menu');

    const repos = await window.git.getRecentRepos();
    const list = document.getElementById('repo-menu-list');
    list.innerHTML = (repos || []).slice(0, 10).map(r => `
      <div class="popup-menu-item ${r.path === State.repoPath ? 'current' : ''}" data-repopath="${escHtml(r.path)}" onclick="App.openRepo(this.dataset.repopath); App.closePopups()">
        📁 ${escHtml(r.name)}
      </div>
    `).join('') || '<div class="popup-menu-item" style="color:var(--text-muted)">No recent repos</div>';

    menu.style.display = '';
    menu.style.top = (rect.bottom + 4) + 'px';
    menu.style.left = rect.left + 'px';
    menu.style.minWidth = rect.width + 'px';
  },

  // ── Tab Switching ─────────────────────────────────────────────────────────

  switchTab(tab) {
    State.activeTab = tab;
    document.querySelectorAll('.sidebar-tab').forEach(el => el.classList.toggle('active', el.id === `tab-${tab}`));
    document.querySelectorAll('.sidebar-panel').forEach(el => el.classList.toggle('active', el.id === `panel-${tab}`));
    if (tab === 'changes') {
      document.getElementById('commit-detail-view').style.display = 'none';
      document.getElementById('commit-files-list').innerHTML = '';
      document.getElementById('commit-file-diff').innerHTML = '';
      State.selectedCommit = null;
      State.selectedFiles.clear();
      App.closeFileContextMenu();
      // Restore whatever was visible before
      if (!State.repoPath) {
        document.getElementById('welcome-screen').style.display = '';
      }
    }
  },

  // ── Settings ──────────────────────────────────────────────────────────────

  showSettings() {
    applySettingsToUI();
    applyAuthToUI();
    App.loadGithubOAuthConfigToUI();
    showModal('modal-settings');
  },

  switchSettingsTab(tab) {
    document.querySelectorAll('.settings-nav-item').forEach(el =>
      el.classList.toggle('active', el.id === `snav-${tab}`)
    );
    document.querySelectorAll('.settings-tab').forEach(el =>
      el.style.display = el.id === `stab-${tab}` ? '' : 'none'
    );
  },

  async saveSetting(key, value) {
    State.settings[key] = value;
    await window.git.setSetting(key, value);
    applySettingsToUI();
    if (key === 'fetchInterval') App.setupPeriodicFetch();
    if (key === 'theme') applyTheme(value);
  },

  // ── Multi-select & Context Menu ───────────────────────────────────────────

  handleFileClick(event, el) {
    App.closeFileContextMenu();
    const filePath = el.dataset.path;
    const staged = el.dataset.staged === 'true';
    if (event.ctrlKey || event.metaKey) {
      // Toggle this file in the multi-select without changing the diff view
      if (State.selectedFiles.has(filePath)) {
        State.selectedFiles.delete(filePath);
      } else {
        State.selectedFiles.add(filePath);
      }
      document.querySelectorAll('#changes-list .file-item').forEach(e =>
        e.classList.toggle('selected',
          e.dataset.path === State.selectedFile || State.selectedFiles.has(e.dataset.path)
        )
      );
    } else {
      // Regular click — clear multi-select, open diff
      State.selectedFiles.clear();
      App.selectFile(filePath, staged);
    }
  },

  _getSelectedPaths() {
    const paths = new Set(State.selectedFiles);
    if (State.selectedFile) paths.add(State.selectedFile);
    return Array.from(paths);
  },

  showFileContextMenu(event, el) {
    event.preventDefault();
    const filePath = el.dataset.path;

    // If right-clicked file has no selection context, make it the active file
    if (!State.selectedFiles.has(filePath) && State.selectedFile !== filePath) {
      State.selectedFiles.clear();
      State.selectedFile = filePath;
      State.selectedFileStaged = el.dataset.staged === 'true';
      document.querySelectorAll('#changes-list .file-item').forEach(e =>
        e.classList.toggle('selected', e.dataset.path === filePath)
      );
    }

    // Show/hide stage / unstage options based on what's selected
    const selPaths = App._getSelectedPaths();
    const hasUnstaged = selPaths.some(p => {
      const e = document.querySelector(`#changes-list .file-item[data-path="${CSS.escape(p)}"]`);
      return e && e.dataset.staged !== 'true';
    });
    const hasStaged = selPaths.some(p => {
      const e = document.querySelector(`#changes-list .file-item[data-path="${CSS.escape(p)}"]`);
      return e && e.dataset.staged === 'true';
    });

    document.getElementById('ctx-stage-item').style.display = hasUnstaged ? '' : 'none';
    document.getElementById('ctx-unstage-item').style.display = hasStaged ? '' : 'none';

    const menu = document.getElementById('file-ctx-menu');
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.style.display = '';

    // Flip if overflowing window edge
    requestAnimationFrame(() => {
      const rect = menu.getBoundingClientRect();
      if (rect.right > window.innerWidth)  menu.style.left = (event.clientX - rect.width) + 'px';
      if (rect.bottom > window.innerHeight) menu.style.top = (event.clientY - rect.height) + 'px';
    });
  },

  closeFileContextMenu() {
    const menu = document.getElementById('file-ctx-menu');
    if (menu) menu.style.display = 'none';
  },

  async revertSelected() {
    App.closeFileContextMenu();
    const paths = App._getSelectedPaths();
    if (paths.length === 0) return;
    const label = paths.length === 1
      ? `"${paths[0].split(/[/\\]/).pop()}"`
      : `${paths.length} files`;
    if (!confirm(`Revert changes to ${label}? This cannot be undone.`)) return;

    for (const p of paths) {
      const itemEl = document.querySelector(`#changes-list .file-item[data-path="${CSS.escape(p)}"]`);
      const type = itemEl ? itemEl.dataset.type : 'M';
      const r = await window.git.revertFile({ filePath: p, type });
      if (!r.success) { showToast(`Failed to revert: ${r.error}`, 'error'); return; }
    }
    State.selectedFiles.clear();
    State.selectedFile = null;
    const refresh = await window.git.getStatus();
    if (refresh.success) App.renderStatus(refresh.status);
    showToast(paths.length === 1 ? 'Changes reverted' : `${paths.length} files reverted`, 'success');
  },

  async stageSelected() {
    App.closeFileContextMenu();
    const paths = App._getSelectedPaths().filter(p => {
      const e = document.querySelector(`#changes-list .file-item[data-path="${CSS.escape(p)}"]`);
      return e && e.dataset.staged !== 'true';
    });
    for (const p of paths) {
      const r = await window.git.stageFile(p);
      if (!r.success) { showToast(r.error, 'error'); return; }
    }
    const refresh = await window.git.getStatus();
    if (refresh.success) App.renderStatus(refresh.status);
  },

  async unstageSelected() {
    App.closeFileContextMenu();
    const paths = App._getSelectedPaths().filter(p => {
      const e = document.querySelector(`#changes-list .file-item[data-path="${CSS.escape(p)}"]`);
      return e && e.dataset.staged === 'true';
    });
    for (const p of paths) {
      const r = await window.git.unstageFile(p);
      if (!r.success) { showToast(r.error, 'error'); return; }
    }
    const refresh = await window.git.getStatus();
    if (refresh.success) App.renderStatus(refresh.status);
  },

  // ── Auth Gate ─────────────────────────────────────────────────────────────

  async gateStartOAuth() {
    const config = await window.git.getGithubOAuthConfig();
    if (!config.clientId || !config.hasSecret) {
      // Not configured — guide user to settings
      showToast('GitHub OAuth App not configured — see Settings > Account', 'error');
      App.showSettings();
      App.switchSettingsTab('account');
      setTimeout(() => document.getElementById('github-client-id-input')?.focus(), 300);
      return;
    }

    const btn = document.getElementById('auth-gate-oauth-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Opening browser…'; }

    const result = await window.git.githubOAuthStart();

    if (!result.success) {
      if (btn) { btn.disabled = false; btn.textContent = 'Sign in with GitHub'; }
      showToast(result.error === 'not-configured'
        ? 'GitHub OAuth App not configured — see Settings > Account'
        : result.error, 'error');
      return;
    }

    if (btn) { btn.disabled = false; btn.textContent = 'Sign in with GitHub'; }
    document.getElementById('auth-gate-pick').style.display = 'none';
    document.getElementById('auth-gate-waiting').style.display = '';
    document.getElementById('auth-gate-wait-msg').textContent = 'Waiting for GitHub authorization…';
  },

  async gateCancelOAuth() {
    await window.git.githubOAuthCancel();
    document.getElementById('auth-gate-waiting').style.display = 'none';
    document.getElementById('auth-gate-pick').style.display = '';
  },

  async handleOAuthResult(result) {
    document.getElementById('auth-gate-waiting').style.display = 'none';
    document.getElementById('auth-gate-pick').style.display = '';
    if (result.success) {
      State.auth = {
        provider: 'github',
        username: result.username,
        name: result.name || result.username,
        email: result.email || '',
        avatarUrl: result.avatarUrl || '',
      };
      // Git config was already updated in main process; reload it so UI reflects GitHub name/email
      await loadGitConfig();
      applyAuthToUI();
      showToast(`Signed in as ${result.username}`, 'success');
      App.hideAuthGate();
      const lastRepo = await window.git.getLastRepo();
      if (lastRepo) App.openRepo(lastRepo);
    } else {
      showToast('GitHub sign-in failed: ' + result.error, 'error');
    }
  },

  showAuthGate() {
    const gate = document.getElementById('auth-gate');
    if (!gate) return;
    document.getElementById('auth-gate-pick').style.display = '';
    document.getElementById('auth-gate-form').style.display = 'none';
    document.getElementById('auth-gate-waiting').style.display = 'none';
    document.getElementById('auth-gate-username').value = '';
    document.getElementById('auth-gate-token').value = '';
    gate.style.display = 'flex';
  },

  hideAuthGate() {
    const gate = document.getElementById('auth-gate');
    if (gate) gate.style.display = 'none';
    State.authGatePassed = true;
  },

  async gateContinue() {
    App.hideAuthGate();
    const lastRepo = await window.git.getLastRepo();
    if (lastRepo) App.openRepo(lastRepo);
  },

  gateShowForm(provider) {
    _gateProvider = provider;
    const isGitHub = provider === 'github';
    document.getElementById('auth-gate-form-label').textContent =
      isGitHub ? 'Sign in with GitHub' : 'Sign in with Bitbucket';
    document.getElementById('auth-gate-token-label').textContent =
      isGitHub ? 'Personal Access Token' : 'App Password';
    document.getElementById('auth-gate-username').placeholder =
      isGitHub ? 'GitHub username' : 'Bitbucket username';
    document.getElementById('auth-gate-token').placeholder =
      isGitHub ? 'ghp_…' : 'App password';
    document.getElementById('auth-gate-pick').style.display = 'none';
    document.getElementById('auth-gate-form').style.display = '';
    document.getElementById('auth-gate-username').focus();
  },

  gateBack() {
    document.getElementById('auth-gate-pick').style.display = '';
    document.getElementById('auth-gate-form').style.display = 'none';
  },

  async gateSave() {
    const username = document.getElementById('auth-gate-username').value.trim();
    const token = document.getElementById('auth-gate-token').value.trim();
    if (!username || !token) { showToast('Username and token are required', 'error'); return; }
    const btn = document.getElementById('auth-gate-signin-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }
    try {
      await window.git.storeAuth({ provider: _gateProvider, username, token });
      State.auth = { provider: _gateProvider, username };
      applyAuthToUI();
      showToast(`Signed in as ${username}`, 'success');
      App.hideAuthGate();
      const lastRepo = await window.git.getLastRepo();
      if (lastRepo) App.openRepo(lastRepo);
    } catch (err) {
      showToast('Sign in failed: ' + err.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Sign In'; }
    }
  },

  // ── Auth Settings ──────────────────────────────────────────────────────────

  showAuthForm() {
    document.getElementById('auth-form').style.display = '';
    document.getElementById('auth-username').value = State.auth?.username || '';
    document.getElementById('auth-token').value = '';
    document.getElementById('auth-token').placeholder = 'enter token…';
  },

  cancelAuthForm() {
    document.getElementById('auth-form').style.display = 'none';
  },

  switchAuthTab(provider) {
    document.querySelectorAll('.auth-tab').forEach(el =>
      el.classList.toggle('active', el.id === `auth-tab-${provider}`)
    );
    document.getElementById('auth-tab-github').dataset.provider = 'github';
    document.getElementById('auth-tab-bitbucket').dataset.provider = 'bitbucket';
    const isBB = provider === 'bitbucket';
    document.getElementById('auth-token-label').textContent = isBB ? 'App Password' : 'Personal Access Token';
    document.getElementById('auth-token').placeholder = isBB ? 'your-app-password' : 'ghp_xxxxxxxxxxxx';
    document.getElementById('auth-token-hint').innerHTML = isBB
      ? 'Bitbucket: Settings → App passwords → Create app password (needs <code>Repositories: Read/Write</code>)'
      : 'GitHub: Settings → Developer settings → Personal access tokens (needs <code>repo</code> scope)';
    document.getElementById('auth-tab-github').classList.toggle('active', !isBB);
    document.getElementById('auth-tab-bitbucket').classList.toggle('active', isBB);
  },

  async saveAuth() {
    const provider = document.getElementById('auth-tab-bitbucket').classList.contains('active') ? 'bitbucket' : 'github';
    const username = document.getElementById('auth-username').value.trim();
    const token = document.getElementById('auth-token').value.trim();
    if (!username || !token) { showToast('Username and token are required', 'error'); return; }
    await window.git.storeAuth({ provider, username, token });
    State.auth = { provider, username };
    applyAuthToUI();
    showToast(`Connected as ${username} on ${provider === 'bitbucket' ? 'Bitbucket' : 'GitHub'}`, 'success');
  },

  async clearAuth() {
    await window.git.clearAuth();
    State.auth = null;
    State.authGatePassed = false;
    applyAuthToUI();
    showToast('Signed out', 'success');
    App.closeModal('modal-settings');
    App.showAuthGate();
  },

  async saveGithubOAuthConfig() {
    const clientId = document.getElementById('github-client-id-input').value.trim();
    const clientSecret = document.getElementById('github-client-secret-input').value.trim();
    if (!clientId) { showToast('Client ID is required', 'error'); return; }
    const existing = await window.git.getGithubOAuthConfig();
    if (!clientSecret && !existing.hasSecret) {
      showToast('Client Secret is required for first-time setup', 'error');
      return;
    }
    await window.git.setGithubOAuthConfig({ clientId, clientSecret });
    document.getElementById('github-client-secret-input').value = '';
    await App.loadGithubOAuthConfigToUI();
    showToast('GitHub OAuth App saved', 'success');
  },

  async loadGithubOAuthConfigToUI() {
    const config = await window.git.getGithubOAuthConfig();
    const statusEl = document.getElementById('github-oauth-config-status');
    if (!statusEl) return;
    if (config.clientId) {
      statusEl.innerHTML = `<div class="auth-creds-row auth-creds-ok" style="margin-bottom:10px">
        <span class="auth-creds-icon">✓</span>
        <div class="auth-creds-text"><span>OAuth App configured</span><small>Client ID: ${escHtml(config.clientId)}</small></div>
      </div>`;
      document.getElementById('github-client-id-input').value = config.clientId;
    } else {
      statusEl.innerHTML = '';
    }
  },

  async saveGitConfig() {
    const name  = document.getElementById('git-config-name').value.trim();
    const email = document.getElementById('git-config-email').value.trim();
    if (!name || !email) { showToast('Name and email are both required', 'error'); return; }
    const r = await window.git.setGitConfig({ name, email });
    if (!r.success) { showToast(r.error, 'error'); return; }
    State.gitUser = { name, email };
    // Refresh commit form avatar + name display
    document.getElementById('user-name-display').textContent = name;
    document.getElementById('user-avatar').textContent = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    applyAuthToUI();
    showToast('Git identity saved', 'success');
  },

  // ── Commit Context Menu ───────────────────────────────────────────────────

  showCommitContextMenu(event, hash) {
    event.preventDefault();
    event.stopPropagation();
    document.getElementById('ctx-commit-undo').dataset.hash = hash;
    const menu = document.getElementById('commit-ctx-menu');
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.style.display = '';
    requestAnimationFrame(() => {
      const rect = menu.getBoundingClientRect();
      if (rect.right > window.innerWidth)  menu.style.left = (event.clientX - rect.width) + 'px';
      if (rect.bottom > window.innerHeight) menu.style.top = (event.clientY - rect.height) + 'px';
    });
  },

  closeCommitContextMenu() {
    const menu = document.getElementById('commit-ctx-menu');
    if (menu) menu.style.display = 'none';
  },

  async undoCommit() {
    App.closeCommitContextMenu();
    const r = await window.git.undoCommit();
    if (!r.success) { showToast(r.error, 'error'); return; }

    // Split message into summary + description, strip our own trailer
    const lines = r.message.trim().split('\n');
    const summary = lines[0] || '';
    const bodyLines = lines.slice(1);
    const firstContent = bodyLines.findIndex(l => l.trim() !== '');
    const bodyRaw = firstContent >= 0 ? bodyLines.slice(firstContent).join('\n') : '';
    const desc = bodyRaw.split('\n').filter(l => !l.startsWith('Committed-via:')).join('\n').trim();

    // Restore commit message to the form
    const summaryEl = document.getElementById('commit-summary');
    const descEl = document.getElementById('commit-description');
    if (summaryEl) summaryEl.value = summary;
    if (descEl) descEl.value = desc;
    App.updateCommitBtn();

    App.renderStatus(r.status);
    App.renderHistory(r.log);
    App.switchTab('changes');
    showToast('Commit undone — changes restored to staging', 'success');
  },

  // ── Remotes ───────────────────────────────────────────────────────────────

  showAddRemoteModal(andPush = false) {
    const btn = document.getElementById('btn-save-remote');
    btn.dataset.andPush = andPush ? '1' : '';

    // Reset status
    const statusEl = document.getElementById('remote-modal-status');
    statusEl.textContent = '';
    statusEl.className = 'status-msg';

    const hasGithub = State.auth?.provider === 'github';
    const hasBitbucket = State.auth?.provider === 'bitbucket';
    const tabs = document.getElementById('remote-mode-tabs');

    if (hasGithub || hasBitbucket) {
      // Show both tabs; default to "create"
      tabs.style.display = '';
      App.switchRemoteTab('create');

      // Provider badge
      const icon = hasGithub ? '🐙' : '🪣';
      const label = hasGithub
        ? `Signed in as ${State.auth.username} · GitHub`
        : `Signed in as ${State.auth.username} · Bitbucket`;
      document.getElementById('remote-provider-icon').textContent = icon;
      document.getElementById('remote-provider-label').textContent = label;

      // Pre-fill name from current repo folder
      document.getElementById('new-repo-name-input').value = State.repoName || '';
      document.getElementById('new-repo-desc-input').value = '';
      document.querySelector('input[name="new-repo-vis"][value="public"]').checked = true;

      if (hasBitbucket) {
        // Bitbucket creation not yet implemented — default to connect tab with a note
        App.switchRemoteTab('connect');
        statusEl.textContent = 'Bitbucket repo creation coming soon — enter the URL manually for now.';
        statusEl.className = 'status-msg';
      }
    } else {
      // Not authenticated — only show "connect existing"
      tabs.style.display = 'none';
      App.switchRemoteTab('connect');
      document.getElementById('remote-modal-title').textContent = 'Add Remote';
    }

    // Reset connect fields
    document.getElementById('remote-url-input').value = '';
    document.getElementById('remote-name-input').value = 'origin';

    showModal('modal-add-remote');
    setTimeout(() => {
      const focus = hasGithub
        ? document.getElementById('new-repo-name-input')
        : document.getElementById('remote-url-input');
      focus?.focus();
      focus?.select();
    }, 100);
  },

  switchRemoteTab(tab) {
    const isCreate = tab === 'create';
    document.getElementById('remote-tab-create')?.classList.toggle('active', isCreate);
    document.getElementById('remote-tab-connect')?.classList.toggle('active', !isCreate);
    document.getElementById('remote-pane-create').style.display = isCreate ? '' : 'none';
    document.getElementById('remote-pane-connect').style.display = isCreate ? 'none' : '';
    const btn = document.getElementById('btn-save-remote');
    const andPush = !!btn.dataset.andPush;
    document.getElementById('remote-modal-title').textContent = isCreate ? 'Publish Repository' : 'Add Remote';
    btn.textContent = isCreate
      ? (andPush ? 'Create & Push' : 'Create Repository')
      : (andPush ? 'Save & Push' : 'Save Remote');
    btn.dataset.remoteTab = tab;
  },

  async saveRemote() {
    const btn = document.getElementById('btn-save-remote');
    const andPush = !!btn.dataset.andPush;
    const tab = btn.dataset.remoteTab || 'connect';
    const statusEl = document.getElementById('remote-modal-status');

    if (tab === 'create') {
      await App._createAndConnectRepo(andPush);
    } else {
      await App._connectExistingRemote(andPush);
    }
  },

  async _createAndConnectRepo(andPush) {
    const name = document.getElementById('new-repo-name-input').value.trim();
    const description = document.getElementById('new-repo-desc-input').value.trim();
    const isPrivate = document.querySelector('input[name="new-repo-vis"]:checked')?.value === 'private';
    const statusEl = document.getElementById('remote-modal-status');
    const btn = document.getElementById('btn-save-remote');

    if (!name) { showToast('Repository name is required', 'error'); return; }

    btn.disabled = true;
    statusEl.textContent = 'Creating repository on GitHub…';
    statusEl.className = 'status-msg loading';

    const ghResult = await window.git.createGithubRepo({ name, description, isPrivate });
    if (!ghResult.success) {
      statusEl.textContent = ghResult.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false;
      return;
    }

    statusEl.textContent = 'Connecting remote…';
    const remoteResult = await window.git.addRemote({ name: 'origin', url: ghResult.cloneUrl });
    if (!remoteResult.success) {
      statusEl.textContent = remoteResult.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false;
      return;
    }

    State.remotes = remoteResult.remotes;
    closeModal('modal-add-remote');
    btn.disabled = false;
    showToast(`Created ${name} on GitHub`, 'success');

    if (andPush) App.push();
  },

  async _connectExistingRemote(andPush) {
    const url = document.getElementById('remote-url-input').value.trim();
    const name = document.getElementById('remote-name-input').value.trim() || 'origin';
    const statusEl = document.getElementById('remote-modal-status');
    const btn = document.getElementById('btn-save-remote');

    if (!url) { showToast('Remote URL is required', 'error'); return; }

    btn.disabled = true;
    statusEl.textContent = 'Saving remote…';
    statusEl.className = 'status-msg loading';

    const r = await window.git.addRemote({ name, url });
    if (!r.success) {
      statusEl.textContent = r.error;
      statusEl.className = 'status-msg error';
      btn.disabled = false;
      return;
    }

    State.remotes = r.remotes;
    closeModal('modal-add-remote');
    btn.disabled = false;
    showToast(`Remote "${name}" saved`, 'success');

    if (andPush) App.push();
  },

  // ── Misc ──────────────────────────────────────────────────────────────────

  openInEditor: () => window.git.openInEditor(),
  closeModal: (id) => closeModal(id),
  closePopups: () => { closeEl('repo-menu'); closeEl('branch-menu'); },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Maps file extension → highlight.js language id
function detectDiffLanguage(raw) {
  const m = raw.match(/^diff --git a\/(.+?) b\//m);
  if (!m) return null;
  const ext = m[1].split('.').pop().toLowerCase();
  return {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    html: 'xml', htm: 'xml', vue: 'xml', svg: 'xml', xml: 'xml',
    css: 'css',
    scss: 'scss', sass: 'scss',
    cs: 'csharp', csx: 'csharp',
    sql: 'sql',
    json: 'json', jsonc: 'json',
    md: 'markdown',
    py: 'python',
    rb: 'ruby',
    java: 'java',
    go: 'go',
    rs: 'rust',
    sh: 'bash', bash: 'bash', zsh: 'bash',
    yaml: 'yaml', yml: 'yaml',
    php: 'php',
    cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
    c: 'c',
    kt: 'kotlin',
    swift: 'swift',
    ps1: 'powershell',
  }[ext] || null;
}

// Highlight a single line of code; returns HTML string or null if no lang/hljs
function hlLine(code, lang) {
  if (!lang || !window.git.highlight) return null;
  return window.git.highlight(code, lang);
}

// Character-level diff helpers — find the changed region between two strings
// and wrap only that region in a highlight span.
function getCharBounds(oldText, newText) {
  const minLen = Math.min(oldText.length, newText.length);
  let pre = 0;
  while (pre < minLen && oldText[pre] === newText[pre]) pre++;
  let oldEnd = oldText.length, newEnd = newText.length;
  while (oldEnd > pre && newEnd > pre && oldText[oldEnd - 1] === newText[newEnd - 1]) { oldEnd--; newEnd--; }
  return { pre, oldEnd, newEnd };
}

function charDiffAdd(oldText, newText) {
  const { pre, newEnd } = getCharBounds(oldText, newText);
  if (pre === newEnd) return escHtml(newText); // no visible change
  return escHtml(newText.slice(0, pre))
    + `<span class="diff-inline-add">${escHtml(newText.slice(pre, newEnd))}</span>`
    + escHtml(newText.slice(newEnd));
}

function charDiffDel(oldText, newText) {
  const { pre, oldEnd } = getCharBounds(oldText, newText);
  if (pre === oldEnd) return escHtml(oldText);
  return escHtml(oldText.slice(0, pre))
    + `<span class="diff-inline-del">${escHtml(oldText.slice(pre, oldEnd))}</span>`
    + escHtml(oldText.slice(oldEnd));
}

function setAvatarEl(el, avatarUrl, fallbackInitials) {
  if (!el) return;
  el.textContent = '';
  el.style.overflow = 'hidden';
  if (avatarUrl) {
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
    img.addEventListener('error', () => {
      el.innerHTML = '';
      el.textContent = fallbackInitials;
    });
    el.appendChild(img);
  } else {
    el.style.overflow = '';
    el.textContent = fallbackInitials;
  }
}

function showModal(id) { document.getElementById(id).style.display = 'flex'; }
function closeModal(id) { document.getElementById(id).style.display = 'none'; }
function closeEl(id) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }

function setBtnLoading(id, loading, icon, label) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.disabled = loading;
  btn.classList.toggle('loading', loading);
  if (loading) {
    btn.innerHTML = `<span class="btn-spinner"></span><span class="btn-label"> ${label}…</span>`;
  } else {
    btn.innerHTML = `<span class="btn-icon">${icon}</span><span class="btn-label"> ${label}</span>`;
  }
}

async function copyToClipboard(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
  const toast = document.getElementById('toast');
  // Show brief "Copied" feedback without overwriting a real message for long
  const prev = { cls: toast.className, html: toast.innerHTML, msg: toast.dataset.msg };
  toast.dataset.msg = '';
  toast.innerHTML = '<span class="toast-msg">Copied!</span>';
  toast.className = 'toast visible success';
  clearTimeout(State.toastTimer);
  State.toastTimer = setTimeout(() => {
    // Restore previous toast if it was a real message, else just hide
    if (prev.msg) {
      toast.innerHTML = prev.html;
      toast.dataset.msg = prev.msg;
      toast.className = prev.cls;
      State.toastTimer = setTimeout(() => { toast.className = 'toast'; }, 2000);
    } else {
      toast.className = 'toast';
    }
  }, 900);
}

function showToast(msg, type = '') {
  const toast = document.getElementById('toast');
  toast.dataset.msg = msg;
  toast.innerHTML = `<span class="toast-msg">${escHtml(msg)}</span>`
    + `<button class="toast-copy-btn" title="Copy" onclick="copyToClipboard(document.getElementById('toast').dataset.msg)">⧉</button>`;
  toast.className = 'toast visible' + (type ? ` ${type}` : '');
  clearTimeout(State.toastTimer);
  State.toastTimer = setTimeout(() => { toast.className = 'toast'; }, 3000);
}

function setStatus(msg, type = '') {
  const el = document.getElementById('statusbar-msg');
  el.dataset.msg = msg || '';
  if (msg) {
    el.innerHTML = `<span>${escHtml(msg)}</span>`
      + `<button class="statusbar-copy-btn" title="Copy" onclick="copyToClipboard(document.getElementById('statusbar-msg').dataset.msg)">⧉</button>`;
  } else {
    el.innerHTML = '';
  }
  el.className = `statusbar-msg ${type}`;
}

// Fallback polling every 10s (watcher handles most cases; this catches edge cases)
setInterval(async () => {
  if (State.repoPath && State.activeTab === 'changes') {
    await App.refreshStatus();
  }
}, 10000);
