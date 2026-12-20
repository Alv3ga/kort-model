const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kortExpanded", {
  getSnapshot: () => ipcRenderer.invoke("kort:expandedSnapshot"),
  searchDocuments: (consulta) => ipcRenderer.invoke("kort:searchDocuments", consulta),
  listKnowledgeLibrary: () => ipcRenderer.invoke("kort:listKnowledgeLibrary"),
  revokeKnowledgeFolder: (payload) => ipcRenderer.invoke("kort:revokeKnowledgeFolder", payload),
  prepareKnowledgePackage: (payload) => ipcRenderer.invoke("kort:prepareKnowledgePackage", payload),
  authorizeKnowledgePackage: (payload) => ipcRenderer.invoke("kort:authorizeKnowledgePackage", payload),
  sendMessage: (text) => ipcRenderer.invoke("kort:sendMessage", text),
  setPresenceMode: (mode) => ipcRenderer.invoke("kort:setPresenceMode", mode),
  setLanguage: (code) => ipcRenderer.invoke("kort:setLanguage", code),
  revokeConnectors: () => ipcRenderer.invoke("kort:revokeConnectors"),
  decideEvent: (payload) => ipcRenderer.invoke("kort:decideEvent", payload),
  close: () => ipcRenderer.invoke("kort:closeExpandedSpace"),
});
