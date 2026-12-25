import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {mkdtempSync, mkdirSync, readFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import activate,{snapshot} from '../worker.mjs'
import {orcaHome} from '../paths.mjs'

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

test('confirmed workspace resolves its native journal only after consent, then releases it',async ctx=>{
  const dir=mkdtempSync(join(tmpdir(),'weave-worker-'))
  const keys=['APPDATA','XDG_CONFIG_HOME','HOME','USERPROFILE','CODEX_HOME','CLAUDE_CONFIG_DIR']
  const save=keys.map(k=>process.env[k])
  ctx.after(()=>{
    keys.forEach((k,i)=>{if(save[i]===undefined)delete process.env[k];else process.env[k]=save[i]})
    rmSync(dir,{recursive:true,force:true})
  })
  for(const key of keys)process.env[key]=dir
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
    const add=(id,kind,body,turn=null,role=null)=>{
      ++i
      db.prepare('INSERT INTO journal_items (item_id,kind,sequence,ordinal,turn_item_id,turn_marker,message_role,payload_json) VALUES (?,?,?,?,?,?,?,?)')
        .run(id,kind,i,i,turn,Number(kind==='turn'),role,JSON.stringify({body,observedAt:1740000000000+i*1000}))
    }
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
