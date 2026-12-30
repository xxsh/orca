// run.mjs <old|new> <case> <slot>: one fresh home, a chain of app starts, sign-ins and quits. Loopback only, invented accounts.
import fs from 'node:fs';import path from 'node:path';import net from 'node:net'
import {spawn,spawnSync,execFileSync} from 'node:child_process';import {setTimeout as sleep} from 'node:timers/promises'
const [build,kase,slot]=process.argv.slice(2),q=import.meta.dirname,h=path.join(q,'r',build+'-'+kase),bin=h+'/bin',mac=process.platform==='darwin'
const co=process.env['CHECKOUT_'+build.toUpperCase()],sport=9402+slot*10,[mode,P,W]=kase.split('-'),real=mode==='real',J=JSON.stringify
const T00=Date.now(),AG=fs.readFileSync(q+'/agents','utf8').trim().split(/\s+/)
for(const d of ['bin','data','tmp','run','.claude','.codex','config','cache','share','state','client'])fs.mkdirSync(h+'/'+d,{recursive:true,mode:0o700})
fs.copyFileSync(q+'/guard.cjs',h+'/guard.cjs');fs.copyFileSync(q+'/agents',h+'/agents');fs.copyFileSync(`${q}/profile-${build}.json`,h+'/data/orca-data.json');fs.writeFileSync(h+'/events','')
fs.symlinkSync(process.execPath,bin+'/node')
for(const a of [...AG,'security','gdbus','secret-tool','dbus-send','busctl','kwallet-query','keyctl','pass','xdg-open','open','browser'])if(a!=='claude'&&a!=='codex')
 fs.writeFileSync(bin+'/'+a,`#!/bin/sh\necho '{"standIn":"${a}"}' >> "${h}/events"\nexit ${a==='security'?44:/open|browser/.test(a)?0:1}\n`,{mode:0o755})
for(const a of ['claude','codex'])if(real&&a===P)fs.symlinkSync(fs.realpathSync(`${process.env.RUNNER_TEMP}/real/node_modules/.bin/${a}`),bin+'/'+a);else fs.writeFileSync(bin+'/'+a,`#!${bin}/node\n`+fs.readFileSync(q+'/stand.cjs','utf8'),{mode:0o755})
for(const f of ['.zshenv','.zprofile','.zshrc','.bash_profile','.bashrc','.profile'])fs.writeFileSync(h+'/'+f,`export PATH="${bin}:$PATH"\n`)
fs.writeFileSync(h+'/zlogin','')
const env={HOME:h,USERPROFILE:h,USER:process.env.USER,LOGNAME:process.env.USER,SHELL:mac?'/bin/zsh':'/bin/bash',LANG:'en_US.UTF-8',TMPDIR:h+'/tmp',ZDOTDIR:h,PATH:bin+':/usr/bin:/bin:/usr/sbin:/sbin',FIXTURE_ROOT:h,CLAUDE_CONFIG_DIR:h+'/.claude',CODEX_HOME:h+'/.codex',DO_NOT_TRACK:'1',
 ORCA_BACKGROUND_LAUNCH:'1',ORCA_E2E_HEADLESS:'1',ORCA_E2E_USER_DATA_DIR:h+'/data',ORCA_E2E_HOME_DIR:h,ORCA_DISABLE_MACOS_LOGIN_SHELL:'1',ORCA_TELEMETRY_DISABLED:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',NODE_ENV:'development',
 ...(mac?{}:{DISPLAY:':87',BROWSER:bin+'/browser',XDG_RUNTIME_DIR:h+'/run',XDG_CONFIG_HOME:h+'/config',XDG_CACHE_HOME:h+'/cache',XDG_DATA_HOME:h+'/share',XDG_STATE_HOME:h+'/state',DBUS_SESSION_BUS_ADDRESS:process.env.QA_BUS,DBUS_SYSTEM_BUS_ADDRESS:'unix:path='+h+'/nobus'})}
