const { contextBridge, ipcRenderer } = require('electron');
const path = require('path');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args));

contextBridge.exposeInMainWorld('ide', {
  monacoBase: 'app://nexus/node_modules/monaco-editor/min',
  sep: path.sep,
  join: (...p) => path.join(...p),
  dirname: (p) => path.dirname(p),
  basename: (p) => path.basename(p),
  relative: (a, b) => path.relative(a, b),
  settings: { get: invoke('settings:get'), set: invoke('settings:set'), keySaved: invoke('settings:keySaved') },
  openFolder: invoke('dialog:openFolder'),
  confirm: invoke('dialog:confirm'),
  fs: {
    list: invoke('fs:list'), exists: invoke('fs:exists'), read: invoke('fs:read'), write: invoke('fs:write'),
    create: invoke('fs:create'), rename: invoke('fs:rename'), trash: invoke('fs:trash'),
    walk: invoke('fs:walk'), search: invoke('fs:search'),
  },
  reveal: invoke('shell:reveal'),
  openExternal: invoke('shell:openExternal'),
  pty: {
    available: invoke('pty:available'), spawn: invoke('pty:spawn'),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty:kill', id),
    onData: on('pty:data'), onExit: on('pty:exit'),
  },
  nexus: {
    status: invoke('nexus:status'), chat: invoke('nexus:chat'), classify: invoke('nexus:classify'), startApp: invoke('nexus:startApp'), pickDir: invoke('nexus:pickDir'),
    stop: (id) => ipcRenderer.send('nexus:stop', id),
    onChunk: on('nexus:chunk'),
  },
  chrome: {
    eval: invoke('chrome:eval'), navigate: invoke('chrome:navigate'), login: invoke('chrome:login'),
    start: invoke('chrome:start'), background: invoke('chrome:background'), quit: invoke('chrome:quit'),
  },
  git: invoke('git:run'),
  gitClone: invoke('git:clone'),
  github: { status: invoke('github:status'), login: invoke('github:login'), logout: invoke('github:logout') },
  agent: { run: invoke('agent:run'), complete: invoke('nexus:complete') },
  tools: { detect: invoke('tools:detect') },
  index: { query: invoke('index:query'), drop: invoke('index:drop'), ignored: invoke('index:ignored'), status: invoke('index:status'), settle: invoke('index:settle') },
  aiConfig: invoke('ai:config'),
  fimCancel: () => ipcRenderer.send('nexus:fimCancel'),
  fim: invoke('nexus:fim'),
  copy: invoke('clipboard:write'),
  preview: { serve: invoke('preview:serve'), probe: invoke('preview:probe') },
  voice: { status: invoke('voice:status'), download: invoke('voice:download'), onProgress: on('voice:progress') },
  dataDir: invoke('app:dataDir'), openDataDir: invoke('app:openDataDir'),
  acp: {
    status: invoke('acp:status'), test: invoke('acp:test'), login: invoke('acp:login'), prompt: invoke('acp:prompt'), models: invoke('acp:models'), mcp: invoke('acp:mcp'), forget: invoke('acp:forget'), log: invoke('acp:log'),
    cancel: (key, stream) => ipcRenderer.send('acp:cancel', key, stream),
    permission: (id, option) => ipcRenderer.send('acp:permission', id, option),
    onEvent: on('acp:event'),
  },
  onCommand: on('command'),
});
