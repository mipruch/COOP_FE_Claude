// Minimal bridge: the renderer only needs to know it runs in the desktop shell.
import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('coopDesktop', { platform: process.platform })