const clean=s=>s.replaceAll(h,'<run>').replaceAll(process.env.RUNNER_TEMP,'<temp>').replace(/\/(Users|home)\/[^/\s"]+/g,'<home>')
const log=x=>console.log(clean(J({at:Date.now()-T00,...x})))
const events=()=>fs.readFileSync(h+'/events','utf8').split('\n').flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}})
const of=k=>events().filter(e=>e[k])
async function until(f,ms=20000,every=40,what=''){const t=Date.now();for(;;){const v=await f();if(v)return v;if(Date.now()-t>ms)throw Error('deadline '+(what||String(f).slice(0,90)));await sleep(every)}}
// Process table: pid -> row; the start time tells a reused number apart.
const table=()=>new Map(execFileSync('/bin/ps',['-axww','-o','pid=,ppid=,stat=,lstart=,command='],{encoding:'utf8',maxBuffer:5e7,env:{LC_ALL:'C',COLUMNS:'4000'}}).split('\n').flatMap(l=>{const m=/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.*)$/.exec(l);return m&&!m[3].startsWith('Z')?[[+m[1],{pid:+m[1],ppid:+m[2],born:m[4],cmd:m[5]}]]:[]}))
const tracked=new Map() // every program of a sign-in seen in this chain
const LOGIN=/(auth login|\blogin\b|app-server)/
function track(){const t=table(),ids=new Set([...of('loginSpawn').map(e=>e.pid),...of('start').flatMap(e=>[e.pid,e.kid])])
 for(const r of t.values())if(r.cmd.includes(h+'/')&&LOGIN.test(r.cmd)&&/\/(claude|codex)/.test(r.cmd)&&!r.cmd.includes('--user-data-dir')&&!r.cmd.includes('/guard.cjs'))ids.add(r.pid)
 for(let i=0;i<5;i++)for(const r of t.values())if(ids.has(r.ppid))ids.add(r.pid)
 for(const r of t.values()){const f=r.cmd.split(' ')[0];if(f[0]==='/'&&(CRED.includes(path.basename(f))||AG.includes(path.basename(f)))&&!f.startsWith(q+'/r/')&&!f.includes('/real/'))foreign.set(r.pid+r.born,r.cmd.slice(0,120))}
 for(const id of ids){const r=t.get(id);if(r&&!tracked.has(id+r.born))tracked.set(id+r.born,r)}
 return t}
const foreign=new Map(),CRED=['security','gdbus','secret-tool','kwallet-query','keyctl']
const running=(t=track())=>[...tracked.values()].filter(r=>t.get(r.pid)?.born===r.born)
const others=t=>[...t.values()].filter(r=>r.cmd.includes(h+'/')&&r.pid!==process.pid&&!running(t).some(x=>x.pid===r.pid)).map(r=>path.basename(r.cmd.split(' ')[0])+' '+(/daemon|relay|helper|crashpad|--type=\w+/.exec(r.cmd)?.[0]??r.cmd.split(' ').slice(1,3).join(' ')))
const show=l=>l.map(r=>r.pid+' '+r.cmd.slice(0,170))
const inspPort=()=>{try{return JSON.parse(fs.readFileSync(h+'/insp','utf8')).port}catch{}},cdpPort=()=>{try{return +fs.readFileSync(h+'/data/DevToolsActivePort','utf8').split('\n')[0]}catch{}}
const forget=()=>{for(const f of ['insp','data/DevToolsActivePort'])fs.rmSync(h+'/'+f,{force:true})}
async function attach(port,ok=()=>true,ms=60000){
 const t=await until(async()=>{try{return (await (await fetch(`http://127.0.0.1:${port()}/json/list`,{signal:AbortSignal.timeout(3000)})).json()).find(ok)}catch{}},ms,120,'attach '+port.name)
 const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
 let i=0;const w=new Map();ws.onmessage=({data})=>{const m=JSON.parse(data);w.get(m.id)?.(m.result??m.error);w.delete(m.id)}
 const call=(method,params={})=>new Promise((r,j)=>{w.set(++i,r);ws.send(J({id:i,method,params}));setTimeout(()=>j(Error('no answer '+method)),30000).unref()})
 const run=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(String(r.exceptionDetails.exception?.description).slice(0,300));return r.result?.value}
 const frame=()=>new Promise(r=>ws.addEventListener('message',m=>{const x=JSON.parse(m.data);if(x.method==='Page.screencastFrame')r(x.params.data)}))
 return {call,run,frame,close:()=>new Promise(r=>{ws.onclose=r;ws.close();setTimeout(r,500)})}}
