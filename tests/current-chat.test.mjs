import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {tmpdir,homedir} from 'node:os'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {workKey,keyFor,rail} from '../current/rail.mjs'
import {taskLabel} from '../current/delegate.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const home=mkdtempSync(join(tmpdir(),'trace-local-test-'))
process.env.USERPROFILE=process.env.HOME=process.env.APPDATA=process.env.XDG_CONFIG_HOME=home
assert.equal(homedir(),home)
const {orcaHome}=await import('../paths.mjs')
const app=orcaHome()
assert.equal(app,process.platform==='darwin'?join(home,'Library','Application Support','Orca'):join(home,'Orca'))
// Exercise the public worker's routing and workspace guard on every request.
const {snapshot}=await import('../worker.mjs')
const {currentLayout}=await import('../current/source.mjs')
const profile=join(app,'profiles','local-default')
mkdirSync(profile,{recursive:true})
const l=new DatabaseSync(join(profile,'profile-state.db'))
const db=new DatabaseSync(join(app,'agent-session-domain.db'))
test.after(()=>{l.close();db.close();rmSync(home,{recursive:true,force:true})})
l.exec("CREATE TABLE profile_state_document_parts(domain TEXT,part_key TEXT UNIQUE,payload TEXT)")
db.exec(`CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,epoch TEXT,last_activity_at INTEGER,last_sequence INTEGER);
CREATE TABLE agent_session_records(session_id TEXT UNIQUE,record_json TEXT);
CREATE TABLE agent_session_tabs(tab_id TEXT,session_id TEXT);
CREATE TABLE journal_items(item_id TEXT,session_id TEXT,epoch TEXT DEFAULT '1',provider_turn_id TEXT,
 turn_item_id TEXT,lifecycle_state TEXT,turn_completed_at INTEGER,hidden INTEGER DEFAULT 0,turn_marker INTEGER DEFAULT 0,
 root INTEGER DEFAULT 1,sequence INTEGER,sequence_index INTEGER DEFAULT 0,ordinal INTEGER,payload_json TEXT,message_role TEXT,
 producer_agent_id TEXT,producer_parent_ref TEXT,kind TEXT,subagent_row INTEGER DEFAULT 0);`)
