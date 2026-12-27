import {test} from 'node:test'
import {DatabaseSync} from 'node:sqlite'
import {strict as assert} from 'node:assert'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {listChats,listTurns,readChat,clearJournalCache,setJournalLocale} from '../journal.mjs'
import {focusedTab,dispatches} from '../source.mjs'
import {resolveOrcaHome,orcaHome} from '../paths.mjs'

test('platform defaults and invalid paths',()=>{
  assert.equal(resolveOrcaHome('win32',{APPDATA:'D:/Roaming'},null),'D:\\Roaming\\Orca')
  assert.equal(resolveOrcaHome('win32',{},'X:/Home'),'X:\\Home\\AppData\\Roaming\\Orca')
  assert.equal(resolveOrcaHome('darwin',{},'/home/a'),'/home/a/Library/Application Support/Orca')
  assert.equal(resolveOrcaHome('linux',{},'/home/a'),'/home/a/.config/Orca')
  assert.equal(resolveOrcaHome('linux',{XDG_CONFIG_HOME:'/data'},'/home/a'),'/data/Orca')
  for(const value of ['//server/share','\\\\remote\\share','../bad','relative','/a/../b']){
    assert.equal(resolveOrcaHome('win32',{APPDATA:value},null),null)
    assert.equal(resolveOrcaHome('linux',{XDG_CONFIG_HOME:value},null),null)
  }
})
function fixture(ctx){
  const base=mkdtempSync(join(tmpdir(),'weave-test-'))
  const keys=['HOME','USERPROFILE','APPDATA','XDG_CONFIG_HOME','CODEX_HOME','CLAUDE_CONFIG_DIR']
  const original=keys.map(k=>process.env[k])
  ctx.after(()=>{
    clearJournalCache()
    keys.forEach((k,i)=>{if(original[i]===undefined)delete process.env[k];else process.env[k]=original[i]})
    rmSync(base,{recursive:true,force:true})
  })
  for(const k of keys)process.env[k]=base
  const dir=process.platform==='darwin'?join(base,'Library','Application Support','Orca'):join(base,'Orca')
  assert.equal(orcaHome(),dir)
  mkdirSync(dir,{recursive:true})
  return {dir,path:join(dir,'agent-session-domain.db')}
}