let app,page,run,exits=[],proofs=0,launches=0
function start(){launches++
 const exe=mac?fs.realpathSync(co+'/node_modules/electron/dist')+'/Electron.app/Contents/MacOS/Electron':co+'/node_modules/electron/dist/electron'
 const a=['--remote-debugging-port=0','-r',h+'/guard.cjs','--use-mock-keychain','--password-store=basic','--disable-background-networking',...(mac?[co,'-ApplePersistenceIgnoreState','YES']:['--ozone-platform=x11','--no-sandbox','--disable-gpu',co])]
 const out=fs.openSync(h+'/app.log','a'),c=spawn(exe,a,{env,cwd:co,detached:true,stdio:['ignore',out,out]});const me={pid:c.pid,gone:0};c.on('exit',(code,sig)=>{me.gone=Date.now();me.exit=code??sig});return me}
// Attach to the running copy (fresh or relaunched), prove isolation, arm the menu's own Quit, then let go of the debugger.
async function ready(ms=60000){const t0=Date.now()
 const main=await attach(inspPort,()=>true,ms);const e=`process.getBuiltinModule('module').createRequire(${J(co+'/x.js')})('electron')`
 page=await attach(cdpPort,x=>x.type==='page'&&/index\.html/.test(x.url),ms);run=page.run
 await until(()=>run('!!window.__store&&!!window.api?.codexAccounts&&!!document.querySelector("button")').catch(()=>false),45000)
 let proof;await until(async()=>{proof=await main.run(`(()=>{const {app,BrowserWindow}=${e},f=process.getBuiltinModule('fs'),first=c=>process.env.PATH.split(':').map(d=>d+'/'+c).find(x=>f.existsSync(x))
return {pid:process.pid,guard:globalThis.__qaGuard===true,data:app.getPath('userData')===${J(h+'/data')},home:app.getPath('home')===${J(h)},hidden:BrowserWindow.getAllWindows().every(w=>!w.isVisible()),stand_ins:f.readFileSync(${J(h+'/agents')},'utf8').trim().split(/\\s+/).every(c=>first(c)===${J(bin+'/')}+c),background:process.env.ORCA_BACKGROUND_LAUNCH==='1',group:process.getgid()===${process.getgid()}}})()`);return Object.values(proof).every(v=>v)},20000,250).catch(()=>{})
 const pid=proof.pid,ok=Object.values(proof).every(v=>v);if(!ok){log({proof});throw Error('isolation not proven')}
 const label=await main.run(`(()=>{const {Menu}=${e};const f=m=>m.items.flatMap(i=>i.submenu?f(i.submenu):[i]);const item=f(Menu.getApplicationMenu()).find(i=>/^(Quit (?!Completely)|Exit$)/.test(i.label));if(!item)return null
const s=process.getBuiltinModule('fs'),g=${J(h+'/go')};clearInterval(globalThis.__t);globalThis.__t=setInterval(()=>{if(!s.existsSync(g))return;s.unlinkSync(g);s.writeFileSync(${J(h+'/quitAt.tmp')},String(Date.now()));s.renameSync(${J(h+'/quitAt.tmp')},${J(h+'/quitAt')});try{item.click()}catch(x){s.appendFileSync(${J(h+'/diag')},'click threw '+x.message+'\\n')}},4);for(const n of ['before-quit','will-quit','window-all-closed','quit'])${e}.app.on(n,()=>s.appendFileSync(${J(h+'/diag')},n+' '+Date.now()+'\\n'));return item.label})()`)
 if(!label)throw Error('no Quit in the menu');await main.close();proofs++
 log({ready:launches,proofOk:true,pid,quitItem:label,ms:Date.now()-t0});return pid}
const killApp=()=>{for(let i=0;i<4;i++){const l=[...table().values()].filter(r=>r.cmd.includes(h+'/guard.cjs'));if(!l.length)return;for(const r of l)try{process.kill(r.pid,'SIGKILL')}catch{}}}
async function launch(){killApp();await sleep(300);forget();app=start();const me=app;const pid=await Promise.race([ready(),until(()=>me.gone,90000,200).then(()=>{throw Error('app exited early '+me.exit)})]);app.pid=pid;await sleep(mode==='time'?4000:1800)}
const api=p=>`window.api.${p}Accounts`
const list=p=>run(`${api(p)}.list().then(x=>x.accounts.map(a=>a.email))`)
// Account folders and leftovers on disk, names without their random part.
const folders=(p,base=h+'/data')=>{const root=base+(p==='claude'?'/claude-profiles':'/codex-accounts');const out=[];try{for(const e of fs.readdirSync(root)){if(!fs.statSync(root+'/'+e).isDirectory())continue;let k='';try{k=fs.readdirSync(root+'/'+e).map(x=>x.replace(/[0-9a-f-]{8,}/g,'*')).sort().join('+')}catch{}
 out.push(e.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g,'*')+'('+k+')')}}catch{}return out.sort()}