const now=Date.now()-30000
function fixture(tag){
  const cwd=join(home,'fixture-'+tag),id='identity:'+tag,ws='local::'+cwd
  const field=(k,value)=>l.prepare("INSERT OR REPLACE INTO profile_state_document_parts VALUES ('workspaceSession',?,?)")
    .run(JSON.stringify([k,ws]),JSON.stringify(value))
  const sid=n=>tag+'-private-session-'+n,tid=n=>tag+'-private-tab-'+n
  const host={agents:[],list:{workspaces:[{id,kind:'worktree',hostId:'local',path:cwd,projectId:'local'}]}}
  function layout(focus=1,split=false){
    field('unifiedTabs',[1,2,3].map(i=>({id:tid(i),entityId:sid(i),groupId:i===2&&split?'b':'a',
      worktreeId:ws,executionHostId:'local',contentType:i===3?'editor':'agent-session',
      agentSessionAgent:'antigravity',label:'标题'+i})))
    field('activeGroupIdByWorktree',split&&focus===2?'b':'a')
    field('activeTabIdByWorktree',tid(focus))
    field('tabGroups',[{id:'a',activeTabId:tid(split?1:focus)},{id:'b',activeTabId:tid(2)},{id:'stale',activeTabId:tid(3)}])
    const first={type:'leaf',groupId:'a'}
    field('tabGroupLayouts',split?{type:'split',direction:'horizontal',first,second:{type:'leaf',groupId:'b'}}:first)
  }
  layout()
  const thread=n=>sid(n)+'-provider'
  for(const n of [1,2]){
    db.prepare("INSERT INTO journal_chat_state VALUES (?,?, '1', ?, 1)").run(sid(n),ws,now)
    db.prepare("INSERT INTO agent_session_tabs VALUES (?,?)").run(tid(n),sid(n))
    db.prepare("INSERT INTO agent_session_records VALUES (?,?)").run(sid(n),JSON.stringify({provider:'antigravity',
      location:{workspaceId:ws,executionHostId:'local'},providerHandleChain:[{handle:{nativeId:thread(n)}}],
      conversationName:'旧对话'+n,lastTurn:{state:'running'}}))
    host.agents.push({agent:'agy',title:'antigravity',sessionId:'orca_session_id:'+sid(n),state:'working',stateStartedAt:now})
  }
  let seq=0
  const insert=(n,mid,body,turn=null,sub=false)=>{
    db.prepare(`INSERT INTO journal_items(item_id,session_id,turn_item_id,lifecycle_state,turn_completed_at,turn_marker,
    sequence,ordinal,payload_json,message_role,kind,subagent_row) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(mid,sid(n),turn,body.state||null,body.completedAt||null,+(body.kind==='turn'),++seq,seq,
        JSON.stringify({body,observedAt:now+seq}),body.role||null,body.kind,+sub)
  }
  const begin=(n,num,task,done=false)=>{
    const turn='marker-'+num
    insert(n,'u'+num,{kind:'message',role:'user',blocks:[{type:'text',text:task}]})
    insert(n,turn,{kind:'turn',turnId:'p'+num,userItemId:'u'+num,state:done?'completed':'running',
      startedAt:now+1000*num,completedAt:done?now+1000*num+500:undefined})
    return turn
  }
  async function get(detail=false,locale='zh'){
    const api={host:{call:async method=>{
      if(method==='workspace.readContext')return {workspaceId:id}
      if(method==='workspace.list')return host.list
      if(method==='agents.list')return {agents:host.agents}
      throw Error(method)
    }}}
    const view=await snapshot(api,{workspaceId:id,detailed:detail,locale,currentChat:true})
    // Orca rejects undefined values even inside nested tasks and steps.
    assert.deepEqual(view,JSON.parse(JSON.stringify(view)))
    return view
  }
  return {id,ws,cwd,begin,get,layout,host,sid,thread,insert}
}
test('Visible native requests appear while working, never the hidden chat or old turn',async()=>{
  const {begin,get,layout,insert,ws}=fixture('chat')
  assert.equal(currentLayout([ws]).tabs.length,1)
  begin(1,0,'PRIVATE OLD PROMPT',true)
  const turn=begin(1,1,'请核对实验表格与正文')
  begin(2,1,'核对春季展览日期')
  insert(1,'child',{kind:'message',role:'system',blocks:[{type:'subagent',id:'sub-one',state:'working',label:'复核表格数值'}]},turn,true)
  insert(1,'subchild',{kind:'message',role:'system',blocks:[{type:'subagent',id:'sub-two',parentAgentId:'sub-one',state:'working',description:'校对小数位数'}]},turn,true)
  insert(1,'reply',{kind:'message',role:'assistant',blocks:[{type:'text',text:'PRIVATE REPLY'}]},turn)
  const a=await get()
  assert.equal(a.panes.length,1)
  const node=a.panes[0].turns[0]
  assert.equal(node.task,'核对实验表格与正文')
  assert.equal(node.state,'working')
  assert.equal(node.children[0].task,'复核表格数值')
  assert.equal(node.children[0].children[0].task,'校对小数位数')
  assert.doesNotMatch(JSON.stringify(a),/PRIVATE|展览|private-|marker|sub-one|provider|标题2/)
  assert.match(JSON.stringify(await get(true)),/PRIVATE REPLY/)
  assert.doesNotMatch(JSON.stringify(await get()),/PRIVATE/)
  layout(2)
  const b=await get()
  assert.equal(b.panes[0].turns[0].task,'核对春季展览日期')
  assert.doesNotMatch(JSON.stringify(b),/表格/)
  layout(2,true)
  const split=await get()
  assert.equal(split.panes.length,2)
  assert.deepEqual(split.panes.map(p=>p.position),['左侧','右侧'])
  assert.equal(split.focusedPaneId,b.panes[0].id)
  layout(1)
  assert.equal((await get()).panes[0].turns[0].id,node.id)
  layout(3)
  assert.deepEqual((await get()).panes,[])
})
test('The same title submitted again appends, completion and polls update in place',async()=>{
  const {get,begin,host,sid}=fixture('repeat')
  const turn=begin(1,1,'检查页面布局')
  const first=(await get()).panes[0].turns[0]
  db.prepare("UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.state','completed','$.body.completedAt',?),turn_completed_at=? WHERE session_id=? AND item_id=?")
    .run(now+1500,now+1500,sid(1),turn)
  host.agents[0].state='done'
  const next=(await get()).panes[0].turns
  assert.equal(next[0].id,first.id)
  assert.equal(next[0].state,'done')
  begin(1,2,'检查页面布局')
  host.agents[0].state='working'
  const current=(await get()).panes[0].turns
  assert.equal(current.length,2)
  assert.notEqual(current[0].id,current[1].id)
  assert.equal(current[1].state,'working')
  assert.deepEqual((await get()).panes[0].turns,current)
})
test('Per-chat hooks and actual background launches are bound to the correct split pane',async()=>{
  const {begin,cwd,get,layout,thread}=fixture('hooks')
  layout(2,true)
  const key=workKey(cwd),owner=hash(thread(1)),child=hash('child')
  const starts=join(home,'.agent-weave','starts-v1',key)
  mkdirSync(join(starts,owner),{recursive:true})
  const main={v:1,key,owner,root:owner,turns:[{id:'1'.repeat(32),at:now+1000,title:'检查实验数据',flows:['a'.repeat(32)]}]}
  writeFileSync(join(starts,owner+'.json'),JSON.stringify(main))
  writeFileSync(join(starts,owner,child+'.json'),'{}')
  writeFileSync(join(starts,child+'.json'),JSON.stringify({...main,owner:child,turns:[{id:'2'.repeat(32),at:now+1010,title:'审查数据来源'}]}))
  const base=join(home,'.agent-weave','live-v1')
  mkdirSync(join(base,key),{recursive:true})
  writeFileSync(join(base,'ready'),'')
  const run='f'.repeat(32)
  writeFileSync(join(base,key,run+'.json'),JSON.stringify({v:1,key,run,flow:'a'.repeat(32),from:'antigravity',to:'codex',at:Date.now(),started:now+1100,
    title:'核对所有数字',state:'working',steps:[],children:[]}))
  begin(2,1,'核实文献')
  const a=await get()
  assert.equal(a.panes[0].turns.length,1)
  assert.equal(a.panes[0].turns[0].task,'检查实验数据')
  assert.deepEqual(a.panes[0].turns[0].children.map(c=>c.task),['审查数据来源','核对所有数字'])
  assert.equal(a.panes[1].turns[0].children.length,0)
  begin(1,1,'检查实验数据')
  const b=await get()
  assert.equal(b.panes[0].turns.length,1)
  assert.equal(a.panes[0].turns[0].id,b.panes[0].turns[0].id)
  assert.doesNotMatch(JSON.stringify(b),/private-|f{32}|a{32}/)
})
test('An unknown layout cannot leak multiple active chats, private data or prior request text',async()=>{
  const {host,get,begin}=fixture('none')
  begin(2,1,'PRIVATE OLD PROMPT')
  host.list.workspaces[0].hostId='remote'
  assert.deepEqual((await get()).panes,[])
  const dir=join(home,'.agent-weave','rails-v1')
  mkdirSync(dir,{recursive:true})
  for(const file of readdirSync(dir))assert.doesNotMatch(readFileSync(join(dir,file),'utf8'),/PRIVATE|private-|marker-|sub-one/)
  for(const x of ['正在处理当前请求','本轮请求','token=abcdefghijklmnopqrstuvwxyz','当前任务','antigravity'])assert.equal(taskLabel(x,'antigravity'),'')
})
test('Long rails keep older nodes and have stable IDs when the panel reopens',()=>{
  const scope=keyFor('many')
  for(let i=0;i<60;i++){
    const id=keyFor(i)
    rail({scope,live:{native:id,id,task:'任务'+i,started:now+i,agent:'codex',state:'done',children:[],steps:[]}})
  }
  assert.equal(rail({scope}).turns.length,60)
  assert.equal(rail({scope}).turns[0].task,'任务0')
})
test('Four local workspaces sharing a path keep their exact layout IDs and reject unowned runs',async()=>{
  const {host,cwd,ws,get,id,begin}=fixture('shared')
  const suffix='::workspace:second'
  const ids=[ws,ws+suffix,ws+'::workspace:third',ws+'::workspace:fourth']
  host.list.workspaces=ids.map(value=>({id:value,hostId:'local',kind:'worktree',path:cwd,projectId:'local'}))
  const {localWorkspace}=await import('../current/workspace.mjs')
  for(const value of ids)assert.deepEqual(localWorkspace(host.list,value).ids,[value])
  // Reuse our fixture host's identity key as an extra shared folder with its own layout.
  host.list.workspaces.push({...host.list.workspaces[0],id})
  const src=l.prepare("SELECT part_key,payload FROM profile_state_document_parts WHERE part_key LIKE ?").all('%fixture-shared%')
  for (const row of src){
    const [key,workspace]=JSON.parse(row.part_key)
    if(workspace!==ws)continue
    const value=JSON.parse(row.payload)
    if(key==='unifiedTabs')for(const tab of value)tab.worktreeId=id
    l.prepare("INSERT INTO profile_state_document_parts VALUES ('workspaceSession',?,?)").run(JSON.stringify([key,id]),JSON.stringify(value))
  }
  db.prepare("UPDATE journal_chat_state SET workspace_id=? WHERE workspace_id=?").run(id,ws)
  db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.location.workspaceId',?) WHERE json_extract(record_json,'$.location.workspaceId')=?").run(id,ws)
  begin(1,1,'[Image #1] [Image #2] 这个图上有没有拼写错误？')
  const view=await get()
  assert.equal(view.panes.length,1)
  assert.equal(view.panes[0].turns[0].task,'检查图是否包含拼写错误')
  assert.equal(localWorkspace(host.list,id).shared,true)
})
test('Attachment tokens, empty provider captions and secrets are never a title',()=>{
  assert.equal(taskLabel('[Image #1] [Image #2] 请核对表格与实验数据。'),'核对表格与实验数据')
  assert.equal(taskLabel('请核查 P0/P1 项目'),'核查 P0/P1 项目')
  assert.equal(taskLabel('请检查日志 password=not-for-display'),'')
  assert.equal(taskLabel('请比较这两个文档。\n## My request:\n请说明文档修改进度'),'说明文档修改进度')
})

function handoffFixture(tag){
  const f=fixture(tag)
  const {sid,host,begin}=f
  begin(1,1,'核对第一页',true)
  begin(2,1,'不可见的另一个聊天')
  host.agents[0].state='done'
  f.switchProvider=()=>{
    const chain=[{handle:{agent:'antigravity',nativeId:f.thread(1)}},
      {handle:{agent:'codex',threadId:'fixture-codex-thread'}}]
    db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.provider','codex','$.providerHandleChain',json(?)) WHERE session_id=?")
      .run(JSON.stringify(chain),sid(1))
    Object.assign(host.agents[0],{agent:'codex',title:'Codex'})
  }
  return f
}
test('Changing the provider alone must not relabel or duplicate a completed Gemini turn',async()=>{
  const {get,switchProvider}=handoffFixture('switch-only')
  const before=(await get()).panes[0]
  assert.equal(before.turns[0].agent,'antigravity')
  switchProvider()
  const after=(await get()).panes[0]
  assert.equal(after.id,before.id)
  assert.equal(after.turns.length,1)
  assert.deepEqual(after.turns.map(({id,agent,task,state})=>[id,agent,task,state]),
    [[before.turns[0].id,'antigravity','核对第一页','done']])
})
test('A host-first handoff must not insert a second provisional turn when journal metadata catches up',async()=>{
  const {get,switchProvider,begin,host}=handoffFixture('switch-lag')
  const original=(await get()).panes[0].turns[0]
  Object.assign(host.agents[0],{agent:'codex',state:'working',stateStartedAt:now+2000,
    task:{title:'编写演示大纲'}})
  const first=(await get()).panes[0].turns
  assert.equal(first.length,2)
  assert.equal(first[1].task,'编写演示大纲')
  switchProvider()
  begin(1,2,'编写演示大纲')
  const updated=(await get()).panes[0].turns
  assert.deepEqual(updated.map(t=>[t.id,t.agent,t.state]),[
    [original.id,'antigravity','done'],[first[1].id,'codex','working']])
})
test('A fresh submission can supply a handoff title before the next marker arrives',async()=>{
  const {get,switchProvider,begin,host,sid}=handoffFixture('switch-title')
  await get()
  switchProvider()
  Object.assign(host.agents[0],{state:'working',stateStartedAt:now+2000})
  const update=db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.at',?,'$.lastTurn.prompt',?) WHERE session_id=?")
  update.run(now+1000,'核对第一页',sid(1))
  const waiting=(await get()).panes[0].turns
  assert.equal(waiting.length,1)
  assert.equal(waiting[0].task,'核对第一页')
  update.run(now+2000,'请检查第二页的格式',sid(1))
  const next=(await get()).panes[0].turns.at(-1)
  assert.equal(next.task,'检查第二页的格式')
  assert.notEqual(next.id,waiting[0].id)
  begin(1,2,'请检查第二页的格式')
  const confirmed=(await get()).panes[0].turns
  assert.equal(confirmed.length,2)
  assert.equal(confirmed[1].id,next.id)
  assert.equal(confirmed[1].task,next.task)
})
test('Gemini to GPT survives strict JSON transfer while the next turn is pending, running and completed',async()=>{
  const {get,switchProvider,begin,host,sid,layout}=handoffFixture('switch-running')
  const inspect=async()=>{
    const snapshot=await get()
    assert.equal(snapshot.panes.length,1)
    assert.doesNotMatch(JSON.stringify(snapshot),/不可见|fixture-codex-thread|private-session/)
    return snapshot.panes[0]
  }
  const before=await inspect()
  switchProvider()
  Object.assign(host.agents[0],{state:'working',stateStartedAt:now+2000,task:{summary:'设计分步演示'}})
  const waiting=await inspect()
  assert.equal(waiting.turns.length,2)
  assert.equal(waiting.turns[1].task,'设计分步演示')
  const marker=begin(1,2,'设计分步演示')
  const running=await inspect()
  assert.equal(running.id,before.id)
  assert.equal(running.turns[1].id,waiting.turns[1].id)
  assert.deepEqual(running.turns.map(t=>[t.agent,t.task,t.state]),
    [['antigravity','核对第一页','done'],['codex','设计分步演示','working']])
  db.prepare("UPDATE journal_items SET payload_json=json_set(payload_json,'$.body.state','completed','$.body.completedAt',?),turn_completed_at=? WHERE session_id=? AND item_id=?")
    .run(now+2500,now+2500,sid(1),marker)
  host.agents[0].state='done'
  layout(2)
  await get()
  layout(1)
  const finished=await inspect()
  assert.deepEqual(finished.turns.map(t=>t.id),[before.turns[0].id,running.turns[1].id])
  assert.deepEqual(finished.turns.map(t=>t.state),['done','done'])
})
test('GPT child cards keep a single branch and their launch brief when the chat provider catches up',async()=>{
  const {get,begin,insert,host,switchProvider}=handoffFixture('switch-child')
  await get()
  Object.assign(host.agents[0],{agent:'codex',state:'working',stateStartedAt:now+2000})
  const turn=begin(1,2,'校对排版')
  const card=(key,fields)=>insert(1,key,{kind:'message',role:'system',blocks:[
    {type:'subagent',id:'review',...fields}
  ]},turn,true)
  card('launch',{state:'working',agentType:'worker',model:'openai/GPT-6.3-Astra',
    label:'Codex 子任务',prompt:'请核对表格与正文。'})
  const branches=async()=>(await get()).panes[0].turns.at(-1).children
  const first=await branches()
  assert.deepEqual(first.map(c=>[c.agent,c.task,c.state]),[['codex','核对表格与正文','working']])
  switchProvider()
  card('update',{state:'working',label:'Codex subtask'})
  assert.deepEqual(await branches(),first)
  card('finish',{state:'completed',label:'worker',lastMessage:'PRIVATE RESULT'})
  const done=await branches()
  assert.deepEqual(done.map(c=>[c.id,c.task,c.state]),[[first[0].id,'核对表格与正文','done']])
  assert.doesNotMatch(JSON.stringify(done),/PRIVATE/)
})
test('Native child titles prefer explicit briefs, then a sanitized prompt when only a role is supplied',async()=>{
  const {get,begin,insert,switchProvider}=handoffFixture('child-briefs')
  switchProvider()
  const turn=begin(1,2,'整理说明文档')
  const cards=[
    {task:{title:'核对目录',summary:'核对所有章节'},prompt:'阅读目录和章节'},
    {task:{summary:'统一引用格式'}},
    {task:{description:'更新插图编号'}},
    {title:'校对标点'},
    {label:'核对页码',prompt:'检查每份文档中的页码'},
    {label:'explorer',prompt:'请检查附录。'},
    {model:'GPT-6.3-Astra',label:'GPT-6.3-Astra',prompt:'请核对引文。'},
    {label:'worker',prompt:'请检查日志 password=PRIVATE'}
  ]
  insert(1,'cards',{kind:'message',role:'system',blocks:cards.map((card,i)=>({
    type:'subagent',id:'child-'+i,state:'working',...card
  }))},turn,true)
  const children=(await get()).panes[0].turns.at(-1).children
  assert.deepEqual(children.map(c=>c.task),[
    '核对目录','统一引用格式','更新插图编号','校对标点','核对页码','检查附录','核对引文',''
  ])
  assert.doesNotMatch(JSON.stringify(children),/PRIVATE/)
})
test('Open before a cold start, hook and confirmed turn are one named task',async()=>{
  const {get,host,sid,cwd,thread,begin}=fixture('cold')
  host.agents=[]
  const title='核算蓝莓订单总价'
  const message=title+'。请创建一个子任务，为用户复核订单，检查每一个数字，验证费用后仅输出总计。'
  db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.state','open','$.lastTurn.at',?,'$.lastTurn.prompt',?,'$.providerHandleChain',json('[]')) WHERE session_id=?")
    .run(now-64000,message,sid(1))
  const opened=(await get()).panes[0].turns
  assert.deepEqual(opened.map(t=>[t.state,t.task]),[['working',title]])
  const key=workKey(cwd),owner=hash(thread(1)),dir=join(home,'.agent-weave','starts-v1',key)
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,owner+'.json'),JSON.stringify({v:1,key,owner,root:owner,turns:[{id:'c'.repeat(32),at:now+1100,title}]}))
  db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.at',?,'$.providerHandleChain',json(?)) WHERE session_id=?")
    .run(now+1000,JSON.stringify([{handle:{nativeId:thread(1)}}]),sid(1))
  begin(1,1,message)
  const started=(await get()).panes[0].turns
  assert.deepEqual(started.map(t=>[t.id,t.task]),[[opened[0].id,title]])
})
test('Open state supplies the new title without a host row, and the Codex path does not mask a named assignment',async()=>{
  const {get,switchProvider,host,sid,begin,insert}=handoffFixture('card-path')
  await get()
  switchProvider()
  host.agents=[]
  const task='计算订单含税总价。请创建一个子智能体，任务简介和指令开头均用「复核本月税额」，计算后返回结果。'
  db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json,'$.lastTurn.state','open','$.lastTurn.at',?,'$.lastTurn.prompt',?) WHERE session_id=?")
    .run(now+2000,task,sid(1))
  const before=(await get()).panes[0].turns
  assert.deepEqual(before.map(t=>[t.agent,t.task,t.state]),[['antigravity','核对第一页','done'],['codex','计算订单含税总价','working']])
  const turn=begin(1,2,task)
  insert(1,'card',{kind:'message',role:'system',blocks:[{type:'subagent',id:'child',state:'working',model:'GPT-6.3-Astra',label:'fuhe_shuie'}]},turn,true)
  const after=(await get()).panes[0].turns
  assert.deepEqual(after.map(t=>t.id),before.map(t=>t.id))
  assert.equal(after[1].children[0].task,'复核本月税额')
})
test('A second invocation when a child returns stays in the native turn',()=>{
  const scope=keyFor('resume'),task='核算文具订单总价',agent='antigravity'
  const node={task,agent,children:[],steps:[],state:'working'}
  const live={...node,id:keyFor('parent'),native:keyFor('parent'),started:now}
  const hooks=[{...node,id:keyFor('start'),started:now+20}]
  rail({scope,live,hooks})
  hooks[0].ended=now+18000
  hooks[0].state='done'
  hooks.push({...node,id:keyFor('wake'),started:now+25000})
  const check=()=>rail({scope,live,hooks}).turns
  assert.deepEqual(check().map(t=>t.state),['working'])
  Object.assign(live,{state:'done',ended:now+26000})
  assert.deepEqual(check().map(t=>t.state),['done'])
  hooks.push({...node,id:keyFor('real-next-request'),started:now+28000})
  assert.deepEqual(check().map(t=>t.state),['done','working'])
})

test('The current panel accepts the basic panel’s opaque focus key and rejects a changed workspace',async()=>{
  const {ws,host,begin}=fixture('opaque')
  host.list.workspaces[0].id=ws
  begin(1,1,'Verify the shipping dates')
  let focused=ws
  const api={host:{call:async method=>{
    if(method==='workspace.readContext')return {workspaceId:focused}
    if(method==='workspace.list')return host.list
    if(method==='agents.list')return {agents:host.agents}
    throw Error(method)
  }}}
  const {readFocus}=await import('../workspace.mjs')
  const {workspaceKey}=await readFocus(api)
  assert.match(workspaceKey,/^opaque:/)
  const read=()=>snapshot(api,{workspaceId:workspaceKey,locale:'en',currentChat:true})
  const view=await read()
  assert.equal(view.panes[0].turns[0].task,'Verify the shipping dates')
  assert.doesNotMatch(JSON.stringify(view),/fixture-opaque/)
  focused='identity:another'
  const switched=await read()
  assert.equal(switched.workspaceChanged,true)
  assert.deepEqual(switched.panes,[])
})
test('An English panel keeps native English and Chinese tasks in their original languages',async()=>{
  const {begin,insert,get,layout}=fixture('english')
  layout(1,true)
  const a=begin(1,1,'Prepare the event program')
  const b=begin(2,1,'核对活动时间和地点')
  const card=(id,fields)=>({kind:'message',role:'system',blocks:[{type:'subagent',id,state:'working',...fields}]})
  insert(1,'a',card('en',{label:'worker',prompt:'Compare the ticket prices. Respond briefly.'}),a,true)
  insert(1,'b',card('title',{title:'Review the agenda'}),a,true)
  insert(2,'c',card('zh',{label:'worker'}),b,true)
  insert(1,'tool',{kind:'tool-call',name:'readfile',state:'completed',input:{path:'sample.md'}},a)
  const {panes}=await get(true,'en')
  assert.deepEqual(panes.map(p=>p.position),['Left','Right'])
  assert.deepEqual(panes[0].turns[0].children.map(c=>c.task),['Compare the ticket prices','Review the agenda'])
  assert.equal(panes[0].turns[0].steps[0].text,'Read file sample.md')
  assert.equal(panes[1].turns[0].children[0].task,'核对活动时间和地点')
})

function nativeCards(tag,request){
  const {switchProvider,host,begin,insert,get}=handoffFixture(tag)
  switchProvider()
  Object.assign(host.agents[0],{state:'working',stateStartedAt:now+2000})
  const turn=begin(1,2,request)
  let seq=0
  const spawn=(agents,prompt,description='worker')=>insert(1,'spawn-'+(++seq),{
    kind:'tool-call',name:'spawn_agent',state:'completed',input:{agents,prompt,description}
  },turn)
  const card=(id,label,fields={})=>insert(1,'card-'+(++seq),{
    kind:'message',role:'system',blocks:[{type:'subagent',id,label,state:'working',...fields}]
  },turn,true)
  const children=async()=>(await get()).panes[0].turns.at(-1).children
  return {get,insert,turn,spawn,card,children}
}
test('Native spawn prompts follow receiver IDs even when the cards arrive in reverse order',async()=>{
  const {spawn,card,children}=nativeCards('reverse-cards','整理本月报表')
  spawn(['receiver-a'],'请核对退款金额。','refund_check')
  spawn(['receiver-b'],'请复核库存数量。','stock_check')
  card('receiver-b','stock_check',{startedAt:now+2100})
  card('receiver-a','refund_check',{startedAt:now+2200})
  const running=await children()
  assert.deepEqual(running.map(c=>[c.started,c.task,c.state]),[
    [now+2100,'复核库存数量','working'],[now+2200,'核对退款金额','working']
  ])
  card('receiver-a','Refund reviewer',{state:'completed'})
  const updated=await children()
  assert.deepEqual(updated.map(c=>[c.id,c.task,c.state]),[
    [running[0].id,'复核库存数量','working'],[running[1].id,'核对退款金额','done']
  ])
})
test('Native parentId builds the right nested branch even when the child card arrives first',async()=>{
  const {spawn,card,children}=nativeCards('nested-cards','整理文档')
  spawn(['editor'],'请校对正文。')
  spawn(['checker'],'请核对引文出处。')
  card('checker','explorer',{parentId:'editor'})
  card('editor','worker')
  const roots=await children()
  assert.deepEqual(roots.map(c=>c.task),['校对正文'])
  assert.deepEqual(roots[0].children.map(c=>c.task),['核对引文出处'])
})
test('An unnamed role or agent path gets a Chinese brief from the current request before any result',async()=>{
  for(const label of ['worker','order_review']){
    const {card,children}=nativeCards('unnamed-'+label,'请核对蓝莓订单的运费。')
    card('unnamed',label)
    const [first]=await children()
    assert.equal(first.state,'working')
    assert.match(first.task,/蓝莓.*运费/)
    assert.doesNotMatch(first.task,/worker|order_review/)
    card('unnamed','Order reviewer',{state:'completed'})
    const [last]=await children()
    assert.deepEqual([last.id,last.task,last.state],[first.id,first.task,'done'])
  }
})
test('Unbound, unrelated and sensitive tool inputs never become a task description',async()=>{
  const {insert,turn,spawn,card,get}=nativeCards('unbound-cards','核对文具采购费用')
  spawn(['other-receiver'],'核对无关报价')
  spawn([],'整理无主明细')
  const input={agents:['receiver'],prompt:'查看隐藏内容'}
  insert(2,'offscreen',{kind:'tool-call',name:'spawn_agent',input},'marker-1')
  insert(1,'old',{kind:'tool-call',name:'spawn_agent',input},'marker-1')
  insert(1,'other-tool',{kind:'tool-call',name:'send_input',input},turn)
  card('receiver','worker')
  const check=async detail=>{
    const view=await get(detail)
    assert.doesNotMatch(JSON.stringify(view),/无关报价|无主明细|隐藏内容|PRIVATE|password=|other-receiver/)
    assert.equal(view.panes[0].turns.at(-1).children.length,1)
  }
  await check(false)
  spawn(['receiver'],'核对账目 password=PRIVATE','worker')
  await check(false)
  await check(true)
})
