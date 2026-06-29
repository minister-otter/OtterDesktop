const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Menu,
} = require("electron");
const path = require("path");
const simpleGit = require("simple-git");
const fs = require("fs");
const os = require("os");
const http = require("http");
const https = require("https");

// Hot-reload in dev mode: renderer reload on CSS/HTML/JS changes; full restart on main.js changes
if (process.argv.includes("--dev")) {
  require("electron-reload")(path.join(__dirname, ".."), {
    electron: process.execPath,
    hardResetMethod: "exit",
  });
}

let mainWindow;
let currentGit = null;
let currentRepoPath = null;
let watcher = null;

// ─── Window Setup ──────────────────────────────────────────────────────────────

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: "#24292e",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
    titleBarStyle: "hidden",
    icon: path.join(__dirname, "../../assets/icon.png"),
  });

  mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));

  const template = [
    {
      label: "File",
      submenu: [
        {
          label: "Clone Repository...",
          accelerator: "CmdOrCtrl+Shift+O",
          click: () => mainWindow.webContents.send("menu-clone"),
        },
        {
          label: "Open Repository...",
          accelerator: "CmdOrCtrl+O",
          click: () => mainWindow.webContents.send("menu-open"),
        },
        { type: "separator" },
        { label: "Quit", accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
      ],
    },
    {
      label: "Repository",
      submenu: [
        {
          label: "Push",
          accelerator: "CmdOrCtrl+P",
          click: () => mainWindow.webContents.send("menu-push"),
        },
        {
          label: "Pull",
          accelerator: "CmdOrCtrl+Shift+P",
          click: () => mainWindow.webContents.send("menu-pull"),
        },
        {
          label: "Fetch",
          accelerator: "CmdOrCtrl+Shift+F",
          click: () => mainWindow.webContents.send("menu-fetch"),
        },
      ],
    },
    {
      label: "Branch",
      submenu: [
        {
          label: "New Branch...",
          accelerator: "CmdOrCtrl+Shift+N",
          click: () => mainWindow.webContents.send("menu-new-branch"),
        },
      ],
    },
    {
      label: "View",
      submenu: [{ role: "toggleDevTools" }, { role: "reload" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ─── Helpers ───────────────────────────────────────────────────────────────────

function sanitize(v) {
  return JSON.parse(JSON.stringify(v));
}

function getGit(repoPath) {
  const p = repoPath || currentRepoPath;
  if (!p) throw new Error("No repository open");
  return simpleGit(p);
}

function send(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send(channel, data);
}

// ─── File Watcher (live status) ────────────────────────────────────────────────

function startWatcher(repoPath) {
  if (watcher) {
    try {
      watcher.close();
    } catch {}
    watcher = null;
  }
  let debounceTimer = null;
  try {
    watcher = fs.watch(repoPath, { recursive: true }, (event, filename) => {
      if (!filename) return;
      const norm = filename.replace(/\\/g, "/");
      if (norm.startsWith(".git/") || norm === ".git") return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        try {
          const git = getGit();
          const status = await git.status();
          send("status-changed", sanitize({ status }));
        } catch {}
      }, 400);
    });
    watcher.on("error", () => {
      watcher = null;
    });
  } catch {}
}

// ─── Window Controls ───────────────────────────────────────────────────────────

ipcMain.on("window-minimize", () => mainWindow.minimize());
ipcMain.on("window-maximize", () =>
  mainWindow.isMaximized() ? mainWindow.restore() : mainWindow.maximize(),
);
ipcMain.on("window-close", () => mainWindow.close());

// ─── Recent Repos Storage ──────────────────────────────────────────────────────

const PREFS_PATH = path.join(os.homedir(), ".otterdesktop-prefs.json");

function loadPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_PATH, "utf8"));
  } catch {
    return { recentRepos: [] };
  }
}

function savePrefs(prefs) {
  fs.writeFileSync(PREFS_PATH, JSON.stringify(prefs, null, 2));
}

function addRecentRepo(repoPath, name) {
  const prefs = loadPrefs();
  prefs.recentRepos = prefs.recentRepos.filter((r) => r.path !== repoPath);
  prefs.recentRepos.unshift({
    path: repoPath,
    name: name || path.basename(repoPath),
  });
  prefs.recentRepos = prefs.recentRepos.slice(0, 20);
  prefs.lastRepo = repoPath;
  savePrefs(prefs);
}

ipcMain.handle("get-recent-repos", () => loadPrefs().recentRepos);
ipcMain.handle("get-last-repo", () => {
  const prefs = loadPrefs();
  const p = prefs.lastRepo;
  if (p && fs.existsSync(p)) return p;
  return null;
});