const signedFolders=(p,base=h+'/data')=>{const root=base+(p==='claude'?'/claude-profiles':'/codex-accounts');try{return fs.readdirSync(root).filter(e=>['home/auth.json','home/.credentials.json','auth.json'].some(f=>fs.existsSync(`${root}/${e}/${f}`))).length}catch{return 0}}
let k=0
async function add(p,way){const id='r'+(++k);if(way==='ui'){await run(`(${plus(p)}).click();true`);return null}
 const c={add:`add({runtime:'host'})`,copy:`add({runtime:'host',copyLink:true})`,again:`reauthenticate({accountId:window.acc})`}[way]
 if(way==='again')await run(`${api(p)}.list().then(x=>{window.acc=x.accounts[0].id;return true})`)
 await run(`window.${id}=null;${api(p)}.${c}.then(()=>window.${id}='ok',e=>window.${id}='rejected: '+String(e.message||e).replace(/^.*Error: /,'').slice(0,160));true`);return id}
const plus=p=>`[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.title)==='Add ${p==='codex'?'Codex':'Claude'} account'&&!b.disabled)`
async function settings(p){await page.call('Emulation.setDeviceMetricsOverride',{width:1280,height:840,deviceScaleFactor:1,mobile:false})
 let n=0;await until(async()=>{if(n++%8===0)await run(`(()=>{const s=window.__store.getState();s.openSettingsTarget({pane:'accounts',repoId:null,sectionId:'accounts-${p}'});s.openSettingsPage();return true})()`);return run(`!!(${plus(p)})`)},30000,120,'Settings');await sleep(700)}
const linkSeen=()=>real?null:of('link').length
// Real programs: the sign-in page is up once the app holds a link, or once the program has run for 4 s.
async function atPage(p,n0,id){if(!real){await until(()=>of('link').length>n0,25000,20,'sign-in page').catch(async e=>{throw Error(e.message+' '+(id&&await run(`window.${id}`)))});await sleep(250);return}
 await until(()=>running().length,25000,80,'real program');await sleep(4000);if(!running().length)throw Error('real program did not stay: '+(id&&await run(`window.${id}`)));if(p==='codex')log({linkReady:!!await run(`${api(p)}.getPendingLoginUrl()`)})}
async function save(p,way,tag){const n=of('link').length,id=await add(p,way);await atPage(p,n,id);fs.writeFileSync(h+'/approve',tag);return until(()=>run(`window.${id}`),25000)}
async function quitBy(way){const r=await quit(way,{},false);return r}
const alive=pid=>{try{process.kill(pid,0);return true}catch{return false}}
// One quit. how: menu, relaunch, term. Leftovers are read at 2 s and 8 s, before this script ends anything.
const quitWay=(()=>{try{return fs.readFileSync(q+'/quitway','utf8').trim()}catch{return 'menu'}})();let limit=30000
async function quit(how,extra={},wait8=true){
 const port0=cdpPort(),me=app,pid=app.pid,before=running(),started=of('start').length;let tq
 const via=how==='menu'?quitWay:how
 if(how!=='term')forget()
 if(via==='menu'){fs.rmSync(h+'/quitAt',{force:true});fs.writeFileSync(h+'/go','1');await until(()=>fs.existsSync(h+'/quitAt'),5000,2);await sleep(5);tq=+fs.readFileSync(h+'/quitAt','utf8')}
 else if(via==='api'){tq=Date.now();run('window.api.app.quit()').catch(()=>{})}
 else if(via==='close'){const v=await (await fetch(`http://127.0.0.1:${port0}/json/version`)).json(),ws=new WebSocket(v.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});tq=Date.now();ws.send('{"id":1,"method":"Browser.close"}')}
 else if(how==='relaunch'){tq=Date.now();run('window.api.app.relaunch()').catch(()=>{})}
 else{tq=Date.now();process.kill(pid,'SIGTERM')}
 let forced=false;const sampler=setInterval(()=>{try{track()}catch{}},400)
 await until(()=>me.exit!==undefined?me.gone:me.relaunched&&!alive(pid),limit,5).catch(()=>{forced=true})
 clearInterval(sampler);const goneAt=me.gone||Date.now(),ms=goneAt-tq;if(forced){log({FORCED:true,how});process.kill(pid,'SIGKILL');await sleep(300)}
 const at0=running();let next
 if(how==='relaunch'){launches++;next={relaunched:true,exit:undefined}
  next.up=ready(25000).then(p=>{next.pid=p;return p!==pid},e=>{log({relaunchError:e.message});return false})}
 const res={quit:how,...extra,quitMs:ms,exit:me.exit??(me.relaunched?'gone':undefined),forced,runningAtQuit:before.length,startedBefore:started}
 if(wait8){await sleep(Math.max(0,goneAt+2000-Date.now()));const t2=track(),l2=running(t2);await sleep(Math.max(0,goneAt+8000-Date.now()));const t8=track(),l8=running(t8)
  Object.assign(res,{startedAfterQuit:of('start').length-started,leftAtOnce:at0.length,left2s:show(l2),left8s:show(l8),others8s:how==='relaunch'?undefined:others(t8),foldersNow:P&&{claude:folders('claude'),codex:folders('codex')},signedFolders:P&&signedFolders(P)})}
 if(how==='relaunch'){res.cameBack=await next.up;app=next;if(!res.cameBack){const rows=[...table().values()].filter(r=>r.cmd.includes(h+'/guard.cjs')).map(r=>r.pid+' '+r.cmd.slice(0,90).replace(/\s+/g,' '));for(const r of running())try{process.kill(r.pid,'SIGKILL')}catch{}
   res.cameBackOnceSignInWasEnded=await ready(20000).then(p=>{next.pid=p;return true},()=>false);log({relaunchEvidence:rows,then:res.cameBackOnceSignInWasEnded});if(!res.cameBackOnceSignInWasEnded)await launch()}else await sleep(1200)}
 else{if(wait8)for(const r of running())try{process.kill(r.pid,'SIGKILL')}catch{}
  app=null}
 return res}
