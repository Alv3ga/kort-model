const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kortExpanded", {
  getSnapshot: () => ipcRenderer.invoke("kort:expandedSnapshot"),
  searchDocuments: (consulta, extra) => ipcRenderer.invoke("kort:searchDocuments", consulta, extra),
  listKnowledgeLibrary: () => ipcRenderer.invoke("kort:listKnowledgeLibrary"),
  authorizeLocalFolder: (payload) => ipcRenderer.invoke("kort:authorizeLocalFolder", payload),
  assignKnowledgeProject: (payload) => ipcRenderer.invoke("kort:assignKnowledgeProject", payload),
  analyzeKnowledgeDocument: (payload) => ipcRenderer.invoke("kort:analyzeKnowledgeDocument", payload),
  revokeKnowledgeFolder: (payload) => ipcRenderer.invoke("kort:revokeKnowledgeFolder", payload),
  prepareKnowledgePackage: (payload) => ipcRenderer.invoke("kort:prepareKnowledgePackage", payload),
  authorizeKnowledgePackage: (payload) => ipcRenderer.invoke("kort:authorizeKnowledgePackage", payload),
  prepareFounderDelegation: (payload) => ipcRenderer.invoke("kort:prepareFounderDelegation", payload),
  pauseFollowUp: (payload) => ipcRenderer.invoke("kort:pauseFollowUp", payload),
  resumeFollowUp: (payload) => ipcRenderer.invoke("kort:resumeFollowUp", payload),
  deleteFollowUp: (payload) => ipcRenderer.invoke("kort:deleteFollowUp", payload),
  sendMessage: (text) => ipcRenderer.invoke("kort:sendMessage", text),
  setPresenceMode: (mode) => ipcRenderer.invoke("kort:setPresenceMode", mode),
  setLanguage: (code) => ipcRenderer.invoke("kort:setLanguage", code),
  revokeConnectors: () => ipcRenderer.invoke("kort:revokeConnectors"),
  decideEvent: (payload) => ipcRenderer.invoke("kort:decideEvent", payload),
  close: () => ipcRenderer.invoke("kort:closeExpandedSpace"),
});
