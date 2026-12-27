import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,writeFileSync,utimesSync,rmSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {snapshot} from '../worker.mjs'

function mock(ctx){
  const home=mkdtempSync(join(tmpdir(),'weave-test-'))
  const saved={USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME}
  process.env.USERPROFILE=process.env.HOME=home
  ctx.after(()=>{
    for(const [key,val] of Object.entries(saved)){
      if(val===undefined)delete process.env[key]
      else process.env[key]=val
    }
    rmSync(home,{recursive:true,force:true})
  })
  assert.equal(homedir(),home)
  const cwd=join(home,'Mock Project')
  const key=createHash('sha256').update(process.platform==='win32'?cwd.toLowerCase():cwd).digest('hex')
  const base=join(home,'.agent-weave','live-v1'),ready=join(base,'ready')
  mkdirSync(join(base,key),{recursive:true})
  const now=Date.now(),run='1'.repeat(32)
  const live={v:1,key,run,flow:'f'.repeat(32),from:'antigravity',to:'codex',state:'working',
    lead:'测试主任务',title:'模拟任务',at:now,started:now-1000,steps:[
      {kind:'command',state:'working',at:now-40,command:'PRIVATE'},
      {kind:'unknown',state:'done',at:now-20,text:'PRIVATE'}],children:[]}
  const file=join(base,key,run+'.json')
  function put(data=live){
    writeFileSync(ready,'')
    writeFileSync(file,typeof data==='string'?data:JSON.stringify(data))
  }
  function save(data={}){
    const row={...live,v:2,format:'weave-codex-stage',state:'done',ended:now,...data}
    const dir=join(home,'.agent-weave','flows-v2',key)
    mkdirSync(dir,{recursive:true})
    const path=join(dir,row.flow+'.'+row.run+'.json')
    writeFileSync(path,JSON.stringify(row))
    return path
  }
  const id='identity:example',row={id,kind:'worktree',hostId:'local',path:cwd,projectId:'demo'}
  const view={id,rows:[row],calls:[]}
  const orca={host:{call:async method=>{
    view.calls.push(method)
    if(method==='workspace.readContext')return {workspaceId:view.id}
    if(method==='workspace.list'){
      if(view.switch)view.id='identity:new'
      return {workspaces:view.rows,truncated:view.truncated}
    }
    if(method==='agents.list')return {agents:view.agents||[]}
    throw Error('unexpected request')
  }}}
  const get=()=>snapshot(orca,{workspaceId:id,detailed:false,locale:'zh'})
  return {get,put,save,view,row,ready,file,live,orca}
}
test('Current skill status works with no host worker and excludes text, paths and raw IDs',async ctx=>{
  const {get,put,view,live}=mock(ctx)
  assert.equal((await get()).liveRuns,undefined)
  assert(!view.calls.includes('workspace.list'))
  const id='3'.repeat(32)
  live.children=[{id,parent:'',state:'working',started:live.started},
    {id:'2'.repeat(32),parent:id,state:'done',started:live.started,ended:live.at}]
  put()
  const result=await get()
  assert.equal(result.statusOnly,true)
  const {node}=result.liveRuns[0]
  assert.equal(node.task,'模拟任务')
  assert.equal(node.children[0].children[0].state,'done')
  assert.equal(node.children[0].subagent,true)
  assert.equal(node.steps.length,1)
  for(const hidden of ['Mock Project','PRIVATE',live.flow,live.key,live.run,id])assert(!JSON.stringify(result).includes(hidden))
  for(const state of ['done','failed','cancelled']){
    put({...live,state,ended:live.at})
    const out=(await get()).liveRuns[0].node
    assert.equal(out.state,state)
    assert.equal(out.children[0].state,'closed')
    assert.equal(out.children[0].ended,live.at)
    assert.equal(out.children[0].summary,'未单独上报结果')
    assert.equal(out.children[0].children[0].state,'done')
  }
})
test('Closed subtrees use the nearest return while a parallel task continues running',async ctx=>{
  const {get,put,live,ready}=mock(ctx)
  const item=(id,parent,kind)=>({id:id.repeat(32),parent:parent.repeat(32),kind,state:'working',started:live.started})
  const palette=item('1','','palette'),layout=item('2','','responsive')
  const nested=item('3','1','review'),leaf=item('4','3','test')
  live.children=[leaf,nested,palette,layout]
  put()
  const initial=(await get()).liveRuns[0].node.children
  assert.deepEqual(initial.map(n=>n.task),['设计配色方案','设计响应式布局'])
  assert(initial.every(n=>n.state==='working'&&n.ended===undefined))
  Object.assign(palette,{state:'failed',ended:live.at-50})
  put()
  const running=(await get()).liveRuns[0].node
  const [parent,sibling]=running.children
  assert.equal(running.state,'working')
  assert.equal(running.summary,'1 个子智能体执行中')
  assert.equal(parent.state,'failed')
  assert.equal(sibling.state,'working')
  assert.equal(sibling.ended,undefined)
  for(const node of [parent.children[0],parent.children[0].children[0]]){
    assert.equal(node.state,'closed')
    assert.equal(node.ended,palette.ended)
    assert.equal(node.summary,'未单独上报结果')
  }
  // A late explicit result wins over an inferred closure on the same node.
  Object.assign(nested,{state:'cancelled',ended:live.at-100})
  put()
  const after=(await get()).liveRuns[0].node.children[0].children[0]
  assert.equal(after.id,parent.children[0].id)
  assert.equal(after.state,'cancelled')
  assert.equal(after.summary,undefined)
  assert.equal(after.children[0].ended,nested.ended)
  // Losing the heartbeat alone cannot synthesize a final return.
  utimesSync(ready,1,1)
  assert.equal((await get()).liveRuns,undefined)
})

