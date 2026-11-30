import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

const api: Api = {
  listWorkspaces: () => ipcRenderer.invoke('listWorkspaces'),
  saveWorkspaces: (ws) => ipcRenderer.invoke('saveWorkspaces', ws),
  pickDirectory: () => ipcRenderer.invoke('pickDirectory'),
  loadBoard: (id, refreshGit) => ipcRenderer.invoke('loadBoard', id, refreshGit),
  setLane: (file, lane) => ipcRenderer.invoke('setLane', file, lane),
  setPendingDone: (file, i, done) => ipcRenderer.invoke('setPendingDone', file, i, done),
  onTasksChanged: (cb) => {
    const h = () => cb()
    ipcRenderer.on('tasks-changed', h)
    return () => ipcRenderer.removeListener('tasks-changed', h)
  },
}
contextBridge.exposeInMainWorld('api', api)