ipcMain.handle("get-settings", () => {
  const prefs = loadPrefs();
  return prefs.settings || {};
});

ipcMain.handle("set-setting", (event, { key, value }) => {
  const prefs = loadPrefs();
  if (!prefs.settings) prefs.settings = {};
  prefs.settings[key] = value;
  savePrefs(prefs);
  return true;
});

// ─── Auth ──────────────────────────────────────────────────────────────────────

function getAuthHeader() {
  const prefs = loadPrefs();
  if (!prefs.auth?.username || !prefs.auth?.token) return null;
  return Buffer.from(`${prefs.auth.username}:${prefs.auth.token}`).toString(
    "base64",
  );
}

ipcMain.handle("store-auth", (event, { provider, username, token }) => {
  const prefs = loadPrefs();
  prefs.auth = { provider, username, token };
  savePrefs(prefs);
  return true;
});

ipcMain.handle("get-auth", () => {
  const prefs = loadPrefs();
  if (!prefs.auth) return null;
  return {
    provider: prefs.auth.provider,
    username: prefs.auth.username,
    name: prefs.auth.name || "",
    email: prefs.auth.email || "",
    avatarUrl: prefs.auth.avatarUrl || "",
  };
});

ipcMain.handle("clear-auth", () => {
  const prefs = loadPrefs();
  delete prefs.auth;
  savePrefs(prefs);
  return true;
});

// ─── GitHub OAuth (Web Flow via local redirect server) ─────────────────────────

function httpsPost(hostname, urlPath, body) {
  return new Promise((resolve, reject) => {
    const postData = new URLSearchParams(body).toString();
    const req = https.request(
      {
        hostname,
        path: urlPath,
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": "OtterDesktop/1.0",
        },
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({});
          }
        });
      },
    );
    req.on("error", reject);
    req.write(postData);
    req.end();
  });
}

function httpsPostJson(hostname, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const jsonData = JSON.stringify(body);
    const req = https.request(
      {
        hostname,
        path: urlPath,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "OtterDesktop/1.0",
          "Content-Length": Buffer.byteLength(jsonData),
          ...extraHeaders,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve({});
          }
        });
      },
    );
    req.on("error", reject);
    req.write(jsonData);
    req.end();
  });
}

function httpsGet(hostname, urlPath, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    https
      .get(
        {
          hostname,
          path: urlPath,
          headers: {
            Accept: "application/json",
            "User-Agent": "OtterDesktop/1.0",
            ...extraHeaders,
          },
        },
        (res) => {
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => {
            try {
              resolve(JSON.parse(data));
            } catch {
              resolve({});
            }
          });
        },
      )
      .on("error", reject);
  });
}

let _oauthServer = null;
let _oauthTimeout = null;

function closeOAuthServer() {
  if (_oauthTimeout) {
    clearTimeout(_oauthTimeout);
    _oauthTimeout = null;
  }
  if (_oauthServer) {
    try {
      _oauthServer.close();
    } catch {}
    _oauthServer = null;
  }
}

