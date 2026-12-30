import {createRequire} from 'node:module'
import fs from 'node:fs'
import {execFileSync as exec} from 'node:child_process'
import crypto from 'node:crypto'
const root=process.cwd(), temp=process.env.RUNNER_TEMP,out=temp+'/results'
const {_electron}=createRequire(root+'/package.json')('playwright-core')
const A='aaaaaaaa-0000-4000-8000-000000000001', B='bbbbbbbb-0000-4000-8000-000000000002'
const linux=process.platform==='linux'
const host=root+'/native/orca-terminal-host/.build/'+(linux?'linux-x64-glibc':'darwin-arm64')+'/orca-terminal-host'
const hash=crypto.createHash('sha256').update(fs.readFileSync(host)).digest('hex')
let name,run,page,app,build
const log=(...args)=>console.log(name,JSON.stringify(args).replaceAll(run,'<fixture>').replaceAll(root,'<repo>').replaceAll(temp,'<temp>'))
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const starts = () => (fs.existsSync(run + '/starts.jsonl') ? fs.readFileSync(run + '/starts.jsonl', 'utf8').trim().split('\n').map(JSON.parse) : [])
const rpc = (method, params) => page.evaluate(([m, p]) => window.api.runtime.call({ method: m, params: p }), [method, params])
const wt = () => page.evaluate(() => window.__store.getState().activeWorktreeId ?? Object.values(window.__store.getState().worktreesByRepo).flat()[0]?.id)
const wait = async (f, ms = 25000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw Error('timeout ' + name); await page.waitForTimeout(200) } }
const seen = () => page.evaluate(() => [...document.querySelectorAll('[data-terminal-account-refusal],[data-terminal-error-toast]')].map((e) => ({ kind: e.dataset.terminalAccountRefusal ?? 'CARD', surface: e.dataset.surface, text: e.innerText, buttons: [...e.querySelectorAll('button')].map((x) => x.innerText), leaf: e.closest('[data-leaf-id]')?.dataset.leafId, w: e.clientWidth, h: e.clientHeight, shown: e.checkVisibility() })))
const shot = async (n) => { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: `${out}/${n}.png`, timeout: 15000 }); return n }
const steps = {
  history: async (n, sid, acct) => { const cmd = { opencode: `opencode --session ${sid}`, devin: `devin --resume ${sid}` }[n]; const id = await page.evaluate(([n, sid, acct, cmd]) => { const s = window.__store.getState(); return s.createTab(s.activeWorktreeId, undefined, undefined, { launchAgent: n, pendingStartup: { command: cmd, env: { ORCA_DATA_ACCOUNT_ID: acct }, launchConfig: { agentArgs: '', agentEnv: { ORCA_DATA_ACCOUNT_ID: acct } }, launchAgent: n, resumeProviderSession: { key: 'session_id', id: sid }, telemetry: { agent_kind: n, launch_source: 'sidebar', request_kind: 'resume' } } }).id }, [n, sid, acct, cmd]); await page.waitForTimeout(3000); return [id, await seen()] },
  async open() {
    await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
    await page.evaluate(async (p) => { const r = await window.api.repos.add({ path: p }); const s = window.__store.getState(); await s.fetchRepos({ runtimeEnvironmentId: null, throwOnError: true }); await s.updateRepo(r.repo.id, { externalWorktreeVisibility: 'show' }); await s.fetchWorktrees(r.repo.id); s.setActiveWorktree(window.__store.getState().worktreesByRepo[r.repo.id][0].id) }, run + '/project')
    return wt()
  },
  async agent(name) {
    const n = starts().length
    const r=await rpc('agent.launch',{agent:name,surface:'terminal',target:{kind:'existing',worktree:'id:'+activeWorkspace},presentation:'focused'})
    log('launch rpc',r.ok,r.error,r.result?.outcome?.paneKey)
    if(!r.ok)throw Error('launch failed')
    await wait(()=>starts().length>n,12000);await delay(1650)
    const id=await page.evaluate(()=>window.__store.getState().activeTabId)
    return { tab: id, start: starts().at(-1), session: await page.evaluate((t) => [...window.__store.getState().agentStatusByPaneKey].filter(([k]) => k.startsWith(t)).map(([, v]) => [v.state, v.providerSession]), id) }
  },
  split: (dir = 'vertical') => page.evaluate((d) => { const s = window.__store.getState(); const m = window.__paneManagers.get(s.activeTabId); m.splitPane(m.getActivePane().id, d); return m.getPanes().map((p) => p.leafId) }, dir),
  tab: (id) => page.evaluate((id) => { window.__store.getState().setActiveTab(id) }, id),
  select: (p, id) => rpc('accounts.selectData', { provider: p, accountId: id }),
  remove: (p, id) => rpc('accounts.removeData', { provider: p, accountId: id }),
  sleep: async () => { const w = await wt(); const r = await rpc('worktree.sleep', { worktree: 'id:' + w }); await page.waitForTimeout(1500); return r },
  wake: async () => { const w = activeWorkspace; await page.evaluate((w) => { const s = window.__store.getState(); s.setActiveWorktree(null); s.setActiveWorktree(w) }, w); await page.waitForTimeout(3000); return seen() },
  seen, starts, shot,
  theme: async (t) => { await page.evaluate((t) => window.__store.getState().updateSettings({ theme: t }), t); await page.waitForTimeout(700) },
  set: async (j) => { await page.evaluate((j) => window.__store.getState().updateSettings(JSON.parse(j)), j); await page.waitForTimeout(700) },
  async retry(ms = 4000) { const n = starts().length; await page.locator('[data-terminal-account-refusal] button:visible').first().click({timeout:2500}); const during = await seen(); await page.waitForTimeout(+ms); return { during: during.map((x) => x.buttons), newStarts: starts().slice(n), after: await seen() } },
  reload: async () => { await page.reload(); await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady, null, { timeout: 30000 }); await page.waitForTimeout(4000); return seen() },
  tabs: () => page.evaluate(() => { const s = window.__store.getState(); return (s.tabsByWorktree[s.activeWorktreeId] ?? []).map((t) => ({ id: t.id, title: t.title, agent: t.launchAgent, ptys: s.ptyIdsByTabId[t.id], leaves: Object.keys(s.terminalLayoutsByTabId[t.id]?.ptyIdsByLeafId ?? {}), starts: Object.entries(s.terminalPaneStartsByPaneKey??{}).filter(([k]) => k.startsWith(t.id)).map(([, v]) => [v.status, v.reason]) })) }),
  records: () => page.evaluate(() => Object.entries(window.__store.getState().sleepingAgentSessionsByPaneKey??{}).map(([k, r]) => ({ k, agent: r.agent, origin: r.origin, account: r.launchConfig?.agentEnv?.ORCA_DATA_ACCOUNT_ID, session: r.providerSession?.id }))),
  type: async (text) => { await page.keyboard.type(text); await page.keyboard.press('Enter'); await page.waitForTimeout(800); return page.evaluate(() => { const s = window.__store.getState(); return window.__paneManagers.get(s.activeTabId)?.getPanes().map((p) => { const b = p.terminal.buffer.active; return Array.from({ length: Math.min(b.length, 12) }, (_, i) => b.getLine(i)?.translateToString(true)).filter(Boolean) }) }) },
  rpc: (m, p) => rpc(m, JSON.parse(p ?? '{}')),
}
const services=new Map()
function snapshot(){
 if(linux){
  const rows=[]
  for(const id of fs.readdirSync('/proc').filter(x=>/^\d+$/.test(x))){
   try{
    const stat=fs.readFileSync('/proc/'+id+'/stat','utf8')
    const parts=stat.slice(stat.lastIndexOf(')')+2).split(' ')
    if(parts[0]==='Z')continue
    const cmd=stat.slice(stat.indexOf('(')+1,stat.lastIndexOf(')'))
    rows.push({pid:+id,parent:+parts[1],born:parts[19],cmd})
   }catch{}
  }
  return rows
 }
 const rows=exec('/bin/ps',['-axo','pid=,ppid=,lstart=,comm='],{encoding:'utf8'}).trim().split('\n')
 return rows.map(r=>r.trim().match(/^(\d+)\s+(\d+)\s+(.{24})\s+(.+)$/)).filter(Boolean).map(m=>({pid:+m[1],parent:+m[2],born:m[3],cmd:m[4]}))
}
function proof(){
 if(linux){
 const procs=snapshot(),pids=[]
 for(const p of procs){
 let exe=''
 try{exe=fs.readlinkSync('/proc/'+p.pid+'/exe')}catch{}
 if(!exe.endsWith('/orca-terminal-host')&&!/orca-terminal/.test(p.cmd))continue
 try{const live='/proc/'+p.pid+'/exe'
 const actual=crypto.createHash('sha256').update(fs.readFileSync(live)).digest('hex')
 log('linux host',p.pid,p.parent,fs.readlinkSync(live),actual)
 if(actual!==hash)continue}catch(e){log('proc error',e.message);continue}
 const parent=procs.find(x=>x.pid===p.parent)
 if(parent&&parent.pid!==app.process().pid&&/electron/i.test(parent.cmd))services.set(parent.pid,parent.born)
 services.set(p.pid,p.born); pids.push([p.pid,p.parent,p.born])
 }
 const tree=[]
 let node=procs.find(p=>p.pid===starts().at(-1)?.pid)
 while(node&&tree.length<8){tree.push(node);node=procs.find(p=>p.pid===node.parent)}
 log('terminal ancestry',tree)
 log("live mapping",hash,pids);if(!pids.length)throw Error("missing terminal host");return
 }
 const live=exec(linux?'lsof':'/usr/sbin/lsof',['-nP','-Fpcfn',host],{encoding:'utf8'}),procs=snapshot()
 const pids=[]
 for(const item of live.split(/\n(?=p\d+\n)/)){
  if(!item.includes('ftxt')||!item.includes('n'+host))continue
  const p=procs.find(x=>x.pid===Number(item.split('\n')[0].slice(1)))
  if(!p)continue
  if(linux&&fs.realpathSync('/proc/'+p.pid+'/exe')!==host)continue
  const parent=procs.find(x=>x.pid===p.parent)
  if(parent&&parent.pid!==app.process().pid&&/electron/i.test(parent.cmd))services.set(parent.pid,parent.born)
  services.set(p.pid,p.born); pids.push([p.pid,p.parent,p.born])
 }
 log('live mapping',hash,pids)
 if(!pids.length)throw Error('missing terminal host')
}
async function dismiss(){
 for(let i=0;i<4;i++){
 await page.evaluate(()=>{for(const b of document.querySelectorAll('button'))if(b.checkVisibility()&&/^(Keep Minimal|Stay in terminal|Got it|Dismiss|Skip|Not now|Later|No thanks)$/i.test(b.textContent.trim()))b.click()})
 await delay(180)
 }
}
async function start(version='head'){
 if(build!==version){
  if(build)fs.renameSync('out',temp+'/'+build)
  fs.renameSync(temp+'/'+version,'out'); build=version
 }
 const home=run+'/home'
 const env={HOME:home,USERPROFILE:home,PS1:'$ ',XDG_DATA_HOME:home+'/.local/share',XDG_STATE_HOME:home+'/.local/state',APPDATA:home+'/appdata',TMPDIR:run+'/tmp/',XDG_CONFIG_HOME:home+'/.config',XDG_CACHE_HOME:home+'/.cache',XDG_RUNTIME_DIR:run+'/run',CLAUDE_CONFIG_DIR:home+'/.claude',CODEX_HOME:home+'/.codex',SHELL:'/bin/zsh',USER:process.env.USER,LANG:'en_US.UTF-8',TERM:'xterm-256color',RIG_RUN:run,PATH:run+'/bin:'+process.env.PATH,ORCA_E2E_USER_DATA_DIR:run+'/profile',ORCA_E2E_HOME_DIR:home,ORCA_BACKGROUND_LAUNCH:'1',ORCA_E2E_HEADLESS:'1',ORCA_DISABLE_MACOS_LOGIN_SHELL:'1',ORCA_TELEMETRY_DISABLED:'1',NODE_ENV:'development',DO_NOT_TRACK:'1',GIT_CONFIG_GLOBAL:'/dev/null'}
 if(linux)Object.assign(env,{ORCA_TERMINAL_HOST_BIN:host,ORCA_USE_RUST_PTY_HOST:'1',DISPLAY:process.env.DISPLAY,DBUS_SESSION_BUS_ADDRESS:process.env.DBUS_SESSION_BUS_ADDRESS,DBUS_SYSTEM_BUS_ADDRESS:process.env.DBUS_SYSTEM_BUS_ADDRESS,SHELL:'/bin/bash',LANG:'C.UTF-8',XDG_SESSION_TYPE:'x11'})
 if(linux)log('host version',exec(host,['--version'],{encoding:'utf8'}).trim())
 app=await _electron.launch({executablePath:root+'/node_modules/electron/dist/'+(linux?'electron':'Electron.app/Contents/MacOS/Electron'),args:[root,...(linux?['--no-sandbox','--disable-gpu','--ozone-platform=x11']:[]),'-ApplePersistenceIgnoreState','YES','--password-store=basic','--use-mock-keychain','--disable-background-networking'],env,timeout:38000})
 log('launch',version,app.process().pid)
 app.process().stderr.on('data',chunk=>{for(const line of chunk.toString().split('\n'))if(/rust-pty|fallback_node|orca-terminal-host/i.test(line))log('startup',line.slice(0,240))})
 page=await app.firstWindow({timeout:25000})
 page.setDefaultTimeout(7000)
 await page.setViewportSize({width:1366,height:807})
 await page.waitForFunction(()=>window.__store?.getState().workspaceSessionReady,null,{timeout:25000})
 await delay(2000);await page.keyboard.press('Escape')
 await dismiss()
}
async function stop(cold=true){
 if(app){
  try{proof()}catch(e){log('proof error',e.message)}
  const child=app.process()
  await Promise.race([app.close().catch(()=>{}),delay(12000)])
  if(child.exitCode==null&&child.signalCode==null)child.kill('SIGKILL')
  log('quit',child.exitCode,child.signalCode)
  app=null;page=null;await delay(800)
 }
 for(const [pid,t] of services){
  if(!snapshot().some(p=>p.pid===pid&&p.born===t))continue
  log('survived',pid)
  if(cold)process.kill(pid,'SIGKILL')
 }
 if(cold){await delay(1200);log('still alive',snapshot().filter(p=>services.get(p.pid)===p.born).map(p=>p.pid));services.clear()}
}
const providers=['opencode','devin','muse']
let activeWorkspace
const programs=['opencode','opencode2','devin','muse']
async function inspect(label){
 log(label,await steps.tabs(),await seen(),await steps.records(),starts(),await page.locator('[data-terminal-sleeping-pane]:visible').count())
}
async function activate(id){
 await steps.tab(id);await delay(1200)
 const target=page.locator('[data-terminal-sleeping-pane]:visible').first()
 if(await target.count()){await target.click();log('clicked sleep overlay');await delay(3000)}
}
async function trial(label,fn,version='head'){
 name=version+'-'+label;run=process.env.HOME+'/'+name
 exec('/bin/bash',[temp+'/check/seed.sh',run])
 try{
  await start(version);activeWorkspace=await steps.open();await delay(1200);await dismiss()
  await fn(version)
 }catch(e){
  log('error',e.stack?.slice(0,900))
  if(fs.existsSync(run+'/calls'))log('calls',fs.readFileSync(run+'/calls','utf8').slice(-300))
  if(page){log('buffers',await page.evaluate(()=>[...window.__paneManagers.values()].map(m=>m.getPanes().map(p=>{const b=p.terminal.buffer.active;return Array.from({length:Math.min(b.length,18)},(_,i)=>b.getLine(i)?.translateToString(true)).filter(Boolean)}))).catch(()=>[]));await inspect('error').catch(()=>{});log('screen',await page.locator('body').innerText({timeout:1500}).then(t=>t.slice(-550)).catch(()=>''))}
 }finally{
  await stop()
  if(fs.existsSync(run+'/hooks.log'))log('hooks',fs.readFileSync(run+'/hooks.log','utf8'))
 }
}
const launch=async a=>{const t=await steps.agent(a);log('start',t);return t.tab}
async function clickTab(tab){
 const t=page.locator('[data-tab-id="'+tab+'"]:visible').first()
 log('click',tab,await t.count())
 if(await t.count())await t.click({timeout:2500}).catch(()=>steps.tab(tab))
 else await steps.tab(tab)
 await delay(950)
}
const handle=a=>fs.readFileSync(run+'/'+a+'.handle','utf8').trim()
const resumed=()=>fs.existsSync(run+'/resumed')?fs.readFileSync(run+'/resumed','utf8'):''
const button=()=>page.locator('[data-terminal-account-refusal] button:visible').count()
const sid='ses_ca7888ffce2361de710c60f2bc'
async function buffers(){
 return page.evaluate(()=>window.__paneManagers.get(window.__store.getState().activeTabId)?.getPanes().map(p=>{
 const b=p.terminal.buffer.active
 return Array.from({length:b.length},(_,i)=>b.getLine(i)?.translateToString(true)).filter(Boolean).slice(-12)
 }))
}
async function layout(command){
 const r=await rpc('layout.apply',{command})
 log('layout',command.type,r.ok,r.error,r.result?.ok,r.result?.code)
 return r
}
async function ping(tab){
 await clickTab(tab)
 await page.locator('[data-leaf-id]:visible .xterm').first().click({timeout:2200}).catch(()=>{})
 await steps.type('verify');log('still running',await buffers(),starts())
}
async function cli(from,args){
 const {execFile}=await import('node:child_process')
 const env={PATH:run+'/bin:'+process.env.PATH,HOME:run+'/home',APPDATA:run+'/home/appdata',USERPROFILE:run+'/home',ORCA_USER_DATA_PATH:run+'/profile',ORCA_BACKGROUND_LAUNCH:'1',ORCA_TELEMETRY_DISABLED:'1'}
 return new Promise(resolve=>execFile(process.execPath,[root+'/out/cli/index.js','orchestration',...args,...(from?['--from',from]:[]),'--json'],{cwd:run+'/project',env,timeout:58000},(err,stdout,stderr)=>{
 const text=(stdout||stderr).slice(0,1600);log('cli',args[0],text,err?.code,err?.signal)
 try{resolve(JSON.parse(stdout))}catch{resolve({})}
 }))
}
const provider=a=>a==='opencode2'?'opencode':a
const registry=a=>run+'/profile/managed-data-accounts/'+provider(a)+'/accounts.json'
function damage(a,reason){
 const file=registry(a),saved=fs.readFileSync(file),data=JSON.parse(saved)
 data.accounts=data.accounts.filter(x=>x.id!==A)
 fs.writeFileSync(file,reason==='removed'?JSON.stringify(data):'{')
 return ()=>fs.writeFileSync(file,saved)
}
async function batch(agents){
 const tabs={}
 for(const a of agents){
  try{tabs[a]=await launch(a)}catch(e){log('launch failure',a,e.message)}
 }
 await inspect('initial')
 return tabs
}
async function selectAll(which){
 for(const p of providers){const r=await steps.select(p,which);log('select',p,which,r.ok,r.error)}
}
async function visit(tabs,label){
 for(const [a,t] of Object.entries(tabs)){
  await clickTab(t)
  const target=page.locator('[data-terminal-sleeping-pane]:visible').first()
  if(await target.count())await target.click().catch(()=>{})
  await delay(950)
  log(label,a,(await seen()).filter(x=>x.shown),await buffers())
 }
 await inspect(label+' snapshot')
}
async function sleepWake(tabs){
 const r=await steps.sleep();log('sleep',r.ok,r.error);await inspect('asleep')
 await steps.wake();await dismiss();await visit(tabs,'wake')
}
async function restart(version,tabs,label,crash=false){
 if(crash){
  proof();const child=app.process()
  child.kill('SIGKILL');await delay(2300);log('crash',child.pid,child.signalCode);app=null;page=null
  await stop(false)
 }else await stop()
 await start(version);await visit(tabs,label)
}
async function healthy(version,mode){
 if(mode==='system')await selectAll(null)
 const tabs=await batch(mode==='control'?['codex','claude']:programs)
 if(mode!=='control')await selectAll(B)
 await sleepWake(tabs)
 await restart(version,tabs,'cold')
 if(mode==='normal'){
  await restart(version,tabs,'after crash',true)
  for(const t of Object.values(tabs))await ping(t)
 }
}
async function refusal(version,reason){
 const tabs=await batch(programs)
 await selectAll(B)
 log('sleep',await steps.sleep());await inspect('asleep')
 const repairs=[]
 for(const p of providers){
  if(reason==='removed')log('remove',p,await steps.remove(p,A))
  else repairs.push(damage(p,reason))
 }
 await steps.wake();await dismiss();await visit(tabs,'refused')
 await shot(name)
 if(reason==='removed'){
  for(const [a,tabId] of Object.entries(tabs)){
   const paneKey=starts().find(x=>x.agent===a).pane
   await clickTab(tabId);await layout({type:'restartPane',workspace:activeWorkspace,tabId,paneKey})
   await delay(1350);log('restart pane',a,await seen(),starts().length)
  }
  await restart(version,tabs,'app restart')
 }else{
  const fixed=new Set()
  for(const [a,t] of Object.entries(tabs)){
   await clickTab(t)
   const p=provider(a)
   if(fixed.has(p)){log('shared registry already repaired',a)}
   repairs[providers.indexOf(p)]();fixed.add(p)
   if(await button())log('retry',a,await steps.retry(2600))
   else log('no button',a,await seen())
   if(a==='opencode')damage(p,'unreadable')
  }
  await inspect('repaired')
 }
}
async function history(version,a){
 const p=provider(a),id={opencode:sid,opencode2:'ses_da7888ffce2361de710c60f2bc',devin:'019d8a10-0000-7000-8000-000000000002',muse:'019d8a10-0000-7000-8000-000000000001'}[a]
 exec('python3',[temp+'/check/history.py',run+'/profile/managed-data-accounts/'+p+'/'+A+'/data',run+'/project',a,id])
 await steps.select(p,B)
 async function row(){
  await page.evaluate(()=>window.__store.getState().setRightSidebarTab('vault'))
  const btn=page.getByTestId('ai-vault-session-resume').first()
  await btn.waitFor({state:'attached',timeout:14000})
  return btn
 }
 await steps.set(JSON.stringify({uiLanguage:name.includes('-de-')?'de':'en'}));await delay(1700)
 log('language',await page.evaluate(()=>[document.documentElement.lang,window.__store.getState().settings.uiLanguage]))
 const btn=await row()
 await inspect('history before')
 for(const reason of ['removed','unreadable']){
  const repair=damage(a,reason)
  await btn.evaluate(b=>b.click());await delay(1450)
  log(reason,await page.evaluate(()=>document.body.innerText.split('\n').filter(x=>/konto|unterhaltung|gelesen|gelöscht|account|conversation|read|removed|resume/i.test(x)).slice(-15)))
  await inspect('history '+reason);await shot(name+'-'+reason)
  repair()
  if(version==='base'&&starts().length)break
 }
 await stop();await start(version);await inspect('after restart')
 const again=await row()
 await again.evaluate(b=>b.click());await delay(4000);await inspect('repair');log('resumed',resumed())
}
async function twice(version){
 const config={agentCmdOverrides:{},agentDefaultArgs:{},agentDefaultEnv:{}}
 for(const a of ['opencode','muse']){
  config.agentCmdOverrides[a]=run+'/bin/custom-'+a
  config.agentDefaultArgs[a]='--note-blue'
  config.agentDefaultEnv[a]={BLUE_NOTE:'sky',HTTPS_PROXY:'http://127.0.0.1:19090'}
 }
 await steps.set(JSON.stringify(config));await delay(900)
 const tabs=await batch(['opencode','muse'])
 await selectAll(B);fs.writeFileSync(run+'/quiet','yes')
 await sleepWake(tabs);await sleepWake(tabs)
 await inspect('twice')
}
async function orphan(version,reason){
 const parent=activeWorkspace
 let workspace=parent
 if(true){
  exec('git',['-C',run+'/project','worktree','add','-q','-b','notes',run+'/notes'])
  await delay(2200)
  workspace=await page.evaluate(async path=>{
   const s=window.__store.getState(),repo=Object.keys(s.worktreesByRepo)[0]
   await s.fetchWorktrees(repo)
   let row
   for(let i=0;i<6&&!row;i++){
    await new Promise(r=>setTimeout(r,950));await s.fetchWorktrees(repo)
    row=window.__store.getState().worktreesByRepo[repo].find(w=>w.path===path)
   }
   if(!row)throw Error('missing child workspace')
   s.setActiveWorktree(row.id);return row.id
  },run+'/notes')
  if(!workspace.endsWith('/notes')||workspace===parent)throw Error('expected child')
  activeWorkspace=workspace;await delay(2400)
 }
 const controls=reason==='control'
 const agents=controls?['codex','claude']:['opencode']
 const tabs=await batch(agents)
 proof()
 if(!controls)await steps.select('opencode',B)
 const slept=await steps.sleep();log('sleep',slept.ok);await inspect('asleep')
 const saved=await page.evaluate(w=>Object.values(window.__store.getState().sleepingAgentSessionsByPaneKey).filter(r=>r.worktreeId===w),workspace)
 if(saved.length!==agents.length)throw Error('expected recorded sessions')
 async function switchTo(w){
  const row=page.locator('[data-worktree-row-key][data-worktree-id="'+w+'"]').first()
  if(await row.count())await row.evaluate(e=>e.click())
  await delay(550)
  if(await wt()!==w){const result=await rpc('worktree.activate',{worktree:'id:'+w});log('activation fallback',result.ok,result.error);await delay(1100)}
  if(await wt()!==w)throw Error('workspace switch failed')
 }
 await switchTo(parent)
 await page.evaluate(ids=>{for(const id of ids)window.__store.getState().closeTab(id)},Object.values(tabs))
 await delay(1800)
 const repair=controls?null:damage('opencode',reason)
 log('seed',await page.evaluate(({saved,workspace})=>{
  const s=window.__store.getState()
  for(const r of saved){
   const tabId=crypto.randomUUID()
   s.rememberSleepingAgentSession({...r,tabId,paneKey:tabId+':'+crypto.randomUUID(),origin:'quit',state:'working',capturedAt:Date.now(),updatedAt:Date.now()})
  }
  const n=window.__store.getState()
  return [(n.tabsByWorktree[workspace]??[]).map(t=>t.id),Object.values(n.sleepingAgentSessionsByPaneKey).map(r=>[r.tabId,r.agent,r.providerSession?.id,r.origin,r.launchConfig?.agentEnv?.ORCA_DATA_ACCOUNT_ID])]
 },{saved,workspace}))
 for(let i=1;i<=5;i++){
  if(i!==1)await switchTo(parent)
  await switchTo(workspace);await delay(i===1?3300:1050)
  await inspect('round '+i)
 }
 await shot(name)
 if(reason==='unreadable'){
  if(!await button()){
   const id=await page.evaluate(()=>Object.values(window.__store.getState().sleepingAgentSessionsByPaneKey)[0]?.tabId)
   if(id)await clickTab(id)
  }
  if(!await button())throw Error('missing retry button')
  repair();log('retry',await steps.retry(3600));await inspect('repaired')
 }
}
for(const key of ['unreadable','removed','control'])await trial('orphan-'+key,v=>orphan(v,key))
await trial('normal',v=>healthy(v,'normal'))
for(const key of ['unreadable','removed'])await trial(key,v=>refusal(v,key))
await trial('twice',twice)
await trial('control',v=>healthy(v,'control'))
for(const lang of ['en','de'])for(const a of programs)await trial('history-'+lang+'-'+a,v=>history(v,a))
await trial('control',v=>healthy(v,'control'),'base')
for(const key of ['control','unreadable','removed'])await trial('orphan-'+key,v=>orphan(v,key),'base')
process.exit()
