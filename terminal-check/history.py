import sys,sqlite3,os,json,re,time
from pathlib import Path
home,proj,agent,sid=sys.argv[1:]
root=Path(home)
now=int(time.time()*1000)-600000
(root/(agent+'-'+sid)).write_text('blue')
if agent=='muse':
 d=root/'muse/sessions/2026/04/14'/sid
 d.mkdir(parents=True,exist_ok=True)
 def event(t,v):return json.dumps(dict(record_type='event',payload_type=t,recorded_at=now*1000,payload=v))+'\n'
 (d/'session.jsonl').write_text(event('runtime.session.metadata',dict(kind='metadata',record=dict(workspace_root=proj)))+event('runtime.user_intent.accepted',dict(intent_id='one',refill_blocks=[dict(kind='text',text='Blue note')])))
 sys.exit()
d=root/('devin/cli' if agent=='devin' else 'opencode')
d.mkdir(parents=True,exist_ok=True)
db=sqlite3.connect(d/('sessions.db' if agent=='devin' else 'opencode.db'))
try:
 if agent=='devin':
  src=Path('src/main/ai-vault/scanners/devin/session-scanner-devin-sqlite.test-fixture.ts').read_text()
  db.executescript(src.split(chr(96))[1])
  db.execute("INSERT INTO sessions (id,working_directory,backend_type,model,agent_mode,created_at,last_activity_at,title,main_chain_id) VALUES (?,?,'cloud','devin','smart',?,?,'Blue note',1)",(sid,proj,now//1000,now//1000))
  for i,role in enumerate(['user','assistant']):
   db.execute('INSERT INTO message_nodes(session_id,node_id,parent_node_id,chat_message,created_at) VALUES(?,?,?,?,?)',(sid,i,None if i==0 else 0,json.dumps(dict(role=role,content='Blue note',metadata=dict(is_user_input=i==0))),now//1000))
 elif agent=='opencode2':
  db.executescript("CREATE TABLE session_v2(id TEXT PRIMARY KEY,title TEXT,directory TEXT,time_created INTEGER,time_updated INTEGER);CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INTEGER,time_created INTEGER,data TEXT);")
  db.execute("INSERT INTO session_v2 VALUES(?,'Blue note',?,?,?)",(sid,proj,now,now))
  for i,role in enumerate(['user','assistant']):db.execute("INSERT INTO session_message VALUES(?,?,?,?,?,?)",('m'+str(i),sid,role,i,now,json.dumps(dict(text='Blue note'))))
 else:
  src=Path('src/main/ai-vault/scanners/opencode/sqlite/session-scanner-opencode-sqlite-fixture.ts').read_text()
  db.executescript(src.split('OPENCODE_SCHEMA = '+chr(96))[1].split(chr(96))[0])
  db.execute("INSERT INTO project (id,worktree,name,time_created,time_updated,sandboxes) VALUES ('p1',?,'proj',?,?,'[]')",(proj,now,now))
  db.execute("""INSERT INTO session (id,project_id,slug,directory,title,version,time_created,time_updated,agent,model,cost,tokens_input,tokens_output) VALUES (?,'p1','s',?,'Blue note','1.0.0',?,?,'build','{"id":"glm"}',0,1,1)""",(sid,proj,now,now))
  for i,role in enumerate(['user','assistant']):
   m='m'+str(i)
   db.execute("INSERT INTO message VALUES (?,?,?,?,?)",(m,sid,now,now,json.dumps({'role':role,'time':{'created':now}})))
   db.execute("INSERT INTO part VALUES (?,?,?,?,?,?)",(m+'-p',m,sid,now,now,json.dumps({'type':'text','text':'Blue note'})))
 db.commit()
finally:db.close()
