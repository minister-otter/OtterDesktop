const { contextBridge, ipcRenderer } = require('electron');

let hljs = null;
try { hljs = require('highlight.js'); } catch (e) { console.error('[preload] highlight.js failed to load:', e.message); }

contextBridge.exposeInMainWorld('git', {
  // Window controls
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),

  // Repo management
  openRepo: (path) => ipcRenderer.invoke('open-repo', path),
  cloneRepo: (opts) => ipcRenderer.invoke('clone-repo', opts),
  getRecentRepos: () => ipcRenderer.invoke('get-recent-repos'),
  getLastRepo: () => ipcRenderer.invoke('get-last-repo'),
  openInExplorer: () => ipcRenderer.invoke('open-in-explorer'),
  openInEditor: () => ipcRenderer.invoke('open-in-editor'),
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),

  // Status & diff
  getStatus: () => ipcRenderer.invoke('get-status'),
  getDiff: (opts) => ipcRenderer.invoke('get-diff', opts),

  // Staging
  stageFile: (path) => ipcRenderer.invoke('stage-file', path),
  stageAll: () => ipcRenderer.invoke('stage-all'),
  unstageFile: (path) => ipcRenderer.invoke('unstage-file', path),
  discardFile: (path) => ipcRenderer.invoke('discard-file', path),
  revertFile: (opts) => ipcRenderer.invoke('revert-file', opts),

  // Commits
  commit: (opts) => ipcRenderer.invoke('commit', opts),
  amendCommit: (opts) => ipcRenderer.invoke('amend-commit', opts),
  revertCommit: (hash) => ipcRenderer.invoke('revert-commit', hash),
  undoCommit: () => ipcRenderer.invoke('undo-commit'),

  // Remote ops
  push: (opts) => ipcRenderer.invoke('push', opts),
  pull: (opts) => ipcRenderer.invoke('pull', opts),
  fetch: (opts) => ipcRenderer.invoke('fetch', opts),
  addRemote: (opts) => ipcRenderer.invoke('add-remote', opts),
  getRemotes: () => ipcRenderer.invoke('get-remotes'),

  // Branches
  getBranches: () => ipcRenderer.invoke('get-branches'),
  createBranch: (opts) => ipcRenderer.invoke('create-branch', opts),
  switchBranch: (name) => ipcRenderer.invoke('switch-branch', name),
  deleteBranch: (opts) => ipcRenderer.invoke('delete-branch', opts),
  mergeBranch: (opts) => ipcRenderer.invoke('merge-branch', opts),

  // Stash
  stashSave: (opts) => ipcRenderer.invoke('stash-save', opts),
  stashPop: (opts) => ipcRenderer.invoke('stash-pop', opts),
  stashDrop: (opts) => ipcRenderer.invoke('stash-drop', opts),
  getStashList: () => ipcRenderer.invoke('get-stash-list'),

  // History
  getLog: (opts) => ipcRenderer.invoke('get-log', opts),
  getCommitDiff: (hash) => ipcRenderer.invoke('get-commit-diff', hash),
  getCommitFiles: (hash) => ipcRenderer.invoke('get-commit-files', hash),
  getCommitFileDiff: (opts) => ipcRenderer.invoke('get-commit-file-diff', opts),

  // Conflicts
  getConflicts: () => ipcRenderer.invoke('get-conflicts'),
  resolveConflict: (opts) => ipcRenderer.invoke('resolve-conflict', opts),

  // Tags
  getTags: () => ipcRenderer.invoke('get-tags'),
  createTag: (opts) => ipcRenderer.invoke('create-tag', opts),

  // Config
  getGitConfig: () => ipcRenderer.invoke('get-git-config'),
  setGitConfig: (opts) => ipcRenderer.invoke('set-git-config', opts),

  // App settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', { key, value }),

  // Auth (token-based)
  storeAuth: (opts) => ipcRenderer.invoke('store-auth', opts),
  getAuth: () => ipcRenderer.invoke('get-auth'),
  clearAuth: () => ipcRenderer.invoke('clear-auth'),

  // Auth (GitHub OAuth via browser)
  githubOAuthStart: () => ipcRenderer.invoke('github-oauth-start'),
  githubOAuthCancel: () => ipcRenderer.invoke('github-oauth-cancel'),
  getGithubOAuthConfig: () => ipcRenderer.invoke('get-github-oauth-config'),
  setGithubOAuthConfig: (opts) => ipcRenderer.invoke('set-github-oauth-config', opts),

  // Init / publish / remove
  initRepo: (opts) => ipcRenderer.invoke('init-repo', opts),
  createGithubRepo: (opts) => ipcRenderer.invoke('create-github-repo', opts),
  publishRepo: (opts) => ipcRenderer.invoke('publish-repo', opts),
  detectProjectType: (opts) => ipcRenderer.invoke('detect-project-type', opts),
  removeRepo: (opts) => ipcRenderer.invoke('remove-repo', opts),

  // Shell
  openExternal: (url) => ipcRenderer.send('open-external', url),

  // Syntax highlighting (runs synchronously in preload Node context)
  highlight: (code, lang) => {
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch { return null; }
  },

  // Events
  on: (channel, callback) => {
    const allowed = [
      'menu-clone', 'menu-open', 'menu-push', 'menu-pull', 'menu-fetch',
      'menu-new-branch', 'clone-progress', 'status-changed', 'github-oauth-result'
    ];
    if (allowed.includes(channel)) ipcRenderer.on(channel, callback);
  }
});