// Quit, open again if needed, look at the accounts, write the one result line.
async function round(name,how,extra){const r=await quit(how,extra);if(!app)await launch();r.reopened=true;r.accounts={};for(const p of ['claude','codex'])r.accounts[p]=(await list(p)).length;r.emails=await list(P);r.foldersReopened=folders(P)
 log({RESULT:name,build,...r});for(const f of ['approve','linger','stubborn'])fs.rmSync(h+'/'+f,{force:true});for(const x of running())try{process.kill(x.pid,'SIGKILL')}catch{};return r}
const guarded=async(name,f)=>{try{await f()}catch(e){log({RESULT:name,build,notRun:String(e.message).slice(0,300)});killApp();for(const x of running())try{process.kill(x.pid,'SIGKILL')}catch{};await sleep(900);app=null;await launch()}}
const step=(way,at,how,prep)=>guarded(`${P} ${way} ${how} ${at==='page'?'at sign-in page':at+' ms'}`,async()=>{
 if(way==='again'&&!(await list(P)).length)log({setup:await save(P,'copy','One')});if(way==='ui')await settings(P)
 await prep?.();const n=of('link').length,t=Date.now(),id=await add(P,way);if(at==='page')await atPage(P,n,id);else await sleep(Math.max(0,t+at-Date.now()))
 await round(`${P} ${way} ${how} ${at==='page'?'at sign-in page':at+' ms'}`,how,{afterAddMs:Date.now()-t,answer:id&&at==='page'?await run(`window.${id}`):undefined})})