ipcMain.handle("github-oauth-start", async () => {
  const prefs = loadPrefs();
  const clientId = prefs.githubClientId;
  const clientSecret = prefs.githubClientSecret;
  if (!clientId || !clientSecret)
    return { success: false, error: "not-configured" };

  closeOAuthServer();

  const port = await new Promise((res) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => res(p));
    });
  });

  const redirectUri = `http://localhost:${port}/callback`;
  const authUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent("repo read:user user:email")}`;

  const successHtml =
    '<html><body style="font-family:sans-serif;text-align:center;padding-top:80px;background:#0d1117;color:#e6edf3"><h2 style="color:#3fb950">&#x2713; Authorization successful!</h2><p>You can close this tab and return to Otter Desktop.</p></body></html>';
  const failHtml =
    '<html><body style="font-family:sans-serif;text-align:center;padding-top:80px;background:#0d1117;color:#e6edf3"><h2 style="color:#f85149">Authorization failed</h2><p>You can close this tab.</p></body></html>';

  _oauthServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname !== "/callback") {
      res.end();
      return;
    }

    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    closeOAuthServer();

    if (error || !code) {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(failHtml);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
      send("github-oauth-result", {
        success: false,
        error: error || "No authorization code received",
      });
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(successHtml);

    try {
      const tokenData = await httpsPost(
        "github.com",
        "/login/oauth/access_token",
        {
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        },
      );

      if (!tokenData.access_token) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
        send("github-oauth-result", {
          success: false,
          error:
            tokenData.error_description ||
            tokenData.error ||
            "No token received",
        });
        return;
      }

      const userInfo = await httpsGet("api.github.com", "/user", {
        Authorization: `Bearer ${tokenData.access_token}`,
      });

      if (!userInfo.login) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
        send("github-oauth-result", {
          success: false,
          error: "Could not retrieve GitHub username",
        });
        return;
      }

      // Fetch primary email if not public on the profile
      let email = userInfo.email || "";
      if (!email) {
        try {
          const emails = await httpsGet("api.github.com", "/user/emails", {
            Authorization: `Bearer ${tokenData.access_token}`,
          });
          const primary = Array.isArray(emails)
            ? emails.find((e) => e.primary && e.verified)
            : null;
          email = primary ? primary.email : "";
        } catch {}
      }

      const displayName = userInfo.name || userInfo.login;
      const avatarUrl = userInfo.avatar_url || "";

      const freshPrefs = loadPrefs();
      freshPrefs.auth = {
        provider: "github",
        username: userInfo.login,
        name: displayName,
        email,
        avatarUrl,
        token: tokenData.access_token,
      };
      savePrefs(freshPrefs);

      // Auto-apply GitHub profile to git identity
      try {
        const git = simpleGit();
        if (displayName)
          await git.raw(["config", "--global", "user.name", displayName]);
        if (email) await git.raw(["config", "--global", "user.email", email]);
      } catch {}

      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
      send("github-oauth-result", {
        success: true,
        username: userInfo.login,
        name: displayName,
        email,
        avatarUrl,
      });
    } catch (err) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
      send("github-oauth-result", { success: false, error: err.message });
    }
  });

  await new Promise((res) => _oauthServer.listen(port, "127.0.0.1", res));
  shell.openExternal(authUrl);

  _oauthTimeout = setTimeout(closeOAuthServer, 10 * 60 * 1000);

  return { success: true, opened: true };
});

ipcMain.handle("github-oauth-cancel", () => {
  closeOAuthServer();
  return true;
});

ipcMain.handle("get-github-oauth-config", () => {
  const prefs = loadPrefs();
  return {
    clientId: prefs.githubClientId || "",
    hasSecret: !!prefs.githubClientSecret,
  };
});

ipcMain.handle(
  "set-github-oauth-config",
  (event, { clientId, clientSecret }) => {
    const prefs = loadPrefs();
    if (clientId) prefs.githubClientId = clientId;
    else delete prefs.githubClientId;
    if (clientSecret) prefs.githubClientSecret = clientSecret;
    else if (!clientId) delete prefs.githubClientSecret;
    savePrefs(prefs);
    return true;
  },
);

ipcMain.on("open-external", (event, url) => {
  shell.openExternal(url);
});

// ─── Open Repository ───────────────────────────────────────────────────────────

ipcMain.handle("open-repo", async (event, repoPath) => {
  try {
    const p =
      repoPath ||
      (
        await dialog.showOpenDialog(mainWindow, {
          title: "Open Repository",
          properties: ["openDirectory"],
        })
      ).filePaths[0];

    if (!p) return { success: false, error: "Cancelled" };

    if (!fs.existsSync(p))
      return { success: false, error: `Directory not found: ${p}` };

    const git = simpleGit(p);
    const isRepo = await git.checkIsRepo();
    if (!isRepo)
      return {
        success: false,
        notARepo: true,
        repoPath: p,
        error: "Not a Git repository",
      };

    currentRepoPath = p;
    currentGit = git;
    addRecentRepo(p);
    startWatcher(p);

    const status = await git.status();
    let branches = { all: [], current: "main" };
    let log = { all: [] };
    const remotes = await git.getRemotes(true);
    try {
      branches = await git.branchLocal();
    } catch {}
    try {
      log = await git.log({ maxCount: 50 });
    } catch {}

    return sanitize({
      success: true,
      repoPath: p,
      repoName: path.basename(p),
      status,
      branches: branches.all,
      currentBranch: branches.current || "main",
      log: log.all,
      remotes,
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Clone Repository ──────────────────────────────────────────────────────────

ipcMain.handle("clone-repo", async (event, { url, localPath }) => {
  try {
    const git = simpleGit();
    send("clone-progress", { message: "Starting clone..." });
    await git.clone(url, localPath, { "--progress": null });

    currentRepoPath = localPath;
    currentGit = simpleGit(localPath);
    addRecentRepo(localPath, path.basename(localPath));
    startWatcher(localPath);

    const status = await currentGit.status();
    let branches = { all: [], current: "main" };
    let log = { all: [] };
    try {
      branches = await currentGit.branchLocal();
    } catch {}
    try {
      log = await currentGit.log({ maxCount: 50 });
    } catch {}

    return sanitize({
      success: true,
      repoPath: localPath,
      repoName: path.basename(localPath),
      status,
      branches: branches.all,
      currentBranch: branches.current || "main",
      log: log.all,
      remotes: [{ name: "origin", refs: { fetch: url } }],
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Get Status ────────────────────────────────────────────────────────────────

ipcMain.handle("get-status", async () => {
  try {
    const git = getGit();
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Get Diff ──────────────────────────────────────────────────────────────────

ipcMain.handle("get-diff", async (event, { filePath, staged }) => {
  try {
    const git = getGit();
    let diff;
    if (staged) {
      diff = await git.diff(["--cached", "--", filePath]);
    } else {
      diff = await git.diff(["--", filePath]);
    }
    if (!diff) {
      try {
        const content = fs.readFileSync(
          path.join(currentRepoPath, filePath),
          "utf8",
        );
        diff = content
          .split("\n")
          .map((l) => `+${l}`)
          .join("\n");
      } catch {
        diff = "(binary or unreadable file)";
      }
    }
    return { success: true, diff };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Stage / Unstage ───────────────────────────────────────────────────────────

ipcMain.handle("stage-file", async (event, filePath) => {
  try {
    const git = getGit();
    await git.add(filePath);
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("stage-all", async () => {
  try {
    const git = getGit();
    await git.add("-A");
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("unstage-file", async (event, filePath) => {
  try {
    const git = getGit();
    await git.reset(["HEAD", "--", filePath]);
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("discard-file", async (event, filePath) => {
  try {
    const git = getGit();
    await git.checkout(["--", filePath]);
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// revert-file: handles staged, unstaged, and new (untracked) files
ipcMain.handle("revert-file", async (event, { filePath, type }) => {
  try {
    const git = getGit();
    if (type === "A") {
      // Untracked new file — delete it from disk
      const fullPath = path.join(currentRepoPath, filePath);
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } else {
      // Tracked file — unstage first (no-op if not staged), then restore to HEAD
      try {
        await git.raw(["reset", "HEAD", "--", filePath]);
      } catch {}
      await git.raw(["checkout", "HEAD", "--", filePath]);
    }
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Commit ────────────────────────────────────────────────────────────────────

ipcMain.handle("commit", async (event, { message, description, trailer }) => {
  try {
    const git = getGit();
    let fullMessage = description ? `${message}\n\n${description}` : message;
    if (trailer) fullMessage += `\n\n${trailer}`;
    await git.commit(fullMessage);
    const status = await git.status();
    const log = await git.log({ maxCount: 50 });
    return sanitize({ success: true, status, log: log.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Push / Pull / Fetch ───────────────────────────────────────────────────────

ipcMain.handle("get-remotes", async () => {
  try {
    const git = getGit();
    const remotes = await git.getRemotes(true);
    return sanitize({ success: true, remotes });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("add-remote", async (event, { name, url }) => {
  try {
    const git = getGit();
    const existing = await git.getRemotes();
    const remoteName = name || "origin";
    if (existing.some((r) => r.name === remoteName)) {
      await git.remote(["set-url", remoteName, url]);
    } else {
      await git.addRemote(remoteName, url);
    }
    const remotes = await git.getRemotes(true);
    return sanitize({ success: true, remotes });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("push", async (event, { remote, branch, force }) => {
  try {
    const git = getGit();
    const remotes = await git.getRemotes();
    const r = remote || "origin";
    if (remotes.length === 0 || !remotes.some((rem) => rem.name === r)) {
      return { success: false, noRemote: true, error: `No remote named "${r}" configured.` };
    }
    const authHeader = getAuthHeader();
    if (authHeader) {
      const args = [
        "-c",
        `http.extraHeader=Authorization: Basic ${authHeader}`,
        "push",
        r,
        branch,
      ];
      if (force) args.push("--force-with-lease");
      await git.raw(args);
    } else {
      await git.push(r, branch, force ? ["--force-with-lease"] : []);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("pull", async (event, { remote, branch }) => {
  try {
    const git = getGit();
    const authHeader = getAuthHeader();
    const r = remote || "origin";
    let result;
    if (authHeader) {
      const args = [
        "-c",
        `http.extraHeader=Authorization: Basic ${authHeader}`,
        "pull",
        "--no-edit",
        r,
      ];
      if (branch) args.push(branch);
      result = await git.raw(args);
    } else {
      result = await git.pull(r, branch);
    }
    const status = await git.status();
    const log = await git.log({ maxCount: 50 });
    return sanitize({ success: true, result, status, log: log.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("fetch", async (event, { remote, prune }) => {
  try {
    const git = getGit();
    const authHeader = getAuthHeader();
    const r = remote || "origin";
    if (authHeader) {
      const args = [
        "-c",
        `http.extraHeader=Authorization: Basic ${authHeader}`,
        "fetch",
        r,
      ];
      if (prune) args.push("--prune");
      await git.raw(args);
    } else {
      await git.fetch(r, prune ? ["--prune"] : []);
    }
    const branches = await git.branch(["-a"]);
    return sanitize({ success: true, branches: branches.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Branches ──────────────────────────────────────────────────────────────────

ipcMain.handle("get-branches", async () => {
  try {
    const git = getGit();
    const local = await git.branchLocal();
    const all = await git.branch(["-a"]);
    return sanitize({
      success: true,
      local: local.all,
      all: all.all,
      current: local.current,
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("create-branch", async (event, { name, from }) => {
  try {
    const git = getGit();
    await git.checkoutBranch(name, from || "HEAD");
    const branches = await git.branchLocal();
    const status = await git.status();
    return sanitize({
      success: true,
      branches: branches.all,
      currentBranch: branches.current,
      status,
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("switch-branch", async (event, branchName) => {
  try {
    const git = getGit();
    await git.checkout(branchName);
    const status = await git.status();
    let log = { all: [] };
    let branches = { all: [], current: branchName };
    try {
      log = await git.log({ maxCount: 50 });
    } catch {}
    try {
      branches = await git.branchLocal();
    } catch {}
    return sanitize({
      success: true,
      status,
      log: log.all,
      currentBranch: branches.current,
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("delete-branch", async (event, { name, force }) => {
  try {
    const git = getGit();
    await git.deleteLocalBranch(name, force || false);
    const branches = await git.branchLocal();
    return sanitize({ success: true, branches: branches.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("merge-branch", async (event, { branch, noFF }) => {
  try {
    const git = getGit();
    const opts = noFF ? ["--no-ff"] : [];
    await git.merge([branch, ...opts]);
    const status = await git.status();
    const log = await git.log({ maxCount: 50 });
    return sanitize({ success: true, status, log: log.all });
  } catch (err) {
    if (err.message.includes("CONFLICT")) {
      const status = await getGit().status();
      return sanitize({
        success: false,
        conflict: true,
        status,
        error: err.message,
      });
    }
    return { success: false, error: err.message };
  }
});

// ─── Stash ─────────────────────────────────────────────────────────────────────

ipcMain.handle("stash-save", async (event, { message }) => {
  try {
    const git = getGit();
    const opts = message ? ["push", "-m", message] : ["push"];
    await git.stash(opts);
    const status = await git.status();
    const stashList = await git.stashList();
    return sanitize({ success: true, status, stashList: stashList.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("stash-pop", async (event, { index }) => {
  try {
    const git = getGit();
    await git.stash(
      ["pop", index !== undefined ? `stash@{${index}}` : undefined].filter(
        Boolean,
      ),
    );
    const status = await git.status();
    const stashList = await git.stashList();
    return sanitize({ success: true, status, stashList: stashList.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("stash-drop", async (event, { index }) => {
  try {
    const git = getGit();
    await git.stash(
      ["drop", index !== undefined ? `stash@{${index}}` : undefined].filter(
        Boolean,
      ),
    );
    const stashList = await git.stashList();
    return sanitize({ success: true, stashList: stashList.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("get-stash-list", async () => {
  try {
    const git = getGit();
    const stashList = await git.stashList();
    return sanitize({ success: true, stashList: stashList.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── History / Log ─────────────────────────────────────────────────────────────

ipcMain.handle("get-log", async (event, { maxCount, branch } = {}) => {
  try {
    const git = getGit();
    const opts = { maxCount: maxCount || 100 };
    if (branch) opts.from = branch;
    const log = await git.log(opts);
    return sanitize({ success: true, log: log.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("get-commit-diff", async (event, hash) => {
  try {
    const git = getGit();
    const diff = await git.show([hash, "--stat", "--patch"]);
    return { success: true, diff };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("get-commit-files", async (event, hash) => {
  try {
    const git = getGit();
    const raw = await git.raw([
      "diff-tree",
      "--no-commit-id",
      "-r",
      "--name-status",
      hash,
    ]);
    const statusMap = { M: "M", A: "A", D: "D", R: "R", C: "A", T: "M" };
    const files = raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const parts = line.split("\t");
        const code = parts[0].trim()[0];
        const filePath = code === "R" ? parts[2] : parts[1];
        return { status: statusMap[code] || "M", path: filePath };
      });
    return sanitize({ success: true, files });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("get-commit-file-diff", async (event, { hash, filePath }) => {
  try {
    const git = getGit();
    const diff = await git.show([hash, "--", filePath]);
    return { success: true, diff };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Conflicts ─────────────────────────────────────────────────────────────────

ipcMain.handle("get-conflicts", async () => {
  try {
    const git = getGit();
    const status = await git.status();
    return sanitize({ success: true, conflicts: status.conflicted });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("resolve-conflict", async (event, { filePath, strategy }) => {
  try {
    const git = getGit();
    if (strategy === "ours") {
      await git.checkout(["--ours", "--", filePath]);
    } else if (strategy === "theirs") {
      await git.checkout(["--theirs", "--", filePath]);
    }
    await git.add(filePath);
    const status = await git.status();
    return sanitize({ success: true, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Open in Editor / Explorer ─────────────────────────────────────────────────

ipcMain.handle("open-in-explorer", async () => {
  if (currentRepoPath) shell.openPath(currentRepoPath);
});

ipcMain.handle("open-in-editor", async () => {
  if (currentRepoPath) {
    const { exec } = require("child_process");
    exec(`code "${currentRepoPath}"`, (err) => {
      if (err) shell.openPath(currentRepoPath);
    });
  }
});

// ─── Git Config ────────────────────────────────────────────────────────────────

ipcMain.handle("get-git-config", async () => {
  try {
    const git = simpleGit();
    const name = await git
      .raw(["config", "--global", "user.name"])
      .catch(() => "");
    const email = await git
      .raw(["config", "--global", "user.email"])
      .catch(() => "");
    return { success: true, name: name.trim(), email: email.trim() };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("set-git-config", async (event, { name, email }) => {
  try {
    const git = simpleGit();
    if (name) await git.raw(["config", "--global", "user.name", name]);
    if (email) await git.raw(["config", "--global", "user.email", email]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Undo Commit ───────────────────────────────────────────────────────────────

ipcMain.handle("undo-commit", async () => {
  try {
    const git = getGit();
    const log = await git.log({ maxCount: 1 });
    if (!log.all.length) return { success: false, error: "No commits to undo" };
    const lastCommit = log.all[0];
    // Soft reset: moves HEAD back but keeps all changes staged
    await git.raw(["reset", "--soft", "HEAD~1"]);
    const status = await git.status();
    const newLog = await git.log({ maxCount: 50 }).catch(() => ({ all: [] }));
    return sanitize({ success: true, message: lastCommit.message, status, log: newLog.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Amend ─────────────────────────────────────────────────────────────────────

ipcMain.handle("amend-commit", async (event, { message }) => {
  try {
    const git = getGit();
    await git.raw(["commit", "--amend", "-m", message]);
    const log = await git.log({ maxCount: 50 });
    return sanitize({ success: true, log: log.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Revert ────────────────────────────────────────────────────────────────────

ipcMain.handle("revert-commit", async (event, hash) => {
  try {
    const git = getGit();
    await git.revert([hash, "--no-edit"]);
    const log = await git.log({ maxCount: 50 });
    const status = await git.status();
    return sanitize({ success: true, log: log.all, status });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Tags ──────────────────────────────────────────────────────────────────────

ipcMain.handle("get-tags", async () => {
  try {
    const git = getGit();
    const tags = await git.tags();
    return sanitize({ success: true, tags: tags.all });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("create-tag", async (event, { name, message }) => {
  const git = getGit();
  try {
    if (message) {
      await git.addAnnotatedTag(name, message);
    } else {
      await git.addTag(name);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── Initialize / Publish Repository ──────────────────────────────────────────

const GITIGNORE_TEMPLATES = {
  node: `# Node.js