test('Old archives with missing parallel results close visually without reporting success',async ctx=>{
  const {get,save,live,orca,view}=mock(ctx)
  const children=['palette','responsive','unclassified'].map((kind,index)=>({
    id:String(index+1).repeat(32),parent:'',state:'working',started:live.started,ended:null,kind
  }))
  save({children})
  const stage=(await get()).liveRuns[0].node
  assert.equal(stage.state,'done')
  assert.equal(stage.children.length,3)
  assert(stage.children.every(n=>n.state==='closed'&&n.ended===stage.ended&&n.summary==='未单独上报结果'))
  const {liveFrames}=await import('../live.mjs?closed-reopen')
  const [reopened]=await liveFrames(orca,{id:view.id,selected:true,hint:null},null,false)
  assert.deepEqual(reopened.node.children.map(n=>n.id),stage.children.map(n=>n.id))
  assert.deepEqual(reopened.node.children.map(n=>n.task),['Design a color palette','Plan responsive layouts','Codex subtask'])
  assert(reopened.node.children.every(n=>n.state==='closed'&&n.summary==='No separate result reported'))
})

test('Expired, malformed, oversized, unscoped and foreign status frames stay hidden',async ctx=>{
  const {get,put,live,ready,file}=mock(ctx)
  const check=async()=>assert.equal((await get()).liveRuns,undefined)
  for(const f of [{at:live.at-20000},{key:'elsewhere'},{run:'0'.repeat(32)},{from:'other'},
    {to:'other'},{state:'done'},{state:'not a state'},{v:5},{lead:'z'.repeat(70000)}]){
    put({...live,...f})
    await check()
  }
  put('invalid json')
  await check()
  for(const f of [file,ready]){
    put();utimesSync(f,1,1);await check()
  }
})
test('Never read status for a remote, truncated, duplicate or changing workspace',async ctx=>{
  const {get,view,row,put,save}=mock(ctx)
  put()
  save()
  for(const rows of [[],[{...row,hostId:'remote'}],[row,row],[row,{...row,id:'other'}],[{...row,path:row.path+'-foreign'}]]){
    view.rows=rows
    assert.equal((await get()).liveRuns,undefined)
  }
  view.rows=[row];view.truncated=true
  assert.equal((await get()).liveRuns,undefined)
  view.truncated=false;view.switch=true
  assert.equal((await get()).workspaceChanged,true)
})

