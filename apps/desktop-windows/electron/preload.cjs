const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kortDesktop", {
  getState: () => ipcRenderer.invoke("kort:getState"),
  dragStart: () => ipcRenderer.invoke("kort:dragStart"),
  dragDelta: (dx, dy) => ipcRenderer.invoke("kort:dragDelta", { dx, dy }),
  dragEnd: () => ipcRenderer.invoke("kort:dragEnd"),
  returnHome: () => ipcRenderer.invoke("kort:returnHome"),
  sendMessage: (text) => ipcRenderer.invoke("kort:sendMessage", text),
  approveMission: (missionId) => ipcRenderer.invoke("kort:approveMission", missionId ?? null),
  cancelMission: (missionId) => ipcRenderer.invoke("kort:cancelMission", missionId ?? null),
  setLanguage: (code) => ipcRenderer.invoke("kort:setLanguage", code),
  dismiss: () => ipcRenderer.invoke("kort:dismiss"),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke("kort:setAlwaysOnTop", enabled),
  setClickThrough: (enabled) => ipcRenderer.invoke("kort:setClickThrough", enabled),
  toggleBubbleDetail: () => ipcRenderer.invoke("kort:toggleBubbleDetail"),
  setSilentMode: (enabled) => ipcRenderer.invoke("kort:setSilentMode", enabled),
  receiveDocument: (meta) => ipcRenderer.invoke("kort:receiveDocument", meta),
  voicePushStart: () => ipcRenderer.invoke("kort:voicePushStart"),
  voicePushEnd: (audio) => ipcRenderer.invoke("kort:voicePushEnd", { audio: audio ? Array.from(audio) : [] }),
  onViewUpdate: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("kort:view", listener);
    return () => ipcRenderer.removeListener("kort:view", listener);
  },
  onPointerPassthrough: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("kort:passthrough", listener);
    return () => ipcRenderer.removeListener("kort:passthrough", listener);
  },
  pointerAt: (x, y) => ipcRenderer.send("kort:pointer", { x, y }),
  markInteractive: () => ipcRenderer.send("kort:interactive"),
});