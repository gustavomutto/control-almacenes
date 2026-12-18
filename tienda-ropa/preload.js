'use strict';
// Puente seguro entre la ventana y el programa: la ventana solo puede pedir acciones
// por nombre; no tiene acceso directo a archivos ni a la base de datos.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tienda', {
  llamar: (nombre, datos) => ipcRenderer.invoke('api', nombre, datos),
});