test('A committed graph replaces its heartbeat with stable IDs, including after reopening',async ctx=>{
  const {get,put,save,live,ready,file,orca,view}=mock(ctx)
  const child={id:'a'.repeat(32),kind:'review',parent:'',state:'working',started:live.started}
  live.children=[child]
  put()
  const before=(await get()).liveRuns[0]
  save({children:[{...child,state:'failed',ended:live.at},child]})
  const after=(await get()).liveRuns
  assert.equal(after.length,1)
  assert.equal(after[0].node.state,'done')
  assert.equal(after[0].node.children.length,1)
  assert.equal(after[0].node.children[0].state,'failed')
  const ids=x=>[x.flow,x.node.id,x.node.children[0].id]
  assert.deepEqual(ids(before),ids(after[0]))
  rmSync(ready);rmSync(file)
  const {liveFrames}=await import('../live.mjs?reopen')
  const reopened=await liveFrames(orca,{id:view.id,selected:true,hint:null},null,false)
  assert.deepEqual(ids(reopened[0]),ids(before))
  assert.equal(reopened[0].node.children[0].task,'Review work')
  assert(!JSON.stringify(reopened).includes('PRIVATE'))
})

test('Opening after completion keeps every stage, nested spawn and separate matching title',async ctx=>{
  const {live,save,get}=mock(ctx)
  const first=live.at-86400000
  const id=i=>i.toString(16).padStart(32,'0')
  const child=(i,parent='')=>({id:id(i),kind:'docs',parent,state:'done',started:first,ended:first+1})
  const children=[
    ...Array.from({length:40},(_,i)=>child(i+1)),
    ...Array.from({length:9},(_,i)=>child(i+41,id(i+40))).reverse(),
    child(100,id(101)),child(101,id(100)),child(102,id(999)),child(103,id(103))
  ]
  for(let i=69;i>=0;i--){
    const started=first+i*100
    const path=save({run:id(i),started,ended:started+90,at:started+90,
      title:'Same title',children:i===0?children:[],state:['done','failed','cancelled'][i%3]})
    utimesSync(path,1,1)
  }
  save({run:id(300),key:'0'.repeat(64)})
  save({run:id(301),format:'other'})
  save({run:id(302),state:'working'})
  const rows=(await get()).liveRuns
  assert.equal(rows.length,70)
  assert.equal(new Set(rows.map(r=>r.flow)).size,1)
  assert.equal(new Set(rows.map(r=>r.node.id)).size,70)
  assert.deepEqual(rows.map(r=>r.node.started),Array.from({length:70},(_,i)=>first+i*100))
  assert.deepEqual(rows.slice(0,3).map(r=>r.node.state),['done','failed','cancelled'])
  assert.equal(rows[0].node.children.length,40)
  let leaf=rows[0].node.children.at(-1)
  for(let i=0;i<9;i++)leaf=leaf.children[0]
  assert.equal(leaf.state,'done')
})

test('A new instruction replaces a finished flow but parallel live flows remain selectable',async ctx=>{
  const {live,put,save,get,ready}=mock(ctx)
  save({run:'2'.repeat(32),started:live.started-3000,title:'First stage'})
  put({...live,title:'Parallel stage'})
  save({flow:'b'.repeat(32),run:'3'.repeat(32),title:'Latest',started:live.started+500})
  const titles=async()=>(await get()).liveRuns.map(x=>x.node.task)
  assert.deepEqual(await titles(),['Latest','First stage','Parallel stage'])
  put({...live,title:'Parallel stage',state:'done',ended:live.at})
  assert.deepEqual(await titles(),['Latest'])
  rmSync(ready)
  assert.deepEqual(await titles(),['Latest'])
})

function ordinary(ctx){
  const fixture=mock(ctx)
  const {live,view}=fixture
  const dir=join(homedir(),'.agent-weave','main-v1')
  mkdirSync(dir,{recursive:true})
  const title='接下来还差什么'
  const agent={agent:'agy',title:'antigravity',state:'working',sessionId:'not-public',stateStartedAt:live.started}
  view.agents=[agent]
  const post=patch=>writeFileSync(join(dir,live.key+'.json'),JSON.stringify({
    v:1,key:live.key,agent:'antigravity',run:'a'.repeat(32),title,at:Date.now(),...patch
  }))
  return {...fixture,post,agent,title}
}