node_modules/
npm-debug.log*
yarn-debug.log*
yarn-error.log*
pnpm-debug.log*
.pnp/
.pnp.js
.yarn/install-state.gz
dist/
build/
out/
.next/
.nuxt/
.cache/
coverage/
.env
.env.local
.env.*.local
*.tsbuildinfo
.npm`,

  python: `# Python
__pycache__/
*.py[cod]
*$py.class
*.pyc
.Python
env/
venv/
.venv/
ENV/
.env
build/
dist/
*.egg-info/
.eggs/
.pytest_cache/
.mypy_cache/
.ruff_cache/
.tox/
htmlcov/
.coverage
*.cover
.hypothesis/`,

  java: `# Java / Maven / Gradle
*.class
*.log
*.jar
*.war
*.nar
*.ear
*.zip
*.tar.gz
target/
.gradle/
build/
.mvn/wrapper/maven-wrapper.jar
!**/src/main/**/target/
!**/src/test/**/target/
.idea/
*.iml
*.ipr
*.iws
out/`,

  dotnet: `# C# / .NET
bin/
obj/
*.user
*.suo
*.userosscache
*.sln.docstates
.vs/
[Dd]ebug/
[Rr]elease/
x64/
x86/
[Ww]in32/
[Aa][Rr][Mm]/
bld/
packages/
*.nupkg
*.nuspec
project.lock.json
artifacts/
_artifacts/
*.cache`,

  go: `# Go