const T={
 diag:async()=>{limit=12000;const ok={};for(const way of ['menu','api','close']){fs.rmSync(h+'/diag',{force:true});const w=await quitBy(way);ok[way]=!w.forced;log({QUITWAY:way,build,ended:!w.forced,quitMs:w.quitMs,seen:fs.existsSync(h+'/diag')?fs.readFileSync(h+'/diag','utf8').trim().split('\n'):[],windowState:w.state});if(!app)await launch()}fs.writeFileSync(q+'/ways-'+build,J(ok))},
 dry:async()=>{await sleep(9000);log({dry:true});await quit('menu',{},false)},
 quit:async()=>{const ats={add:[0,300,800,'page'],copy:[0,300,800,'page'],again:[0,500,'page'],ui:[0,300,'page']}[W];for(const a of ats)await step(W,a,'menu')},
 relaunch:async()=>{for(const a of [100,700,'page'])await step(W,a,'relaunch')},
 term:async()=>{for(const a of [300,'page'])await step('add',a,'term');fs.writeFileSync(h+'/as-packaged','1');await quit('menu',{},false);await launch();for(const a of [300,'page'])await guarded('term as packaged '+a,async()=>{const n=of('link').length,t=Date.now();await add(P,'copy');if(a==='page')await atPage(P,n);else await sleep(a);await round(`${P} copy term-as-packaged ${a==='page'?'at sign-in page':a+' ms'}`,'term',{})})},
 cancel:async()=>{for(const [way,a] of [['add','page'],['copy','page'],['add',60],['again','page']])await guarded(`${P} ${way} cancel then quit ${a}`,async()=>{if(way==='again')log({setup:await save(P,'copy','One')});const n=of('link').length,id=await add(P,way);if(a==='page')await atPage(P,n,id);else await sleep(a)
   await run(`${api(P)}.cancelPendingLogin().then(x=>window.can=x);true`);await round(`${P} ${way} cancel then quit ${a==='page'?'at sign-in page':a+' ms'}`,'menu',{})})},
 stubborn:async()=>{for(const [way,how] of [['add','menu'],['copy','menu'],['copy','relaunch']])await step(way,'page',how,()=>fs.writeFileSync(h+'/stubborn','1'))},
 save:async()=>{for(const [way,tag,how] of [['add','One','menu'],['copy','Two','relaunch'],['again','','menu']])await guarded(`${P} ${way} saved then ${how}`,async()=>{const a=await save(P,way,tag||(await list(P))[0].replace('Example ',''));await round(`${P} ${way} saved then ${how}`,how,{answer:a})})
  await guarded('page capture',async()=>{await settings(P);await sleep(1500);const r=await Promise.race([page.call('Page.captureScreenshot',{format:'png',fromSurface:true}),sleep(8000)])??await (async()=>{const got=page.frame();await page.call('Page.startScreencast',{format:'png',maxWidth:1280,maxHeight:840});await run('document.body.style.outline="0px solid";true');const data=await Promise.race([got,sleep(9000)]);await page.call('Page.stopScreencast');if(!data)throw Error('no frame');return {data}})();fs.writeFileSync(`${process.env.OUT_DIR}/${build}-accounts.png`,Buffer.from(r.data,'base64'));log({captured:true})})},
 set:async()=>{let v=15;for(const how of ['menu','relaunch','unawaited'])await guarded(`${P} settings ${how}`,async()=>{const n=of('link').length;await add(P,'add');await atPage(P,n);v++;const s=`window.api.settings.set({terminalFontSize:${v},httpProxyBypassRules:'v${v}.example.test'})`
   if(how==='unawaited')await run(`${s};true`);else await run(`${s}.then(()=>true)`);const r=await quit(how==='relaunch'?how:'menu',{});if(!app)await launch();const g=await run(`window.api.settings.get().then(s=>[s.terminalFontSize,s.httpProxyBypassRules])`)
   log({RESULT:`${P} settings changed, ${how==='unawaited'?'quit in the same moment':how}`,build,...r,reopened:true,want:[v,`v${v}.example.test`],got:g,kept:J(g)===J([v,`v${v}.example.test`])})})},
 written:async()=>guarded('codex written',async()=>{fs.writeFileSync(h+'/linger','4000');const n=of('link').length;await add('codex','add');await atPage('codex',n);const w=of('wrote').length;fs.writeFileSync(h+'/approve','Late');await until(()=>of('wrote').length>w,9000,5);await round('codex login file already written, quit','menu',{})}),
 back:async()=>guarded(`${P} take the quit back`,async()=>{fs.writeFileSync(h+'/notes.txt','one\n')
  const f=await run(`(async()=>{const s=window.__store.getState();const id=await s.openFile({filePath:${J(h+'/notes.txt')},relativePath:'notes.txt',worktreeId:'global-floating-terminal',language:'plaintext',mode:'edit'});const st=window.__store.getState();st.setEditorDraft(id,'two');st.markFileDirty(id,true);return id})()`);log({openFile:!!f});await sleep(900)
  const n=of('link').length,id=await add(P,'copy');await atPage(P,n,id);fs.writeFileSync(h+'/go','1')
  const dlg=await until(()=>run(`(()=>{const d=[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].find(d=>/unsaved/i.test(d.innerText));return d?d.innerText.replace(/\\s+/g,' ').slice(0,200):null})()`),9000,60,'question before quitting');await sleep(400)
  await run(`(()=>{const d=[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].find(d=>/unsaved/i.test(d.innerText));[...d.querySelectorAll('button')].find(b=>b.innerText.trim()==='Cancel').click();return true})()`);await sleep(2500)
  const live=running().length,still=await run(`window.${id}`);fs.writeFileSync(h+'/approve','Kept');const a=await until(()=>run(`window.${id}`),15000).catch(()=>'no answer');log({RESULT:`${P} quit taken back, sign-in goes on`,build,question:dlg,programsAfterCancel:live,answerWhileWaiting:still,answer:a,emails:await list(P)})
  await run(`(()=>{const s=window.__store.getState();for(const f of s.openFiles)s.markFileDirty(f.id,false);return true})()`)}),
 real:async()=>{for(const [way,at,how] of P==='codex'?[['add','page','menu'],['copy','page','menu'],['copy','page','relaunch'],['add','page','relaunch'],['add',400,'menu'],['copy',400,'menu']]:[['add','page','menu'],['copy','page','menu'],['add','page','relaunch'],['copy','page','relaunch'],['add',400,'menu']])await step(way,at,how)},
 time:async()=>{const p=P.replace('copy','');if(P!=='none'){const n=of('link').length;await add(p,'copy');await atPage(p,n)}await sleep(500);const r=await quit('menu',{},false);log({TIME:P,build,quitMs:r.quitMs,exit:r.exit,forced:r.forced})},
 service:service}