test('An explicit ordinary title takes over a returned flow, follows status and is replaced by the next instruction',async ctx=>{
  const {get,post,save,view,agent,title,live}=ordinary(ctx)
  save({at:live.at-100,ended:live.at-100})
  assert.equal((await get()).mainTask,undefined)
  post()
  const first=(await get()).mainTask
  assert.equal(first.agent,'antigravity')
  assert.equal(first.title,title)
  assert.equal(first.state,'working')
  assert.equal(first.reported,true)
  assert.doesNotMatch(JSON.stringify(first),/not-public|aaaaaaa|Mock Project/)
  assert.equal((await get()).mainTask.id,first.id)
  agent.state='done'
  assert.equal((await get()).mainTask.state,'done')
  view.agents=[]
  const final=(await get()).mainTask
  assert.equal(final.title,title)
  assert.equal(final.id,first.id)
  assert.equal(final.state,'done')
  view.agents=[agent]
  agent.state='working'
  post({run:'b'.repeat(32),title:'核对清单'})
  const next=(await get()).mainTask
  assert.notEqual(next.id,first.id)
  assert.equal(next.title,'核对清单')
  assert.equal(next.state,'working')
  view.truncated=true
  assert.equal((await get()).mainTask,undefined)
})

test('Ignore ambiguous senders, unrelated paths, invalid headers and non-current payloads',async ctx=>{
  const {get,post,view,row,agent}=ordinary(ctx)
  for(const item of [{key:'d'.repeat(64)},{v:3},{agent:'codex'},{at:Date.now()+100000},
      {run:'../bad'},{title:'x'.repeat(73)},{prompt:'private fixture'}]){
    post(item)
    assert.equal((await get()).mainTask,undefined)
  }
  post()
  view.agents.push({...agent,sessionId:'second'})
  assert.equal((await get()).mainTask,undefined)
  view.agents=[agent]
  view.rows=[{...row,hostId:'ssh:example'}]
  assert.equal((await get()).mainTask,undefined)
  view.rows=[{...row,path:join(row.path,'other')}]
  assert.equal((await get()).mainTask,undefined)
})

test('Do not displace a live worker with a task title',async ctx=>{
  const {get,put,post}=ordinary(ctx)
  post()
  put()
  const state=await get()
  assert.equal(state.mainTask,undefined)
  assert.equal(state.liveRuns[0].node.state,'working')
})

test('Basic summaries survive completion; do not recycle the last one for a new untitled task',async ctx=>{
  const {get,view,agent}=ordinary(ctx)
  agent.task={summary:'确认下一步',prompt:'UNREPORTED'}
  const first=await get()
  assert.equal(first.mainTask.title,'确认下一步')
  assert.equal(first.mainTask.reported,false)
  assert(!JSON.stringify(first).includes('UNREPORTED'))
  delete agent.task
  agent.state='done'
  assert.equal((await get()).mainTask.title,'确认下一步')
  view.agents=[]
  assert.equal((await get()).mainTask.state,'done')
  view.agents=[agent]
  agent.state='working'
  assert.equal((await get()).mainTask,undefined)
  agent.state='done'
  assert.equal((await get()).mainTask,undefined)
})