*.exe
*.exe~
*.dll
*.so
*.dylib
*.test
*.out
go.work.sum
vendor/`,

  rust: `# Rust
/target/
**/*.rs.bk
Cargo.lock`,

  php: `# PHP
/vendor/
composer.lock
.env
.env.local
*.log
/public/storage
/storage/*.key
.phpunit.result.cache`,

  ruby: `# Ruby
*.gem
*.rbc
/.config
/coverage/
/InstalledFiles
/pkg/
/spec/reports/
/spec/examples.txt
/test/tmp/
/test/version_tmp/
/tmp/
.bundle/
/vendor/bundle
/log/
/.yardoc/
/_yardoc/
/doc/
/rdoc/
.env`,

  swift: `# Swift / Xcode
.build/
Packages/
Package.resolved
.swiftpm/
xcuserdata/
DerivedData/
*.pbxuser
!default.pbxuser
*.mode1v3
!default.mode1v3
*.mode2v3
!default.mode2v3
*.perspectivev3
!default.perspectivev3
*.xcworkspace
!default.xcworkspace
*.xccheckout
*.moved-aside
*.xcuserstate
*.xcscmblueprint`,

  android: `# Android
*.iml
.gradle/
/local.properties
/.idea/
.DS_Store
/build/
/captures/
.externalNativeBuild/
.cxx/
*.apk
*.aab`,

  unity: `# Unity
[Ll]ibrary/
[Tt]emp/
[Oo]bj/
[Bb]uild/
[Bb]uilds/
[Ll]ogs/
[Uu]ser[Ss]ettings/
*.pidb
*.suo
*.userprefs
*.unityproj
*.booproj
*.svd
sysinfo.txt`,

  cpp: `# C / C++
*.d
*.o
*.ko
*.obj
*.elf
*.ilk
*.map
*.exp
*.gch
*.pch
*.lib
*.a
*.la
*.lo
*.dll
*.so
*.so.*
*.dylib
*.out
*.app
*.exe
[Dd]ebug/
[Rr]elease/
build/
.vs/`,
};

function detectProjectType(repoPath) {
  try {
    const files = fs.readdirSync(repoPath);
    const has = (name) =>
      files.some((f) => f === name || f.toLowerCase() === name.toLowerCase());
    const hasExt = (ext) => files.some((f) => f.endsWith(ext));
    if (has("package.json") || has("node_modules")) return "node";
    if (has("pom.xml") || has("build.gradle") || has("gradlew") || has("mvnw"))
      return "java";
    if (hasExt(".sln") || hasExt(".csproj") || has("global.json"))
      return "dotnet";
    if (has("go.mod") || has("go.sum")) return "go";
    if (has("Cargo.toml")) return "rust";
    if (
      has("requirements.txt") ||
      has("setup.py") ||
      has("pyproject.toml") ||
      has("Pipfile")
    )
      return "python";
    if (has("composer.json")) return "php";
    if (has("Gemfile")) return "ruby";
    if (has("Podfile") || hasExt(".xcodeproj") || hasExt(".xcworkspace"))
      return "swift";
    if (hasExt(".iml") || has("local.properties")) return "android";
    if (has("Assets") || has("ProjectSettings")) return "unity";
    if (
      hasExt(".cpp") ||
      hasExt(".cc") ||
      hasExt(".cxx") ||
      hasExt(".h") ||
      hasExt(".hpp") ||
      has("CMakeLists.txt") ||
      has("Makefile")
    )
      return "cpp";
    return "node"; // sensible default
  } catch {
    return "node";
  }
}

ipcMain.handle("detect-project-type", (event, { repoPath }) => {
  return detectProjectType(repoPath);
});

ipcMain.handle("remove-repo", async (event, { repoPath, mode }) => {
  try {
    if (repoPath === currentRepoPath) {
      currentRepoPath = null;
      currentGit = null;
      if (watcher) {
        try {
          watcher.close();
        } catch {}
        watcher = null;
      }
    }
    const prefs = loadPrefs();
    prefs.recentRepos = (prefs.recentRepos || []).filter(
      (r) => r.path !== repoPath,
    );
    if (prefs.lastRepo === repoPath) delete prefs.lastRepo;
    savePrefs(prefs);

    if (mode === "git") {
      const gitDir = path.join(repoPath, ".git");
      if (fs.existsSync(gitDir))
        fs.rmSync(gitDir, { recursive: true, force: true });
    } else if (mode === "all") {
      if (fs.existsSync(repoPath))
        fs.rmSync(repoPath, { recursive: true, force: true });
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle("init-repo", async (event, { repoPath, gitignoreTemplate }) => {
  try {
    const git = simpleGit(repoPath);
    await git.init();
    try {
      await git.raw(["symbolic-ref", "HEAD", "refs/heads/main"]);
    } catch {}

    if (gitignoreTemplate && GITIGNORE_TEMPLATES[gitignoreTemplate]) {
      fs.writeFileSync(
        path.join(repoPath, ".gitignore"),
        GITIGNORE_TEMPLATES[gitignoreTemplate] + "\n",
      );
    }

    currentRepoPath = repoPath;
    currentGit = git;
    addRecentRepo(repoPath);
    startWatcher(repoPath);
    const status = await git.status();
    return sanitize({
      success: true,
      repoPath,
      repoName: path.basename(repoPath),
      status,
      branches: [],
      currentBranch: "main",
      log: [],
      remotes: [],
    });
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle(
  "create-github-repo",
  async (event, { name, description, isPrivate }) => {
    try {
      const prefs = loadPrefs();
      const token = prefs.auth?.token;
      if (!token)
        return { success: false, error: "Not authenticated with GitHub" };

      const result = await httpsPostJson(
        "api.github.com",
        "/user/repos",
        {
          name,
          description: description || "",
          private: !!isPrivate,
          auto_init: false,
        },
        { Authorization: `Bearer ${token}` },
      );

      if (result.message || !result.html_url) {
        const msg = Array.isArray(result.errors)
          ? result.errors.map((e) => e.message).join("; ")
          : result.message || "Unknown error";
        return { success: false, error: msg };
      }

      return {
        success: true,
        htmlUrl: result.html_url,
        cloneUrl: result.clone_url,
        fullName: result.full_name,
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
);

ipcMain.handle(
  "publish-repo",
  async (event, { repoPath, cloneUrl, commitMessage }) => {
    try {
      const p = repoPath || currentRepoPath;
      const git = simpleGit(p);
      const authHeader = getAuthHeader();

      await git.add("-A");
      const status = await git.status();
      if (status.files.length > 0) {
        await git.commit(commitMessage || "Initial commit");
      } else {
        await git.raw([
          "commit",
          "--allow-empty",
          "-m",
          commitMessage || "Initial commit",
        ]);
      }

      try {
        await git.addRemote("origin", cloneUrl);
      } catch (e) {
        if (e.message && e.message.includes("already exists")) {
          await git.remote(["set-url", "origin", cloneUrl]);
        } else throw e;
      }

      const branches = await git.branchLocal();
      const branch = branches.current || "main";

      if (authHeader) {
        await git.raw([
          "-c",
          `http.extraHeader=Authorization: Basic ${authHeader}`,
          "push",
          "-u",
          "origin",
          branch,
        ]);
      } else {
        await git.push(["-u", "origin", branch]);
      }

      const freshStatus = await git.status();
      const log = await git.log({ maxCount: 50 });
      const remotes = await git.getRemotes(true);
      const freshBranches = await git.branchLocal();

      return sanitize({
        success: true,
        repoPath: p,
        repoName: path.basename(p),
        status: freshStatus,
        branches: freshBranches.all,
        currentBranch: freshBranches.current,
        log: log.all,
        remotes,
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  },
);

// ─── File picker for clone destination ────────────────────────────────────────

ipcMain.handle("pick-directory", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose destination folder",
    properties: ["openDirectory", "createDirectory"],
  });
  return result.filePaths[0] || null;
});
