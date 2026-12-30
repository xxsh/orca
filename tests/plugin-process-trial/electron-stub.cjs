const stub = () =>
  new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : stub()),
    apply: () => undefined
  })
module.exports = {
  app: { getPath: () => '/nonexistent', on() {}, isPackaged: false },
  safeStorage: { isEncryptionAvailable: () => true },
  BrowserWindow: { getAllWindows: () => [] },
  powerMonitor: { on() {}, off() {} },
  ipcMain: stub(),
  net: stub(),
  protocol: stub(),
  shell: stub(),
  dialog: stub(),
  clipboard: stub(),
  session: stub(),
  webContents: stub(),
  nativeImage: stub(),
  nativeTheme: stub(),
  screen: stub(),
  Menu: stub(),
  Notification: stub(),
  utilityProcess: stub()
}