test('scoped latest and previous turns, nested agents, receipts and redaction',ctx=>{
  const {path}=fixture(ctx)
  const db=new DatabaseSync(path)
  db.exec(`
   CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,epoch TEXT,last_activity_at INTEGER,last_sequence INTEGER);
   CREATE TABLE agent_session_records(session_id TEXT,record_json TEXT);
   CREATE TABLE agent_session_tabs(tab_id TEXT,session_id TEXT);
   CREATE TABLE journal_items(item_id TEXT,session_id TEXT DEFAULT 'a',epoch TEXT DEFAULT 'epoch',provider_turn_id TEXT,
     turn_item_id TEXT,lifecycle_state TEXT,turn_completed_at INTEGER,hidden INTEGER DEFAULT 0,turn_marker INTEGER DEFAULT 0,
     root INTEGER DEFAULT 1,sequence INTEGER,sequence_index INTEGER DEFAULT 0,ordinal INTEGER,
     payload_json TEXT,message_role TEXT,producer_agent_id TEXT,producer_parent_ref TEXT,kind TEXT,subagent_row INTEGER DEFAULT 0);
   INSERT INTO journal_chat_state VALUES('a','ws','epoch',101,13),('b','other','epoch',101,13),('c','ws','epoch',101,13);
   INSERT INTO agent_session_tabs VALUES ('tab','a');
  `)
  for (const id of ['a','b','c']) {
    db.prepare('INSERT INTO agent_session_records VALUES(?,?)').run(id,JSON.stringify({
      provider:'codex',location:{executionHostId:id==='c'?'another':'local'},
      conversationName:'Demo',providerHandleChain:[{handle:{threadId:'thread'}}]
    }))
  }
  let n=0
  const insert=(id,body,turn='turn',parent=null,hidden=0)=>{
    ++n
    db.prepare(`INSERT INTO journal_items(item_id,provider_turn_id,turn_item_id,lifecycle_state,turn_completed_at,hidden,turn_marker,
    sequence,ordinal,payload_json,message_role,producer_agent_id,kind,subagent_row) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id,body.turnId||null,turn,body.state||null,body.completedAt||null,hidden,
        +(body.kind==='turn'),n,n,JSON.stringify({body,observedAt:n*1000}),body.role||null,
        parent,body.kind,+(body.blocks?.some(b=>b.type==='subagent')||false))
  }
  insert('old-user',{kind:'message',role:'user',blocks:[{type:'text',text:'previous'}]},null)
  insert('old',{kind:'turn',userItemId:'old-user',turnId:'one',state:'completed',outcome:'success',startedAt:2000,completedAt:3000},null)
  insert('old-assistant',{kind:'message',role:'assistant',blocks:[{type:'text',text:'historical'}]},'old')
  insert('user',{kind:'message',role:'user',blocks:[{type:'text',text:'Fix timeout password=canary'}]},null)
  insert('turn',{kind:'turn',userItemId:'user',turnId:'two',state:'running',startedAt:5000},null)
  insert('card',{kind:'message',role:'system',blocks:[{type:'subagent',id:'x',threadId:'provider-x',label:'Find bugs',state:'completed',model:'gemini-3-pro',startedAt:5500,settledAt:8500,lastMessage:'logs checked'}]})
  insert('nested',{kind:'message',role:'system',blocks:[{type:'subagent',id:'y',label:'Confirm',state:'started',model:'claude-opus',startedAt:6100}]},'turn','x')
  insert('nested-result',{kind:'message',role:'system',blocks:[{type:'subagent',id:'y',state:'errored',settledAt:7400,lastMessage:'Missing sample'}]},'turn','y')
  insert('late-start',{kind:'message',role:'system',blocks:[{type:'subagent',id:'y',state:'running'}]})
  insert('nested-again',{kind:'message',role:'system',blocks:[
    {type:'subagent',id:'z',parentAgentId:'y',label:'Parse',state:'cancelled',startedAt:6300,settledAt:6800}
  ]})
  insert('self-produced',{kind:'message',role:'system',blocks:[{type:'subagent',id:'w',label:'Sort',state:'completed',startedAt:7200,settledAt:7800}]},'turn','w')
  db.exec("UPDATE journal_items SET producer_parent_ref='provider-x' WHERE item_id='self-produced'")
  insert('reply',{kind:'message',role:'assistant',blocks:[{type:'text',text:'verification'}]},'turn','x')
  insert('test',{kind:'tool-call',name:'shell',state:'completed',input:{command:'gemini -p "review logs"'},output:{head:'do-not-include-this-content'}})
  const childID='87654321-4321-6789-abcd-123456789abc'
  insert('launch',{kind:'tool-call',name:'shell',state:'completed',input:{command:'orca agent launch --agent claude --prompt "check login" --json'},output:{head:JSON.stringify({result:{launch:{outcome:{handle:'orca_session_id:'+childID}}}})}})
  insert('hidden',{kind:'message',role:'assistant',blocks:[{type:'text',text:'do-not-include-this-content'}]},'turn',null,1)
  insert('reasoning',{kind:'message',role:'reasoning',blocks:[{type:'text',text:'do-not-include-this-content'}]})
  insert('last',{kind:'message',role:'assistant',blocks:[{type:'text',text:'result sent'}]})
  db.close()
  {
    const orig=readFileSync(path)
    assert.deepEqual(listChats('ws').map(a=>a.tabId),['tab'])
    assert.deepEqual(listChats('none'),[])
    assert.equal(readChat('c'),null)
    assert.equal(readChat('a',undefined,'other'),null)
    assert.deepEqual(listTurns('a','other'),[])
    assert.equal(readChat('a','old','other'),null)
    assert.equal(readChat('a','unknown'),null)
    assert.equal(readChat('orca_session_id:a','old').summary,'historical')
    const latest=readChat('a',undefined,'ws')
    assert.equal(latest.summary,'result sent')
    assert.equal(latest.state,'working')
    assert.equal(latest.threadId,'thread')
    assert.equal(latest.providerTurnId,'two')
    assert.equal(latest.children.length,3)
    assert.equal(latest.children[0].agent,'gemini')
    assert.equal(latest.children[0].subagent,true)
    assert.equal(latest.children[0].children.length,2)
    assert.equal(latest.children[0].children[0].agent,'claude')
    assert.equal(latest.children[0].children[0].state,'failed')
    const [nested,second]=latest.children[0].children
    assert.deepEqual([nested.task,nested.subagent,nested.started,nested.ended,nested.summary],
      ['Confirm',true,6100,7400,'Missing sample'])
    assert.deepEqual(nested.children.map(x=>[x.task,x.subagent,x.agent,x.state]),[['Parse',true,'claude','cancelled']])
    assert.deepEqual([second.agent,second.task,second.subagent],['gemini','Sort',true])
    assert.equal(latest.children[1].subagent,undefined)
    assert.equal(latest.children[1].state,'done')
    assert.equal(latest.children[1].task,'review logs')
    assert.equal(latest.children[2].detached,true)
    assert.equal(latest.children[2].orcaId,childID)
    assert.equal(latest.children[2].state,'unknown')
    const turns=listTurns('a','ws')
    assert.deepEqual(turns.map(t=>t.childCount),[6,0])
    assert.equal(listTurns('a','ws')[0].state,'working')
    assert(!JSON.stringify({turns,latest}).match(/canary|do-not-include/))
    assert.deepEqual(readFileSync(path),orig)
    setJournalLocale('en')
    assert.match(readChat('a').steps[0].text,/Assigned to/)
    setJournalLocale('zh')
    assert.match(readChat('a').steps[0].text,/分派给/)
    clearJournalCache()
  }
})

test('missing, unsupported, busy and closed WAL stores do not create sidecars',ctx=>{
  const {dir,path}=fixture(ctx)
  assert.deepEqual(listChats('ws'),[])
  assert.equal(focusedTab('ws'),null)
  assert.deepEqual(dispatches('a',100),[])
  assert.deepEqual(readdirSync(dir),[])
  const writer=new DatabaseSync(path)
  writer.exec('CREATE TABLE another_version(a);BEGIN EXCLUSIVE')
  assert.equal(readChat('a'),null)
  writer.exec('ROLLBACK')
  assert.deepEqual(listTurns('a'),[])
  writer.exec('PRAGMA journal_mode=WAL; INSERT INTO another_version VALUES(1)')
  writer.close()
  const files=readdirSync(dir)
  assert.deepEqual(listChats('ws'),[])
  assert.deepEqual(readdirSync(dir),files)
})

test('focused tab is restricted to the selected local profile and workspace',ctx=>{
  const {dir}=fixture(ctx)
  const index=join(dir,'orca-profile-index.json')
  writeFileSync(index,JSON.stringify({activeProfileId:'test-profile'}))
  const profile=join(dir,'profiles','test-profile')
  mkdirSync(profile,{recursive:true})
  const db=new DatabaseSync(join(profile,'profile-state.db'))
  db.exec('CREATE TABLE profile_state_document_parts(domain TEXT,part_key TEXT,payload TEXT)')
  const add=(k,v)=>db.prepare('INSERT INTO profile_state_document_parts VALUES(?,?,?)').run(
    'workspaceSession', JSON.stringify([k,'ws']),JSON.stringify(v))
  add('unifiedTabs',[{id:'t',entityId:'s',contentType:'agent-session',worktreeId:'ws'}])
  add('activeGroupIdByWorktree','g')
  add('tabGroups',[{id:'g',activeTabId:'t',worktreeId:'ws'}])
  db.close()
  assert.equal(focusedTab('ws').entityId,'s')
  assert.equal(focusedTab('other'),null)
  writeFileSync(index,JSON.stringify({activeProfileId:'../test-profile'}))
  assert.equal(focusedTab('ws'),null)
})

test('only direct children of the creator in the requested time range are returned',ctx=>{
  const {dir}=fixture(ctx)
  const db=new DatabaseSync(join(dir,'orchestration.db'))
  db.exec(`
    CREATE TABLE dispatch_contexts(id,assignee_orca_session_id,created_at,dispatched_at,completed_at,status,
      progress_note,termination_reason,task_id,run_id,creator_orca_session_id);
    CREATE TABLE tasks(id,run_id,task_title,status);
    CREATE TABLE worker_dispatches(dispatch_id,start_options);
    CREATE TABLE worker_dock_facts(dispatch_id,settlement,state);
    INSERT INTO tasks VALUES('task','r','review','done');
    INSERT INTO worker_dispatches VALUES('direct','{"agent":"gemini"}');
  `)
  const from=1700000000000
  for(const [id,creator,offset] of [['direct','orca_session_id:a',1],['unknown',null,2],['other','b',3],['old','a',-50],['later','a',1000]]){
    db.prepare("INSERT INTO dispatch_contexts VALUES(?, 'c', ?, NULL,NULL,'completed',NULL,NULL,'task','r',?)").run(id,from+offset,creator)
  }
  db.close()
  const rows=dispatches('a',from,from+100)
  assert.deepEqual(rows.map(r=>r.id),['dispatch:direct'])
  assert.equal(rows[0].agent,'gemini')
  assert.equal(rows[0].verifiedDispatch,true)
})

test('Antigravity background Codex exec follows command state without a separate session',ctx=>{
  const {path}=fixture(ctx)
  const db=new DatabaseSync(path)
  try{
    db.exec(`
      CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,epoch TEXT,last_activity_at INTEGER,last_sequence INTEGER);
      CREATE TABLE agent_session_records(session_id TEXT,record_json TEXT);
      CREATE TABLE agent_session_tabs(tab_id TEXT,session_id TEXT);
      CREATE TABLE journal_items(item_id TEXT,session_id TEXT DEFAULT 'parent',epoch TEXT DEFAULT 'e',provider_turn_id TEXT,
        turn_item_id TEXT,lifecycle_state TEXT,turn_completed_at INTEGER,hidden INTEGER DEFAULT 0,turn_marker INTEGER DEFAULT 0,
        root INTEGER DEFAULT 1,sequence INTEGER,sequence_index INTEGER DEFAULT 0,ordinal INTEGER,
        payload_json TEXT,message_role TEXT,producer_agent_id TEXT,producer_parent_ref TEXT,kind TEXT,subagent_row INTEGER DEFAULT 0);
      INSERT INTO journal_chat_state VALUES('parent','ws','e',8000,3);
      INSERT INTO agent_session_records VALUES('parent','{"provider":"agy","conversationName":"Verify project"}');
      INSERT INTO agent_session_tabs VALUES('current','parent');
      INSERT INTO journal_items(item_id,kind,turn_marker,sequence,ordinal,payload_json)
        VALUES('t','turn',1,1,1,'{"body":{"state":"running","startedAt":1000}}');
    `)
    const tool=state=>JSON.stringify({observedAt:6000,body:{name:'run_command',state,
      input:{commandLine:'codex exec --ephemeral "Check document layout"'},output:{head:'do-not-copy'}}})
    db.prepare("INSERT INTO journal_items(item_id,kind,turn_item_id,sequence,ordinal,payload_json) VALUES('tool','tool-call','t',2,2,?)").run(tool('running'))
    const branch=()=>readChat('parent',undefined,'ws')
    assert.equal(listChats('ws').length,1)
    assert.equal(branch().agent,'antigravity')
    assert.deepEqual(branch().children.map(c=>[c.agent,!!c.subagent,c.task,c.state]),
      [['codex',false,'Check document layout','working']])
    db.prepare("UPDATE journal_items SET payload_json=? WHERE item_id='tool'").run(tool('completed'))
    assert.equal(branch().children[0].state,'done')
    assert.doesNotMatch(JSON.stringify(branch()),/do-not-copy|--ephemeral/)
  }finally{db.close()}
})