test('Lead resumes only a matching returned flow. Ordered labels and receipt sources stay distinct',async ctx=>{
  const {get,put,post,live,agent,view}=ordinary(ctx)
  const start=live.started
  Object.assign(live,{before:'Phase 1 · 需求',title:'Phase 2 · 布局',children:[
    {id:'2'.repeat(32),parent:'',state:'working',started:start,kind:'plan:palette'},
    {id:'3'.repeat(32),parent:'',state:'working',started:start+1,kind:'plan:responsive'}]})
  put()
  const snap=await get()
  assert.equal(snap.liveRuns[0].before,live.before)
  assert.deepEqual(snap.liveRuns[0].node.children.map(n=>n.task),['计划 · 设计配色方案','计划 · 设计响应式布局'])
  post({resume:live.flow,title:'Phase 3 · 汇总'})
  assert.equal((await get()).liveRuns[0].resume,undefined)
  Object.assign(live.children[0],{state:'done',ended:live.at,kind:'reported:palette'})
  put({...live,state:'done',ended:live.at})
  post({resume:'b'.repeat(32)})
  const unrelated=await get()
  assert.equal(unrelated.liveRuns[0].resume,undefined)
  assert.equal(unrelated.mainTask,undefined)
  post({resume:live.flow,title:'Phase 3 · 汇总'})
  const frame=(await get()).liveRuns[0]
  assert.equal(frame.resume.title,'Phase 3 · 汇总')
  assert.equal(frame.resume.state,'working')
  assert.match(frame.node.children[0].summary,/Codex 上报/)
  assert.equal(frame.node.children[1].state,'closed')
  agent.state='done'
  agent.stateStartedAt=Date.now()
  assert.equal((await get()).liveRuns[0].resume.state,'done')
  view.agents.push({...agent,sessionId:'two'})
  assert.equal((await get()).liveRuns[0].resume,undefined)
})

test('A newer standalone Codex turn takes over a returned Antigravity flow even without a title',async ctx=>{
  const {get,save,live,agent,view}=ordinary(ctx)
  save({ended:live.at-300})
  agent.state='done'
  const before=await get()
  assert.equal(before.mainTask,undefined)
  const codex={sessionId:'test-new',agent:'codex',title:'Codex',state:'working',stateStartedAt:live.at-90}
  view.agents.push(codex)
  const next=await get()
  assert.equal(next.mainTask.agent,'codex')
  assert.equal(next.mainTask.sessionId,next.selectedId)
  assert.equal(next.mainTask.state,'working')
  assert.equal(next.liveRuns[0].flow,before.liveRuns[0].flow)
  codex.title='检查首页'
  const named=await get()
  assert.equal(named.mainTask.id,next.mainTask.id)
  assert.equal(named.mainTask.title,codex.title)
  codex.state='done'
  codex.stateStartedAt=live.at-40
  assert.equal((await get()).mainTask.state,'done')
  codex.state='working'
  codex.stateStartedAt=live.at
  codex.title='Codex'
  const restarted=await get()
  assert.equal(restarted.mainTask.agent,'codex')
  assert.notEqual(restarted.mainTask.id,next.mainTask.id)
  assert.doesNotMatch(JSON.stringify(restarted.mainTask),/检查首页|test-new/)
})

test('Old status, other active leads and a live delegated Codex never steal the direct graph',async ctx=>{
  const {get,put,view,agent,live}=ordinary(ctx)
  agent.state='done'
  const codex={sessionId:'s',agent:'codex',title:'Codex',state:'working',stateStartedAt:live.at-20}
  view.agents.push(codex)
  put({...live,state:'done',ended:live.at-10})
  assert.equal((await get()).mainTask,undefined)
  agent.state='working'
  codex.stateStartedAt=live.at
  assert.equal((await get()).mainTask,undefined)
  agent.state='done'
  put()
  assert.equal((await get()).mainTask,undefined)
})

test('Provider changes on a reused session cannot inherit a title from Antigravity',async ctx=>{
  const {get,post,agent,live}=ordinary(ctx)
  post({at:live.at-500})
  assert.equal((await get()).mainTask.agent,'antigravity')
  Object.assign(agent,{agent:'codex',title:'Codex',stateStartedAt:live.at})
  const task=(await get()).mainTask
  assert.equal(task.agent,'codex')
  assert.equal(task.reported,false)
  assert.doesNotMatch(task.title,/接下来/)
})

test('An id-less provider switch is transient and never relabels the archived flow',async ctx=>{
  const {get,save,live,view}=ordinary(ctx)
  save({ended:live.at-100})
  view.agents=[{agent:'codex',state:'working',stateStartedAt:live.at}]
  const current=await get()
  assert.equal(current.mainTask.agent,'codex')
  assert.equal(current.mainTask.volatile,true)
  view.agents=[]
  const next=await get()
  assert.equal(next.mainTask,undefined)
  assert.equal(next.liveRuns[0].flow,current.liveRuns[0].flow)
})