async function service(){const {RuntimeClient}=await import(co+'/out/cli/runtime/client.js');let c=0
 const up=async()=>{fs.writeFileSync(h+'/service.log','');const o=fs.openSync(h+'/service.log','a'),s=spawn(bin+'/node',['-r',h+'/guard.cjs',co+'/qa-service/orcad-server.js','--port',String(sport),'--bind','127.0.0.1','--json'],{env:{...env,ORCA_E2E_USER_DATA_DIR:h+'/share/Orca'},cwd:h,stdio:['ignore',o,o]}),me={pid:s.pid};s.on('exit',(x,g)=>{me.gone=Date.now();me.exit=x??g})
  const r=await until(()=>me.gone?{}:fs.readFileSync(h+'/service.log','utf8').split('\n').map(l=>{try{return JSON.parse(l)}catch{}}).find(x=>x?.type==='orca_server_ready'),60000,60,'service');if(!r.pairing)throw Error('service ended: '+fs.readFileSync(h+'/service.log','utf8').slice(-600))
  me.client=new RuntimeClient(h+'/client/'+c++,20000,new URL(r.pairing.url).searchParams.get('code'),null);await sleep(1200);return me}
 const stop=async me=>{const t=Date.now();process.kill(me.pid,'SIGTERM');const f=await until(()=>me.gone,45000,3).then(()=>false,()=>true);if(f)process.kill(me.pid,'SIGKILL');return {quitMs:(me.gone||Date.now())-t,exit:me.exit,forced:f}}
 if(mode==='time'){const s=await up();const r=await stop(s);log({TIME:'service',build,...r});return}
 for(const at of ['asked',0,200,'stubborn','cancelled']){const name=`service ${P} ${P==='claude'?'pasted code':'device code'}, stopped ${at==='asked'?'while the client shows it':at==='stubborn'?'with a program that ignores the stop':at==='cancelled'?'right after the client cancels':at+' ms after start'}`
  try{if(at==='stubborn')fs.writeFileSync(h+'/stubborn','1');const s=await up(),call=async(m,x)=>(await s.client.call(m,x)).result;let st=await call('accounts.hostSignInStart',{provider:P})
   if(typeof at==='number')await sleep(at);else while(st.phase!=='waiting'){if(['failed','cancelled','signedIn'].includes(st.phase))throw Error('sign-in ended early '+J(st).slice(0,200));st=await call('accounts.hostSignInWait',{flowId:st.flowId,afterRevision:st.revision})}
   const tq=Date.now(),told=call('accounts.hostSignInWait',{flowId:st.flowId,afterRevision:st.revision}).then(r=>'phase '+r.phase+(r.error?': '+r.error:''),e=>'error: '+e.message.slice(0,140)).then(v=>({v,ms:Date.now()-tq}))
   if(at==='cancelled')call('accounts.hostSignInCancel',{flowId:st.flowId}).catch(()=>{});await sleep(30);const before=running().length,n=of('start').length,r=await stop(s),goneAt=s.gone??Date.now()
   const at0=running().length;await sleep(goneAt+2000-Date.now());const l2=show(running());await sleep(goneAt+8000-Date.now());const l8=show(running()),fold=folders(P,h+'/share/Orca');for(const x of running())try{process.kill(x.pid,'SIGKILL')}catch{};fs.rmSync(h+'/stubborn',{force:true})
   const again=await up(),acc=(await again.client.call('accounts.list',{})).result[P].accounts.length;const rr=await stop(again)
   log({RESULT:name,build,...r,shown:st.prompt?Object.keys(st.prompt):st.phase,runningAtQuit:before,startedAfterQuit:of('start').length-n,leftAtOnce:at0,left2s:l2,left8s:l8,clientTold:await Promise.race([told,sleep(1500).then(()=>'nothing')]),reopened:true,accounts:{[P]:acc},foldersNow:fold,quietStopMs:rr.quitMs})
  }catch(e){log({RESULT:name,build,notRun:e.message.slice(0,700)});fs.rmSync(h+'/stubborn',{force:true});for(const r of table().values())if(r.cmd.includes(h+'/'))try{r.pid!==process.pid&&process.kill(r.pid,'SIGKILL')}catch{}}}}
