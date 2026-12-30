/* oxlint-disable curly, unicorn/throw-new-error, prefer-template, unicorn/prefer-node-protocol, unicorn/prefer-array-find, unicorn/prefer-ternary -- throwaway check scripts, never merged */
process.umask(0o077)
const fs=require('node:fs'),{join}=require('node:path'),cp=require('node:child_process'),http=require('node:http'),https=require('node:https'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite')
const work=process.cwd(),{_electron,chromium}=require(join(work,'node_modules/playwright-core'))
const {RUNNER_TEMP:temp,QA_HEAD:head,QA_AGY:agy}=process.env,home=process.platform==='win32'?process.env.USERPROFILE:process.env.HOME
const run=(f,args,opts={})=>cp.execFileSync(f,args,{encoding:'utf8',timeout:16000,stdio:['pipe','pipe','pipe'],...opts})
const mac=process.platform==='darwin',win=process.platform==='win32'
const sec=(...args)=>mac?run('/usr/bin/security',args):''
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const assert=(v,m)=>{if(!v)throw Error(m)}
const wait=async(fn,n=55000)=>{for(let e=Date.now()+n;Date.now()<e;){if(await fn())return;await sleep(500)}throw Error('timeout '+fn)}
const mkdir=p=>fs.mkdirSync(p,{recursive:true}),read=p=>fs.readFileSync(p,'utf8'),write=fs.writeFileSync,exists=fs.existsSync
const log=(...x)=>{console.log('SCHEDULE',...x);fs.appendFileSync(join(temp,'schedule.txt'),new Date().toISOString()+' '+x.join(' ')+'\n')}
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
function token(k){
 const email='qa-agy-'+k+'@example.test',now=Math.floor(Date.now()/1000)
 return JSON.stringify({auth_method:'consumer',id_token:enc({alg:'none',typ:'JWT'})+'.'+enc({iss:'https://accounts.google.com',sub:'qa_'+k,email,email_verified:true,iat:now,exp:now+3600})+'.qa',id_token_email:email,token:{access_token:'ya29.qa-fake-agy-access-'+k,refresh_token:'1//qa-fake-agy-refresh-'+k,token_type:'Bearer',expiry:new Date((now+3600)*1000).toISOString()}})
}
// Playwright's own launcher forces an unencrypted password store; on Linux the app starts directly.
const direct=async o=>{
 const port=9760+Math.floor(Math.random()*30),app=cp.spawn(require(join(work,'node_modules/electron')),[...o.args,'--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1'],{cwd:work,env:o.env,stdio:['ignore',fs.openSync(join(temp,'schedule-app.log'),'a'),fs.openSync(join(temp,'schedule-app.log'),'a')]})
 let b;await wait(async()=>b=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:3000}).catch(()=>null),o.timeout)
 return {firstWindow:async()=>{let p;await wait(()=>p=b.contexts()[0].pages()[0],40000);return p},evaluate:async()=>true,close:async()=>{const s=await b.newBrowserCDPSession();await s.send('Browser.close').catch(()=>{});await wait(()=>app.exitCode!==null||app.signalCode!==null,20000).catch(()=>app.kill())}}
}
let state
function serve(req,res){
 let bufs=[];req.on('data',x=>bufs.push(x));req.on('end',()=>{
 try{
 let raw=Buffer.concat(bufs);if(req.headers['content-encoding']==='gzip')raw=require('zlib').gunzipSync(raw)
 const j=raw.length?JSON.parse(raw.toString()):{},q=j.request||j,u=req.url.split('?')[0],a=(req.headers.authorization||'').includes('qa-fake-agy-access-b')?'B':'A'
 const send=(x,status=200,type='application/json')=>{const d=typeof x==='string'?x:JSON.stringify(x);res.writeHead(status,{'Content-Type':type,'Content-Length':Buffer.byteLength(d)});res.end(d)}
 if(/userinfo/i.test(u))return send({id:'qa_'+a.toLowerCase(),email:'qa-agy-'+a.toLowerCase()+'@example.test',verified_email:true,name:'QA'})
 if(u.includes('loadCodeAssist'))return send({cloudaicompanionProject:'test-project',currentTier:{id:'standard-tier',name:'Google AI Pro'}})
 if(u.includes('fetchAvailableModels'))return send({models:{'gemini-2.5-pro':{displayName:'Gemini 2.5 Pro',model:'MODEL_PLACEHOLDER_M318',apiProvider:'API_PROVIDER_GOOGLE_GEMINI',modelProvider:'MODEL_PROVIDER_GOOGLE',recommended:true,maxTokens:1048576,maxOutputTokens:65536,quotaInfo:{remainingFraction:1,resetTime:'2030-01-01T00:00:00Z'},isDefault:true}},agentModelSorts:[{displayName:'Recommended',groups:[{modelIds:['gemini-2.5-pro']}]}],defaultAgentModelId:'gemini-2.5-pro'})
 if(u.includes('retrieveUserQuota'))return send({buckets:[{modelId:'gemini-2.5-pro',remainingFraction:1,resetTime:'2030-01-01T00:00:00Z'}]})
 if(!u.includes('enerateContent'))return send({})
 const body=JSON.stringify(q.contents||[]),tools=!!q.tools?.length,at=Date.now(),heard=state.picked?JSON.stringify((q.contents||[]).filter(c=>c.role==='user').at(-1)||''):body,tick=heard.includes('content=WAKEONCE'),cont=heard.includes('Continue where')
 const tag=['PEERLIMIT','NEXTQUERY','RUNPROBE'].find(x=>body.includes(x))||'aux'
 const receipt=body.match(/(?:PASS|FAIL expected 10 got 11) RECEIPT_[a-f0-9]{16}/)?.[0]
 const {mode}=state
 if(tools){state.requests.push({a,tag,at,receipt,tick,cont});log(mode,at,a,tag,receipt||'',tick?'wake':'',cont?'continue':'')}
 const quota=()=>{state.quota??=at;log(mode,429,a);return send({error:{code:429,status:'RESOURCE_EXHAUSTED',message:['schedule','status'].includes(mode)&&!state.picked?'Individual quota reached. Resets in 19 minutes.':'Individual quota reached. Resets in 19s.'}},429)}
 let part={text:'OK'}
 if(tools&&tag==='PEERLIMIT'&&a==='A')return quota()
 if(tools&&tag==='NEXTQUERY')part={text:'FOLLOWUP'}
 if(tools&&tag==='RUNPROBE'){
 if(!state.started&&mode!=='tools'){
 state.started=at
 part={functionCall:['schedule','status'].includes(mode)?{name:'schedule',args:{DurationSeconds:65,Prompt:'WAKEONCE'}}:{name:'run_command',args:{toolSummary:'Run project',CommandLine:['pass','fail'].includes(mode)?'pnpm test':'pnpm dev',WaitMsBeforeAsync:500,IsDaemon:true}}}
 }else if(tick&&!cont&&state.picked&&at-state.quota>19000)part={text:'SCHEDULE REPORTED'}
 else if(a==='A'&&!(state.picked&&at-state.quota>19000)&&['schedule','status','limit','reset','tools'].includes(mode)&&!cont)return quota()
 else if(receipt)part={text:'REPORT '+receipt}
 else if(cont)part={text:'CONTINUED'}
 else part={text:'STARTED'}
 }
 const response={candidates:[{content:{role:'model',parts:[part]},finishReason:'STOP',index:0}],usageMetadata:{promptTokenCount:30,candidatesTokenCount:10,totalTokenCount:40}}
 send('data: '+JSON.stringify(j.request?{response}:response)+'\n\n',200,'text/event-stream')
 }catch{res.writeHead(503);res.end()}})
}
function mcp(req,res){
 let data='';req.on('data',x=>data+=x);req.on('end',()=>{
 if(req.method!=='POST'){res.writeHead(405);return res.end()}
 const {id,method,params}=JSON.parse(data)
 if(id==null){res.writeHead(202);return res.end()}
 let result={}
 if(method==='initialize')result={protocolVersion:params.protocolVersion,serverInfo:{name:'qaprobe',version:'1.0'},capabilities:{tools:{}}}
 if(method==='tools/list'){state.hit++;log('tools/list');result={tools:[{name:'readprobe',description:'Check QA value',inputSchema:{type:'object',properties:{}}}]}}
 res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result}))
 })
}
const base=join(temp,'recovery'),cert=join(base,'cert'),key=join(base,'key'),proxy='http://127.0.0.1:9651'
const secret=crypto.randomBytes(18).toString('hex')
async function test(name,index){
 const late=name==='schedule-pick-then-off',picked=late||name==='schedule-pick',off=picked||name==='schedule-off',mode=off?'schedule':name
 state={mode,picked,requests:[],hit:0}
 const {requests}=state,root=join(base,name),data=join(root,'data'),repo=join(root,'repo'),tmp=join(root,'tmp'),chain=join(root,'fixture.keychain-db')
 const env={HOME:home,...(win?{}:{USER:process.env.USER,LOGNAME:process.env.LOGNAME}),PATH:process.env.PATH,...(win?{}:{SHELL:mac?'/bin/zsh':'/bin/bash'}),LANG:'en_US.UTF-8',USERPROFILE:home,TMP:tmp,TEMP:tmp,TMPDIR:tmp,CLAUDE_CONFIG_DIR:join(root,'.claude'),CODEX_HOME:join(root,'.codex'),ORCA_BACKGROUND_LAUNCH:'1',ORCA_E2E_HEADLESS:'1',...(win?{...Object.fromEntries(['SystemRoot','windir','ComSpec','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','OS','USERNAME','COMPUTERNAME','PSModulePath'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),APPDATA:join(root,'Roaming'),LOCALAPPDATA:join(root,'Local'),QA_CREDENTIAL_LOG:join(temp,'schedule-credential-calls.log')}:mac?{}:{DISPLAY:process.env.DISPLAY,DBUS_SESSION_BUS_ADDRESS:process.env.DBUS_SESSION_BUS_ADDRESS,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR,XDG_SESSION_TYPE:'x11'}),...(process.env.SECURITYSESSIONID?{SECURITYSESSIONID:process.env.SECURITYSESSIONID}:{}),...(process.env.__CF_USER_TEXT_ENCODING?{__CF_USER_TEXT_ENCODING:process.env.__CF_USER_TEXT_ENCODING}:{}),ORCA_E2E_HOME_DIR:home,ORCA_E2E_USER_DATA_DIR:data,ORCA_DISABLE_MACOS_LOGIN_SHELL:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',AGY_CLI_DISABLE_AUTO_UPDATE:'true',DISABLE_AUTOUPDATER:'1',DO_NOT_TRACK:'1',HTTP_PROXY:proxy,HTTPS_PROXY:proxy,NO_PROXY:'127.0.0.1,localhost',SSL_CERT_FILE:cert,NODE_EXTRA_CA_CERTS:cert,XDG_CONFIG_HOME:join(root,'.config'),XDG_CACHE_HOME:join(root,'.cache'),XDG_DATA_HOME:join(root,'.local','share'),XDG_STATE_HOME:join(root,'.local','state'),COREPACK_ENABLE_NETWORK:'0'}
 for(const d of [data,tmp,repo,env.XDG_CONFIG_HOME,env.XDG_DATA_HOME,env.XDG_CACHE_HOME])mkdir(d)
 const gem=join(home,'.gemini'),app=join(gem,'antigravity-cli'),file=join(app,'antigravity-oauth-token')
 if(index&&exists(gem))fs.renameSync(gem,join(root,'previous-gemini'))
 mkdir(app);mkdir(join(gem,'config'))
 sec('create-keychain','-p',secret,chain);sec('unlock-keychain','-p',secret,chain);sec('default-keychain','-s',chain);sec('list-keychains','-s',chain)
 for(const name of ['Orca Dev','Orca','Electron','Chromium'])sec('add-generic-password','-A','-s',name+' Safe Storage','-a',name,'-w','temporary-fixture-only',chain)
 const seed=k=>{
 const t=token(k);write(file,t)
 if(!mac)return
 const encoded='go-keyring-base64:'+Buffer.from(t).toString('base64')
 run('/usr/bin/security',['-i'],{input:'add-generic-password -U -T /usr/bin/security -s "gemini" -a "antigravity" -w '+encoded+' "'+chain+'"\n'})
 assert(sec('default-keychain').includes(chain)&&sec('find-generic-password','-s','gemini','-a','antigravity','-w').trim()===encoded,'fixture Keychain mismatch')
 }
 seed('a')
 log(mode,mac?'runner HOME, temporary Keychain confirmed':'own home','agy',run(agy,['--version'],{env}).trim().match(/\d+\.\d+\.\d+/)?.[0])
 const devport=9720+index
 write(join(repo,'package.json'),JSON.stringify({name:'synthetic-cart',private:true,scripts:{test:'node test.cjs',dev:'node dev.cjs'}}))
 write(join(repo,'test.cjs'),"const fs=require('fs');fs.appendFileSync('starts',Date.now()+' '+process.pid+'\\n');setTimeout(()=>{const actual="+(mode==='fail'?11:10)+";const result=(actual===10?'PASS':'FAIL expected 10 got 11')+' RECEIPT_'+require('crypto').randomBytes(8).toString('hex');fs.appendFileSync('results',result+'\\n');console.log(result);process.exitCode=actual===10?0:1},60000)")
 write(join(repo,'dev.cjs'),"const id=require('crypto').randomBytes(8).toString('hex');require('http').createServer((q,r)=>r.end(id)).listen("+devport+",'127.0.0.1',()=>{require('fs').appendFileSync('starts',id+'\\n');console.log('ready')});setTimeout(()=>process.exit(),250000)")
 const git=args=>run('git',args,{cwd:repo,env})
 git(['init','-q','-b','main']);git(['add','package.json','test.cjs','dev.cjs']);git(['-c','user.name=QA','-c','user.email=qa@example.test','commit','-qm','initial'])
 const settings={agentPermissionDefault:'full-access',agentPermissionOverrides:{},workspaceDir:join(root,'workspaces'),agentStatusHooksEnabled:true,automaticAccountSwitching:process.env.QA_MAIN_OFF&&!late?false:mode!=='manual',...(off&&!late&&!process.env.QA_MAIN_OFF?{automaticAccountSwitchingByProvider:{antigravity:false}}:{}),nativeChatAutoContinueAfterUsageLimit:true,nativeChatAutoContinueAfterUsageLimitDefaultedOn:true,nativeChatInheritShellEnvironment:false,agentDefaultSurface:'chat',nativeChatProviders:{antigravity:true},agentCmdOverrides:{antigravity:agy},automaticAccountSwitchFloors:{antigravity:Date.now()-60000},telemetry:{optedIn:false}}
 write(join(data,'settings.json'),JSON.stringify(settings));write(join(data,'orca-data.json'),JSON.stringify({settings,onboarding:{flowVersion:4,closedAt:1,outcome:'completed',lastCompletedStep:5}}))
 let desktop,db
 const server=async()=>fetch('http://127.0.0.1:'+devport).then(r=>r.text()).catch(()=>null)
 const check=async()=>assert(await server()===read(join(repo,'starts')).trim(),'dev server lost')
 const same=['reset','tools','status'].includes(mode)
 try{
 desktop=await (mac||win?o=>_electron.launch(o):direct)({args:[work,...(mac?['--no-sandbox','--disable-gpu','-ApplePersistenceIgnoreState','YES','--use-mock-keychain','--password-store=basic']:win?['--no-sandbox','--disable-gpu']:['--no-sandbox','--disable-gpu','--ozone-platform=x11','--password-store=gnome-libsecret']),'--user-data-dir='+data],env,timeout:50000})
 const page=await desktop.firstWindow({timeout:40000})
 await page.setViewportSize({width:1440,height:900})
 assert(await desktop.evaluate(({app},d)=>{const real=process.getBuiltinModule('fs').realpathSync;return real(app.getPath('userData'))===real(d)&&real(app.getPath('home'))===real(process.env.HOME)},data),'wrong app profile')
 await page.waitForFunction(()=>window.api?.runtime?.call!==undefined)
 const rpc=async(method,params,orch=false)=>{const r=await page.evaluate(a=>window.api.runtime.call(a),{method,params,...(orch?{orchestration:{contractVersion:1,requestId:crypto.randomUUID()}}:{})});if(r.ok===false)throw Error(method+' '+(r.error?.code||'failed')+' '+(r.error?.message||''));return r.result??r.data??r}
 const target={runtime:'host'}
 await sleep(2000)
 await page.evaluate(path=>window.api.repos.add({path,kind:'git'}),repo)
 const add=async k=>{write(file,token(k));log(mode,'select fixture',k);const a=await rpc('accounts.antigravityAddCurrent',target);return a.accounts.find(x=>x.email==='qa-agy-'+k+'@example.test').id}
 const A=await add('a'),B=same?null:await add('b')
 const pick=accountId=>rpc('accounts.antigravitySelect',{target,accountId})
 const selected=async()=> (await rpc('accounts.antigravityList',target)).selectedAccountId
 await pick(A)
 if(mode==='tools')await rpc('mcpServers.agentFiles.allow',{agent:'antigravity',allowed:true})
 const start=async text=>{const x=await rpc('agent.launch',{agent:'antigravity',surface:'chat',sessionOptions:{permissionMode:'full-access',model:'gemini-2.5-pro'},target:{kind:'existing',worktree:'path:'+repo},prompt:{text,delivery:'submit'},presentation:'background'});const a=x.outcome??x;return a.sessionId??a.orcaSessionId??String(a.handle).split(':').pop()}
 if(mode==='status'){await start('SETUP');await sleep(6000)}
 if(mode==='status')await page.evaluate(async()=>{
 window.testStatus={states:[],ends:[],frames:[]}
 for(const method of ['agentSession.subscribeStatus','agentSession.subscribeTurnCompletions']){
 await window.api.runtime.subscribe({method,params:method.endsWith('Status')?{}:{includePrompts:true}},r=>{
 const x=r.result;window.testStatus.frames.push(x?.type??r.error?.code??Object.keys(r));if(x?.type==='snapshot')window.testStatus.states.push(...x.sessions)
 if(x?.type==='status')window.testStatus.states.push(x.session)
 if(x?.type==='completion')window.testStatus.ends.push(x.completion)
 })
 }
 })
 const chat=await start('RUNPROBE')
 log(mode,'launched')
 db=new DatabaseSync(join(data,'agent-session-domain.db'),{readOnly:true})
 const rows=()=>db.prepare('select payload_json,owner_fence from journal_items where session_id=? order by ordinal').all(chat).map(x=>({fence:x.owner_fence,...JSON.parse(x.payload_json).body}))
 const replies=t=>rows().filter(x=>x.role==='assistant'&&x.blocks.some(y=>y.text?.includes(t)))
 const turns=()=>rows().filter(x=>x.kind==='turn')
 const done=()=>turns().at(-1)?.state==='completed'
 const targetCalls=()=>requests.filter(r=>r.tag==='RUNPROBE'&&r.a===(same?'A':'B')&&r.cont)
 if(!['schedule','status','tools'].includes(mode))await wait(()=>exists(join(repo,'starts')))
 if(mode==='status'){
 await wait(()=>state.quota&&done())
 await sleep(22500)
 const summary=await page.evaluate(id=>{
 const s=window.testStatus.states.filter(x=>x.sessionId===id).at(-1),u=s?.usageLimitContinue
 return {frames:window.testStatus.frames.slice(-12),states:window.testStatus.states.map(x=>[x.sessionId===id,x.status]).slice(-8),ends:window.testStatus.ends.map(x=>[x.sessionId===id,x.outcome]),status:s?.status,continuation:u?.state,resetsAt:u?.resetsAt,notices:window.testStatus.ends.filter(x=>x.sessionId===id&&x.outcome==='failure').length}
 },chat)
 log(mode,JSON.stringify(summary))
 assert(summary.status==='idle'&&summary.continuation==='scheduled'&&summary.resetsAt>state.quota&&summary.notices===1&&!requests.some(r=>r.tick||r.cont),'wrong visible finish')
 }else if(picked){
 await wait(()=>state.quota&&done(),65000)
 await pick(B)
 if(late){await sleep(1500);await page.evaluate(m=>window.api.settings.set(m?{automaticAccountSwitching:false}:{automaticAccountSwitchingByProvider:{antigravity:false}}),!!process.env.QA_MAIN_OFF);log(name,'switched off',Date.now()-state.quota,'ms after the limit')}
 for(let i=0;i<14;i++){await sleep(i?2500:300);const n=win?'not listed':cp.execFileSync('ps',['-eo','pid,lstart,args'],{encoding:'utf8'}).split('\n').filter(l=>/agy( |$).*acp|agy acp/.test(l)).map(l=>l.trim().split(/ +/)[0]).join(',');log(name,'agent processes',Date.now()-state.quota,'ms',n||'none')}
 log(name,'B picked by hand',Date.now()-state.quota,'ms after the limit, limit resets after 19000 ms, schedule due after 65000 ms')
 await wait(()=>requests.some(r=>r.tick),150000).catch(()=>{})
 await sleep(45000)
 const fired=requests.filter(r=>r.tick&&!r.cont),conts=requests.filter(r=>r.cont)
 const show=r=>r.a+'+'+Math.round((r.at-state.quota)/1000)+'s'
 log(name,'choice',JSON.stringify((await page.evaluate(()=>window.api.settings.get()).then(s=>[s.automaticAccountSwitching,s.automaticAccountSwitchingByProvider]))),'requests on B',requests.filter(r=>r.a==='B').map(show).join(' ')||'none','schedule woke',fired.map(show).join(' ')||'never','reported in the chat',replies('SCHEDULE REPORTED').length,'continuations',conts.map(show).join(' ')||'none','selected is B',await selected()===B)
 assert(fired.length===1&&replies('SCHEDULE REPORTED').length===1,'the schedule did not report')
 assert(conts.length<=1,'continued more than once')
 }else if(off){
 await wait(()=>state.quota&&done(),65000)
 await wait(()=>requests.some(r=>r.a==='A'&&r.tick),100000)
 const n=db.prepare('select count(distinct session_id) n from journal_items').get().n
 await sleep(75000)
 const fired=requests.filter(r=>r.a==='A'&&r.tick),moved=requests.filter(r=>r.a==='B')
 const now=db.prepare('select count(distinct session_id) n from journal_items').get().n
 log(name,'choice',JSON.stringify((await page.evaluate(()=>window.api.settings.get())).automaticAccountSwitchingByProvider),'wakes on A',fired.length,'requests on B',moved.length,'chats',n,now,'account in use still A',await selected()===A)
 assert(fired.length===1&&fired[0].at>state.quota&&!moved.length&&!requests.some(r=>r.cont)&&await selected()===A&&n===now,'moved although switched off')
 }else if(['limit','schedule','reset','tools'].includes(mode)){
 await wait(()=>state.quota&&done(),65000)
 if(mode==='tools'){await rpc('mcpServers.add',{source:'http://127.0.0.1:9653/mcp',name:'qaprobe'});log(mode,'added tool during wait')}
 if(mode==='reset'){await check();await sleep(6000);await check()}
 if(mode==='schedule'){await sleep(9000);assert(await selected()===A,'premature switch')}
 await wait(()=>replies('CONTINUED').length===1&&done(),165000)
 await sleep(1800)
 assert(targetCalls().length===1&&await selected()===(same?A:B),'wrong continuation')
 if(same)assert(targetCalls()[0].at-state.quota>=17000,'early reset')
 if(mode==='reset'){await check();assert(turns()[0].fence===turns().at(-1).fence,'unexpected restart')}
 if(mode==='tools')assert(state.hit&&turns()[0].fence!==turns().at(-1).fence,'tool refresh missed')
 if(mode==='schedule'){
 const fired=requests.filter(r=>r.a==='A'&&r.tick)
 assert(fired.length===1&&fired[0].at>state.quota&&targetCalls()[0].at>fired[0].at,'wrong schedule count')
 }
 if(mode==='limit')await wait(async()=>await server()===null,18000)
 }else{
 await wait(async()=>done()&&(await rpc('agent.show',{id:chat})).places?.[0]?.state==='done')
 log(mode,'idle',Date.now())
 if(mode==='manual')await pick(B);else await start('PEERLIMIT')
 await wait(async()=>await selected()===B,54000)
 log(mode,'B selected',Date.now())
 if(mode==='fail'||mode==='pass'){
 assert(!exists(join(repo,'results')),'ended before switch')
 await wait(()=>exists(join(repo,'results')),65000)
 const result=read(join(repo,'results')).trim()
 await wait(()=>replies('REPORT '+result).length===1&&done(),55000)
 assert(requests.filter(r=>r.a==='A'&&r.receipt===result).length===1,'bad receipt')
 log(mode,'completed report',result)
 }else{await sleep(11000);await check()}
 await rpc('agent.send',{id:chat,text:'NEXTQUERY'},true)
 await wait(()=>replies('FOLLOWUP').length===1&&done(),60000)
 assert(requests.filter(r=>r.tag==='NEXTQUERY').length===1&&requests.some(r=>r.tag==='NEXTQUERY'&&r.a==='B'),'wrong next send')
 if(mode==='manual'||mode==='dev')await wait(async()=>await server()===null,20000)
 }
 if(!['schedule','status','tools'].includes(mode))assert(read(join(repo,'starts')).trim().split('\n').length===1,'rerun')
 log('PASS',name,JSON.stringify(turns().map(x=>[x.fence,x.state,x.outcome])))
 }catch(e){
 if(db)log(mode,'journal',db.prepare('select payload_json from journal_items order by ordinal desc limit 8').all().map(r=>JSON.parse(r.payload_json).body).map(x=>[x.kind,x.failure?.kind,x.state,x.outcome]))
 throw e
 }finally{db?.close();if(desktop)await desktop.close();log(mode,'closed')}
}
async function main(){
 assert(!exists(join(home,'.gemini','antigravity-cli','antigravity-oauth-token')),'unexpected login')
 mkdir(base)
 write(join(base,'cert.cnf'),'[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=qa-local\n[ext]\nsubjectAltName=DNS:daily-cloudcode-pa.googleapis.com,DNS:cloudcode-pa.googleapis.com,DNS:*.googleapis.com\n')
 run('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-config',join(base,'cert.cnf')])
 const secure=https.createServer({key:read(key),cert:read(cert)},serve)
 secure.on('tlsClientError',e=>log('TLS',e.code))
 const sink=http.createServer((q,r)=>{r.writeHead(503);r.end()})
 sink.on('connect',(q,s,buffer)=>{
 if(!['www.googleapis.com:443','daily-cloudcode-pa.googleapis.com:443','cloudcode-pa.googleapis.com:443'].includes(q.url)){s.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');return}
 s.write('HTTP/1.1 200 Connection Established\r\n\r\n')
 if(buffer.length)s.unshift(buffer)
 secure.emit('connection',s)
 })
 await new Promise(ok=>sink.listen(9651,'127.0.0.1',ok))
 await new Promise(ok=>http.createServer(mcp).listen(9653,'127.0.0.1',ok))
 const modes=(process.env.QA_CASES||'schedule-off,schedule').split(',')
 log('HEAD',head)
 let bad=0
 for(const [i,m] of modes.entries())await test(m,i).catch(e=>{bad++;log('FAIL',m,e.message.slice(0,200))})
 if(bad)throw Error(bad+' failed')
 log('FINISHED',head,modes.length)
}
main().then(()=>process.exit(0)).catch(e=>{log('FAILED',e.message.split('\n')[0].replaceAll(home,'<home>').replaceAll(temp,'<temp>').replace(/-p [0-9a-f]{36}/g,'-p hidden').slice(0,150),e.stack.match(/desktop.cjs:\d+:\d+/)?.[0]);process.exit(1)})
