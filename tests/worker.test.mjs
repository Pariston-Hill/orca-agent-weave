import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir,homedir} from 'node:os'
import {mkdtempSync, mkdirSync, readFileSync, rmSync,writeFileSync,appendFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import activate,{snapshot} from '../worker.mjs'
import {orcaHome} from '../paths.mjs'

// The standalone basic-mode fixtures must not read or replace the user's
// workflow graphs when contributors run node --test without a wrapper.
const basicHome=mkdtempSync(join(tmpdir(),'aw-basic-'))
const oldHome={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE}
process.env.HOME=process.env.USERPROFILE=basicHome
assert.equal(homedir(),basicHome)
after(()=>{
  for(const [key,val] of Object.entries(oldHome)){
    if(val===undefined)delete process.env[key]
    else process.env[key]=val
  }
  rmSync(basicHome,{recursive:true,force:true})
})

const workspaceId='identity:test-local'
const agents=[
  {agent:'codex',sessionId:'unit-test-thread',title:'Review layout',state:'working',stateStartedAt:1740000000000},
  {agent:'sample',terminalId:'unit-terminal',title:'Draft notes',state:'blocked',stateStartedAt:1739999999000}
]
function mock(rows=[],visible=agents){
  const calls=[]
  const host={call:async(name,args)=>{
    calls.push(name)
    if(name==='workspace.readContext')return {workspaceId}
    if(name==='agents.list'){assert.deepEqual(args,{workspaceId});return {agents:visible}}
    if(name==='workspace.list')return {workspaces:rows}
    throw Error('Unexpected host call')
  }}
  let request
  activate({host,panels:{handle(name,fn){assert.equal(name,'snapshot');request=fn}}})
  return {calls,request:args=>request({workspaceId,...args})}
}

test('basic mode only requests status and hides IDs, inactive or arbitrary selections',async()=>{
  const {calls,request}=mock()
  const a=await request({})
  assert.equal(a.root.state,'working')
  assert.equal(a.sessions.length,2)
  assert.equal(a.root.task,'Review layout')
  assert(!JSON.stringify(a).includes('unit-'))
  assert.equal((await request({sessionId:a.sessions[1].id})).root.state,'waiting')
  const b=await request({sessionId:'../../other-session',detailed:'true'})
  assert.equal(b.follow,true)
  assert.equal(b.root.children.length,0)
  assert.equal((await request({workspaceId:'other',detailed:true})).root,null)
  assert.deepEqual([...new Set(calls)],['workspace.readContext','agents.list'])
})

test('switching workspaces during a request discards the old response',async()=>{
  let count=0
  const host={call:async n=>n==='workspace.readContext'?{workspaceId:count++?'next':workspaceId}:{agents}}
  assert.equal((await snapshot({host},{workspaceId})).root,null)
  assert.equal((await snapshot({host},{workspaceId},{signal:{aborted:true}})).root,null)
})

test('remote, ambiguous and unknown hosts fail closed to status only',async()=>{
  const local={id:workspaceId,path:tmpdir(),kind:'worktree',projectId:'repo',hostId:'local'}
  for(const workspaces of [[],[{...local,hostId:'ssh:example'}],[{...local,hostId:'runtime:other'}],
    [local,{...local,id:'different'}],[local,local],[{...local,path:'//remote/share'}]]){
    const data=await mock(workspaces).request({detailed:true})
    assert.match(data.notice,/status only/)
    assert.equal(data.root.children.length,0)
  }
})

function fixture(ctx){
  const dir=mkdtempSync(join(tmpdir(),'weave-worker-'))
  const keys=['APPDATA','XDG_CONFIG_HOME','HOME','USERPROFILE','CODEX_HOME','CLAUDE_CONFIG_DIR']
  const save=keys.map(k=>process.env[k])
  ctx.after(()=>{
    keys.forEach((k,i)=>{if(save[i]===undefined)delete process.env[k];else process.env[k]=save[i]})
    rmSync(dir,{recursive:true,force:true})
  })
  for(const key of keys)process.env[key]=dir
  assert.equal(homedir(),dir)
  const home=orcaHome()
  assert(home.startsWith(dir))
  mkdirSync(home,{recursive:true})
  const file=join(home,'agent-session-domain.db')
  const db=new DatabaseSync(file)
  const local={id:workspaceId,kind:'worktree',projectId:'project',path:dir,hostId:'local'}
  try{
    db.exec(`
      CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,epoch TEXT,last_activity_at INTEGER,last_sequence INTEGER);
      CREATE TABLE agent_session_records(session_id TEXT,record_json TEXT);
      CREATE TABLE agent_session_tabs(tab_id TEXT,session_id TEXT);
      CREATE TABLE journal_items(item_id TEXT, session_id TEXT DEFAULT 'id-0001',epoch TEXT DEFAULT 'current',provider_turn_id TEXT,
        turn_item_id TEXT, lifecycle_state TEXT,turn_completed_at INTEGER,hidden INTEGER DEFAULT 0,turn_marker INTEGER DEFAULT 0,
        root INTEGER DEFAULT 1,sequence INTEGER,sequence_index INTEGER DEFAULT 0,ordinal INTEGER,
        payload_json TEXT,message_role TEXT,producer_agent_id TEXT,producer_parent_ref TEXT,kind TEXT,subagent_row INTEGER DEFAULT 0);
      INSERT INTO agent_session_tabs VALUES ('chat','id-0001');
    `)
    db.prepare("INSERT INTO journal_chat_state VALUES('id-0001',?,'current',1740000001000,10)").run('project::'+dir.replaceAll('\\','/'))
    db.prepare("INSERT INTO agent_session_records VALUES('id-0001',?)").run(JSON.stringify({provider:'codex',location:{executionHostId:'local'},conversationName:'Local layout review',providerHandleChain:[{handle:{threadId:'unit-test-thread'}}]}))
    let i=0
    const add=(id,kind,body,turn=null,role=null,session='id-0001')=>{
      ++i
      db.prepare('INSERT INTO journal_items (item_id,kind,sequence,ordinal,turn_item_id,turn_marker,message_role,payload_json,subagent_row,session_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id,kind,i,i,turn,Number(kind==='turn'),role,JSON.stringify({body,observedAt:1740000000000+i*1000}),
          Number(!!body.blocks?.some(b=>b.type==='subagent')),session)
    }
    return {file,local,db,add}
  }catch(error){db.close();throw error}
}

test('confirmed workspace resolves its native journal only after consent, then releases it',async ctx=>{
  const {file,local,db,add}=fixture(ctx)
  try{
    add('older','turn',{state:'completed',startedAt:1739000000000})
    add('prompt','message',{role:'user',blocks:[{type:'text',text:'Check a release'}]},null,'user')
    add('turn','turn',{userItemId:'prompt',state:'running',startedAt:1740000003000})
    add('tool','tool-call',{state:'completed',name:'shell',input:{command:'agy --model gemini-4-neon-low -p "Review the sample"'},output:{head:'never-expose'}},'turn')
  }finally{db.close()}
  const before=readFileSync(file)
  const {request}=mock([local])
  const basic=await request({})
  assert.equal(basic.sessions.length,2)
  assert.equal(basic.root.children.length,0)
  const detailed=await request({detailed:true,locale:'zh'})
  assert.equal(detailed.root.children.length,1)
  assert.equal(detailed.root.children[0].agent,'gemini')
  assert.equal(detailed.root.children[0].state,'done')
  assert.equal(detailed.root.task,'Check a release')
  assert(!JSON.stringify(detailed).match(/never-expose|id-0001|unit-test-thread|--model/))
  const earlier=detailed.sessions.find(t=>t.id.includes('/turn/'))
  assert.match(earlier.title,/历史/)
  const prev=await request({sessionId:earlier.id,detailed:true})
  assert.equal(prev.root.children.length,0)
  assert.equal(prev.follow,false)
  const reset=await request({sessionId:earlier.id,detailed:false})
  assert.equal(reset.root.task,'Review layout')
  assert.deepEqual(readFileSync(file),before)
})

test('native branches reconcile by identity, including under a verified ordinary handoff',async ctx=>{
  const {local,db,add}=fixture(ctx)
  const startedAt=1740000001000
  const label='Check sample'
  const target='12345678-aaaa-bbbb-cccc-000000000001'
  try{
    add('turn','turn',{turnId:'first-turn',state:'running',startedAt})
    const card={type:'subagent',label,startedAt:startedAt+1000}
    add('parallel','message',{blocks:[
      {...card,id:'journal-only',state:'waiting'},
      {...card,id:'card-left',threadId:'thread-left',state:'working'},
      {...card,id:'same-key',state:'failed'}
    ]},'turn','system')
    const receipt=JSON.stringify({ok:true,result:{orcaSessionId:target}})
    add('handoff','tool-call',{name:'shell',state:'completed',
      input:{command:'orca agent launch --agent codex --prompt "Run tests" --json'},output:{head:receipt}},'turn')
    db.prepare("INSERT INTO journal_chat_state SELECT ?,workspace_id,epoch,last_activity_at,last_sequence FROM journal_chat_state WHERE session_id='id-0001'").run(target)
    db.prepare('INSERT INTO agent_session_records VALUES(?,?)').run(target,JSON.stringify({
      provider:'codex',location:{executionHostId:'local'},providerHandleChain:[{handle:{threadId:'linked-thread'}}]
    }))
    add('linked','turn',{turnId:'child-turn',state:'running',startedAt:startedAt+3000},null,null,target)
    add('later','turn',{turnId:'later-turn',state:'running',startedAt:startedAt+8000},null,null,target)
  }finally{db.close()}

  const day=new Date(startedAt),pad=n=>String(n).padStart(2,'0')
  const folder=join(local.path,'sessions',String(day.getFullYear()),pad(day.getMonth()+1),pad(day.getDate()))
  mkdirSync(folder,{recursive:true})
  const event=(type,fields={},offset=1000)=>JSON.stringify({type:'event_msg',timestamp:startedAt+offset,payload:{type,...fields}})
  function transcript(id,parent_thread_id,...events){
    const file=join(folder,'rollout-2025-02-19T21-20-01-'+id+'.jsonl')
    writeFileSync(file,[JSON.stringify({type:'session_meta',payload:{id,parent_thread_id}}),...events].join('\n')+'\n')
    return file
  }
  const rootFile=transcript('unit-test-thread',null,
    event('task_started',{turn_id:'first-turn'},0),
    event('collab_agent_spawn_end',{call_id:'right',new_agent_id:'thread-right',prompt:label,status:'running'}),
    event('collab_agent_spawn_end',{call_id:'left',new_agent_id:'thread-left',prompt:label,status:'completed'}),
    event('item_completed',{item:{id:'same-key',type:'CommandExecution',command:['codex','exec',label],exit_code:0}}))
  transcript('thread-left','unit-test-thread',event('task_started'),
    event('collab_agent_spawn_end',{call_id:'nested',prompt:'Verify icons',status:'cancelled'}))
  transcript('linked-thread',null,event('task_started',{turn_id:'child-turn'},3000),
    event('collab_agent_spawn_end',{call_id:'child',prompt:'Test links',status:'failed'},4000),
    event('task_started',{turn_id:'later-turn'},8000),
    event('collab_agent_spawn_end',{call_id:'other',prompt:'Wrong turn',status:'completed'},9000))
  const {request}=mock([local],[])
  const get=async()=>(await request({detailed:true})).root
  const root=await get()
  assert.equal(root.subagent,false)
  assert.equal(new Set(root.children.map(c=>c.id)).size,6)
  const native=root.children.filter(c=>c.subagent)
  assert.deepEqual(native.map(c=>c.state),['waiting','done','failed','working'])
  assert(native.every(c=>c.agent==='codex' && c.task===label))
  assert.deepEqual(native[1].children.map(c=>[c.subagent,c.state,c.task]),[[true,'cancelled','Verify icons']])
  const ordinary=root.children.filter(c=>!c.subagent)
  assert.deepEqual(ordinary.map(c=>[c.subagent,c.task,c.state]),[[false,label,'done'],[false,'Run tests','working']])
  assert.deepEqual(ordinary[1].children.map(c=>[c.subagent,c.task,c.state]),[[true,'Test links','failed']])
  assert.doesNotMatch(JSON.stringify(root),/thread-|journal-only|same-key|Wrong turn|12345678-aaaa/)
  appendFileSync(rootFile,event('collab_waiting_end',{statuses:{'thread-right':'completed'}},5000)+'\n')
  const changed=(await get()).children.find(c=>c.id===native[3].id)
  assert.equal(changed.state,'done')
  assert.equal(changed.ended,startedAt+5000)
})

function orchestrated(ctx,variant=''){
  const {local,db,add}=fixture(ctx)
  const start=1740000000000
  const workspace='project::'+local.path.replaceAll('\\','/')
  try{
    db.exec("UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.state','running')")
    db.prepare("INSERT INTO journal_chat_state VALUES('owner',?,'current',?,10)").run(variant==='other workspace'?'foreign':workspace,start)
    db.prepare("INSERT INTO agent_session_records VALUES('owner',?)").run(JSON.stringify({
      provider:'agy',conversationName:'Coordinate review',location:{executionHostId:'local'},lastTurn:{state:'running'}
    }))
    db.exec("INSERT INTO agent_session_tabs VALUES('lead','owner')")
    if(variant==='no worker tab'||variant==='unrelated host')db.exec("UPDATE agent_session_tabs SET tab_id=NULL WHERE session_id='id-0001'")
    add('lead-turn','turn',{state:'running',startedAt:start},null,null,'owner')
    if(variant==='redispatched'||variant==='completed before dispatch'){
      add('old-worker-turn','turn',{state:'completed',startedAt:start+1600,completedAt:start+(variant==='redispatched'?2700:3000)})
      add('old-worker-message','message',{blocks:[{type:'text',text:'Previous result'}]},'old-worker-turn','assistant')
    }
    if(variant!=='completed before dispatch')add('worker-turn','turn',{state:'running',startedAt:start+4000})
    if(variant==='redispatched'){
      add('new-worker-message','message',{blocks:[{type:'text',text:'Checking the next phase'}]},'worker-turn','assistant')
    }
    if(variant==='new parent turn')add('next','turn',{state:'running',startedAt:start+5000},null,null,'owner')
    if(variant==='reused worker')add('next','turn',{state:'running',startedAt:start+5000})
    if(variant==='outside display budget')add('cards','message',{blocks:Array.from({length:80},(_,i)=>({
      type:'subagent',id:'child-'+i,label:'Check',state:'working',startedAt:start+1000
    }))},'lead-turn','system','owner')
  }finally{db.close()}
  const routes=new DatabaseSync(join(orcaHome(),'orchestration.db'))
  try{
    routes.exec(`
      CREATE TABLE dispatch_contexts(id,assignee_orca_session_id,created_at,dispatched_at,completed_at,status,
        progress_note,termination_reason,task_id,run_id,creator_orca_session_id,creator_dispatch_id);
      CREATE TABLE runs(id,coordinator_orca_session_id);
      CREATE TABLE tasks(id,run_id,task_title,status);
      CREATE TABLE worker_dispatches(dispatch_id,start_options);
      INSERT INTO runs VALUES('run','owner');
      INSERT INTO tasks VALUES('task','run','Review routes','working');
      INSERT INTO worker_dispatches VALUES('direct','{"agent":"codex"}');
    `)
    if(variant!=='missing forward data')routes.exec('CREATE TABLE worker_dock_facts(dispatch_id,settlement,state)')
    const assign=routes.prepare("INSERT INTO dispatch_contexts VALUES(?,'orca_session_id:id-0001',?,NULL,NULL,'running',NULL,NULL,'task','run',?,NULL)")
    assign.run('direct',start+3000,variant==='coordinator only'?null:'orca_session_id:owner')
    if(variant==='redispatched'){
      routes.exec("INSERT INTO tasks VALUES('first','run','Earlier phase','completed')")
      routes.exec("INSERT INTO worker_dispatches VALUES('previous','{\"agent\":\"codex\"}')")
      routes.prepare("INSERT INTO dispatch_contexts VALUES('previous','id-0001',?,NULL,?,'completed','Previous result',NULL,'first','run','owner',NULL)").run(start+1000,start+2700)
    }
    if(variant==='ambiguous')assign.run('duplicate',start+3100,'other-creator')
  }finally{routes.close()}
  const {request}=mock([local],[
    {agent:'agy',sessionId:'owner',state:'working',stateStartedAt:start},
    {agent:'codex',sessionId:variant==='unrelated host'?'another-worker':'id-0001',state:'working',stateStartedAt:start+4000}
  ])
  return {workspace,request}
}

test('auto-follow shows the Antigravity sender and ordinary Codex worker only in local details',async ctx=>{
  const {workspace,request}=orchestrated(ctx)
  const basic=await request({locale:'zh'})
  assert.equal(basic.root.agent,'codex')
  assert.equal(basic.root.children.length,0)
  assert.match(basic.notice,/按最近活动显示/)
  const auto=await request({detailed:true,locale:'zh'})
  assert.equal(auto.follow,true)
  assert.match(auto.notice,/发起方/)
  assert.equal(auto.root.agent,'antigravity')
  assert.deepEqual(auto.root.children.map(c=>[c.agent,c.subagent,c.task]),[['codex',false,'Review routes']])
  assert.doesNotMatch(JSON.stringify(auto),/orca_session_id|id-0001|lead-turn|worker-turn/)
  const worker=auto.sessions.find(s=>s.agent==='codex')
  const pinned=await request({detailed:true,sessionId:worker.id})
  assert.equal(pinned.follow,false)
  assert.equal(pinned.root.agent,'codex')
  const profile=join(orcaHome(),'profiles','local-default')
  mkdirSync(profile,{recursive:true})
  const focus=new DatabaseSync(join(profile,'profile-state.db'))
  try{
    focus.exec('CREATE TABLE profile_state_document_parts(domain TEXT,part_key TEXT,payload TEXT)')
    const put=focus.prepare("INSERT INTO profile_state_document_parts VALUES('workspaceSession',?,?)")
    put.run(JSON.stringify(['unifiedTabs',workspace]),JSON.stringify([{id:'chat',entityId:'id-0001',worktreeId:workspace}]))
    put.run(JSON.stringify(['activeTabIdByWorktree',workspace]),JSON.stringify('chat'))
  }finally{focus.close()}
  const focused=await request({detailed:true})
  assert.equal(focused.root.agent,'codex')
  assert.equal(focused.follow,true)
  assert.equal(focused.notice,'')
})

test('auto-follow resolves a worker without a tab by exact session ID',async ctx=>{
  const {request}=orchestrated(ctx,'no worker tab')
  const auto=await request({detailed:true})
  assert.equal(auto.root.agent,'antigravity')
  assert.match(auto.notice,/assigned this task/)
  assert.deepEqual(auto.root.children.map(c=>[c.agent,c.subagent]),[['codex',false]])
})

test('two verified assignments to one worker keep separate results and follow the current submission',async ctx=>{
  const {request}=orchestrated(ctx,'redispatched')
  const auto=await request({detailed:true})
  assert.equal(auto.root.agent,'antigravity')
  const owner=auto.sessions.find(s=>s.agent==='antigravity')
  const pinned=await request({detailed:true,sessionId:owner.id})
  assert.equal(pinned.follow,false)
  assert.deepEqual(pinned.root,auto.root)
  const children=auto.root.children
  assert.deepEqual(children.map(c=>[c.agent,c.subagent,c.task,c.state,c.summary]),[
    ['codex',false,'Earlier phase','done','Previous result'],
    ['codex',false,'Review routes','working','Checking the next phase']
  ])
  assert.notEqual(children[0].id,children[1].id)
  assert.equal(children[1].ended,undefined)
  assert.doesNotMatch(JSON.stringify(auto),/old-worker-turn|worker-turn|dispatch:|id-0001/)
})

test('auto-follow rejects stale, ambiguous, unverified or invisible dispatches',async ctx=>{
  for(const variant of ['other workspace','unrelated host','coordinator only','ambiguous','new parent turn','reused worker','completed before dispatch','missing forward data','outside display budget']){
    await ctx.test(variant,async t=>{
      const {request}=orchestrated(t,variant)
      const result=await request({detailed:true})
      assert.equal(result.root.agent,'codex')
      assert.equal(result.follow,true)
      assert.doesNotMatch(result.notice,/assigned this task/)
    })
  }
})

test('Details retain observed parallel and nested subagents only for the same dispatch and authorized turn',async ctx=>{
  const {request}=orchestrated(ctx,'redispatched')
  const db=new DatabaseSync(join(orcaHome(),'agent-session-domain.db'))
  const routes=new DatabaseSync(join(orcaHome(),'orchestration.db'))
  const start=1740000000000
  const card=(id,state,extra={})=>({id,type:'subagent',label:'Same task',startedAt:start+1800,state,...extra})
  const cards=(turn,blocks)=>db.prepare(`INSERT INTO journal_items
    (item_id,kind,sequence,ordinal,turn_item_id,message_role,payload_json,subagent_row)
    VALUES(?,'message',10,10,?,'system',?,1)`).run('cards-'+turn,turn,JSON.stringify({body:{blocks}}))
  try{
    // First poll only sees the initial assignment and its real call graph.
    const next=routes.prepare("SELECT * FROM dispatch_contexts WHERE id='direct'").get()
    routes.exec("DELETE FROM dispatch_contexts WHERE id='direct'")
    db.exec("UPDATE journal_items SET hidden=1 WHERE item_id='worker-turn'")
    cards('old-worker-turn',[card('call-a','completed'),card('call-b','failed'),
      card('call-c','completed',{parentAgentId:'call-a'}),card('call-pending','working')])
    const first=await request({detailed:true})
    assert.equal(first.root.agent,'antigravity')
    const branch=first.root.children[0]
    assert.equal(branch.children.length,3)
    assert.equal(branch.children[0].children.length,1)
    // Same receiver and call ID, but a different phase. Its plain dispatch
    // row no longer includes the old provider subtree on the next poll.
    db.exec("UPDATE journal_items SET hidden=0 WHERE item_id='worker-turn'")
    db.exec("UPDATE journal_chat_state SET last_sequence=11 WHERE session_id='id-0001'")
    routes.prepare('INSERT INTO dispatch_contexts VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(next))
    cards('worker-turn',[card('call-a','working',{label:'New phase check',startedAt:start+5000})])
    const second=await request({detailed:true})
    const [previous,current]=second.root.children
    assert.equal(previous.id,branch.id)
    assert.notEqual(current.id,previous.id)
    assert.deepEqual(previous.children,branch.children)
    assert.deepEqual(current.children.map(c=>[c.task,c.state,c.children.length]),[['New phase check','working',0]])
    assert.doesNotMatch(JSON.stringify(second),/call-a|call-b|call-c|call-pending|lead-turn|dispatch:|id-0001/)
    // Releasing permission and granting it again cannot revive old details.
    const basic=await request({detailed:false})
    assert.equal(basic.root.children.length,0)
    const fresh=await request({detailed:true})
    assert.equal(fresh.root.children[0].children.length,0)
    assert.equal(fresh.root.children[1].children.length,1)
  }finally{db.close();routes.close()}
})

test('A late parent reference moves a child once and a new root turn starts empty',async ctx=>{
  const {local,db,add}=fixture(ctx)
  const {request}=mock([local],[])
  const sub={id:'nested-private',type:'subagent',label:'Verify',state:'completed'}
  try{
    add('first-private','turn',{state:'running',startedAt:1740000000000})
    add('first-card','message',{blocks:[sub]},'first-private','system')
    const first=await request({detailed:true})
    assert.equal(first.root.children.length,1)
    add('late-parent','message',{blocks:[
      {...sub,id:'parent-private',label:'Plan'},
      {...sub,parentAgentId:'parent-private'}
    ]},'first-private','system')
    const linked=await request({detailed:true})
    assert.equal(linked.root.id,first.root.id)
    assert.equal(linked.root.children.length,1)
    assert.equal(linked.root.children[0].children[0].id,first.root.children[0].id)
    add('next-private','turn',{state:'running',startedAt:1740000020000})
    db.exec("UPDATE journal_chat_state SET last_sequence=20")
    const next=await request({detailed:true})
    assert.equal(next.selectedId,first.selectedId)
    assert.notEqual(next.root.id,first.root.id)
    assert.deepEqual(next.root.children,[])
    assert.doesNotMatch(JSON.stringify([linked,next]),/-private/)
  }finally{db.close()}
})

test('Basic mode preserves the current assignment separately from a reused tab title',async()=>{
  const visible=[
    {agent:'agy',sessionId:'main-private',title:'antigravity',state:'running',stateStartedAt:1740000000000},
    {agent:'codex',sessionId:'worker-private',title:'Earlier assignment',state:'running',
     stateStartedAt:1740000001000,task:{title:'Verify layout'}}
  ]
  const {request,calls}=mock([],visible)
  const a=await request({})
  const [parent,worker]=a.sessions
  assert.equal(a.statusOnly,true)
  assert.deepEqual([parent.agent,parent.assignment,worker.title,worker.assignment],['antigravity','','Earlier assignment','Verify layout'])
  assert.equal(worker.stable,true)
  assert.equal(worker.stateAt,1740000001000)
  visible[1].task.title='Verify navigation'
  const b=await request({sessionId:parent.id})
  assert.equal(b.sessions[1].id,worker.id)
  assert.equal(b.sessions[1].assignment,'Verify navigation')
  assert.equal(b.root.agent,'antigravity')
  assert.equal(b.root.children.length,0,'view grouping must not create a real call in the worker')
  assert.doesNotMatch(JSON.stringify(b),/main-private|worker-private/)
  assert.deepEqual([...new Set(calls)],['workspace.readContext','agents.list'])
})