if(mode==='time'&&P==='service')T.time=service
if(mode==='iso'){ // before any app: shells, names, network and the guard itself
 const sh=mac?'/bin/zsh':'/bin/bash',bad=AG.filter(a=>spawnSync(sh,['-ilc','command -v '+a],{env,encoding:'utf8'}).stdout.trim().split('\n').at(-1)!==bin+'/'+a)
 const out=await new Promise(r=>net.connect({host:'1.1.1.1',port:443,timeout:4000}).on('error',e=>r(e.code)).on('timeout',()=>r('timeout')).on('connect',()=>r('CONNECTED')))
 fs.mkdirSync(h+'/outside');fs.writeFileSync(h+'/outside/codex',`#!/bin/sh\ntouch ${h}/ESCAPED\n`,{mode:0o755})
 const g=spawnSync(process.execPath,['-r',q+'/guard.cjs','-e',`const c=require('child_process');c.spawnSync('${h}/outside/codex',['x']);c.spawn('${h}/outside/codex',['x']).on('exit',()=>{try{c.execFileSync('/usr/bin/security',['list-keychains'])}catch(e){console.log('security',e.status)};console.log('ppid',process.ppid)})`],{env,encoding:'utf8'})
 const blocked=of('lookup').filter(e=>!e.own).length,okk=!bad.length&&out!=='CONNECTED'&&blocked===3&&!fs.existsSync(h+'/ESCAPED')&&/security 44/.test(g.stdout)&&/ppid 1\b/.test(g.stdout)
 log({isolationBeforeAnyApp:okk,agentNames:AG.length,namesNotOurs:bad,outside:out,guardSelfTestBlocked:blocked,guardOut:g.stdout+g.stderr.slice(0,300),realHomeAgents:['.claude','.codex','.gemini'].filter(x=>fs.existsSync(process.env.HOME+'/'+x))});process.exit(okk?0:1)}
let rc=0
try{if(P!=='service'&&mode!=='service')await launch();await Promise.race([T[mode](),sleep(420000).then(()=>{throw Error('case took over 7 minutes')})])}catch(e){rc=4;log({driverError:e.message.slice(0,400)})}
if(app?.pid){limit=12000;const r=await Promise.race([quit('menu',{},false),sleep(20000).then(()=>null)]).catch(e=>({error:e.message}));log({lastQuit:r&&{quitMs:r.quitMs,exit:r.exit}})}
// Counted last: what looked up agents or credentials, and whether anything but the stand-ins answered.
const lk=of('lookup'),c={};for(const e of lk)c[`${e.kind}:${e.lookup}:${e.own?'stand-in':'turned away'}`]=(c[`${e.kind}:${e.lookup}:${e.own?'stand-in':'turned away'}`]??0)+1
const t=table(),rest=[...t.values()].filter(r=>r.cmd.includes(h+'/')&&r.pid!==process.pid);log({lookups:c,notOurProgramsSeen:[...foreign.values()],opened:of('standIn').filter(e=>/open|browser/.test(e.standIn)).length,launches,proofs,seconds:Math.round((Date.now()-T00)/1000),processesToEnd:rest.length})
for(const r of rest)try{process.kill(r.pid,'SIGKILL')}catch{}
if(rc||process.env.KEEPLOG)console.log(clean(fs.existsSync(h+'/app.log')?fs.readFileSync(h+'/app.log','utf8').slice(-6000):''))
process.exit(rc)
