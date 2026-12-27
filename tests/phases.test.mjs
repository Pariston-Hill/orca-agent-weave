import {test} from 'node:test'
import assert from 'node:assert/strict'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs'
import {snapshot} from '../worker.mjs'

// Synthetic host statuses only. Each test has a new, empty home on disk.
function fixture(t){
  const home=mkdtempSync(join(tmpdir(),'ph-'))
  const keys=['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME','TEMP','TMP','TMPDIR','CLAUDE_CONFIG_DIR','XDG_CONFIG_HOME']
  const original=new Map(keys.map(k=>[k,process.env[k]]))
  t.after(()=>{
    for(const [k,v] of original)if(v===undefined)delete process.env[k];else process.env[k]=v
    rmSync(home,{recursive:true,force:true})
  })
  for(const k of keys)process.env[k]=home
  assert.equal(homedir(),home)
  const dir=join(home,'.agent-weave','status-v2')
  const lead={agent:'agy',sessionId:'private-lead',state:'working',title:'Antigravity'}
  const worker={agent:'codex',sessionId:'private-worker',state:'working',title:'private-tab',
    task:{title:'Phase 2 · Bibliography',prompt:'private-prompt'},output:'private-output'}
  const trace=async(agents=[lead,worker],workspaceId='identity:private-demo')=>{
    const calls=[]
    const host={call:async(name,args)=>{
      calls.push(name)
      if(name==='workspace.readContext')return {workspaceId}
      if(name==='agents.list'){
        assert.deepEqual(args,{workspaceId})
        return {agents}
      }
      throw Error('Unexpected call')
    }}
    const result=await snapshot({host},{workspaceId,detailed:false})
    assert.deepEqual([...new Set(calls)],['workspace.readContext','agents.list'])
    assert.equal(result.statusOnly,true)
    return result.statusTrace
  }
  return {lead,worker,dir,trace}
}

test('Basic status retains Phase 2 through Phase 5 after tabs vanish and the lead resumes',async t=>{
  const {lead,worker,trace,dir}=fixture(t)
  const first=await trace()
  assert.equal(first.agent,'antigravity')
  assert.equal(first.volatile,false)
  const ids=[]
  for(const [i,title] of ['Phase 2 · Bibliography','阶段 3 · Figures','第 4 阶段 · Layout','Phase 5 · Package'].entries()){
    lead.state='done'
    worker.state='working'
    worker.task={title,prompt:'private-prompt'}
    if(i===2)worker.sessionId='private-replacement'
    const current=await trace([worker,lead])
    assert.equal(current.id,first.id)
    assert.equal(current.children.length,i+1)
    const node=current.children.at(-1)
    assert.equal(node.state,'working')
    assert.equal(node.task,title)
    assert.equal(node.agent,'codex')
    assert.equal(node.subagent,false)
    ids.push(node.id)
    assert.equal((await trace()).children.at(-1).id,node.id)
    delete worker.task
    worker.state='done'
    lead.state='working'
    const returned=await trace()
    assert.deepEqual(returned.children.map(c=>c.id),ids)
    assert(returned.children.every(c=>c.state==='done'))
    assert.equal(returned.children.at(-1).task,title)
  }
  assert.equal(new Set(ids).size,4)
  const retained=await trace([])
  assert.equal(retained.id,first.id)
  assert.deepEqual(retained.children.map(c=>c.id),ids)
  assert(retained.children.every(c=>c.state==='done'))
  assert.deepEqual((await trace([lead])).children,retained.children)
  const files=readdirSync(dir)
  assert.equal(files.length,1)
  assert.match(files[0],/^[a-f0-9]{64}\.json$/)
  const raw=readFileSync(join(dir,files[0]),'utf8')
  assert.doesNotMatch(raw,/private-|prompt|output|sessionId|terminalId/)
  assert.equal(JSON.parse(raw).stages.length,4)
})

test('A missing status never implies success, and failed or cancelled stages survive later updates',async t=>{
  const {lead,worker,trace}=fixture(t)
  const original=await trace()
  assert.equal((await trace([lead])).children[0].state,'unknown')
  assert.equal((await trace([])).children[0].state,'unknown')
  worker.state='waiting'
  assert.equal((await trace()).children[0].state,'waiting')
  worker.state='working'
  worker.task={title:'Phase 3 · Figures'}
  const moved=await trace()
  assert.equal(moved.children[0].id,original.children[0].id)
  assert.equal(moved.children[0].state,'unknown')
  assert.equal(moved.children[0].advanced,true)
  worker.state='failed'
  await trace()
  worker.task={title:'Phase 4 · Packaging'}
  worker.state='working'
  await trace()
  worker.state='cancelled'
  delete worker.task
  await trace()
  const saved=await trace([])
  assert.deepEqual(saved.children.map(n=>n.state),['unknown','failed','cancelled'])
  assert.equal(saved.children.at(-1).task,'Phase 4 · Packaging')
})

test('A new independent assignment replaces only its own workspace graph',async t=>{
  const {worker,trace,dir}=fixture(t)
  const {id}=await trace()
  worker.state='done'
  await trace()
  assert.equal(await trace([],'identity:other'),undefined)
  worker.state='working'
  worker.task={title:'Phase 1 · New task'}
  const current=await trace()
  assert.notEqual(current.id,id)
  assert.deepEqual(current.children.map(n=>n.task),['Phase 1 · New task'])
  const other=await trace(undefined,'identity:other')
  assert.notEqual(other.id,current.id)
  assert.equal((await trace([])).id,current.id)
  assert.equal(readdirSync(dir).length,2)
  worker.state='done'
  await trace()
  worker.state='working'
  worker.task={title:'Independent review'}
  const fresh=await trace()
  assert.notEqual(fresh.id,current.id)
  assert.equal(fresh.children.length,1)
  assert.equal((await trace([],'identity:other')).id,other.id)
  assert.equal(readdirSync(dir).length,2)
})

test('Ambiguous leads, unnamed workers and transient array positions cannot establish persisted stages',async t=>{
  const {lead,worker,trace,dir}=fixture(t)
  for(const rows of [
    [worker],
    [lead,{...lead,sessionId:'second-lead'},worker],
    [lead,{...worker,sessionId:undefined}],
    [{...lead,sessionId:undefined},worker],
    [lead,{...worker,task:undefined,title:'codex'}],
    [lead,{...worker,task:undefined,title:'Shared project'}],
    [lead,worker,{...worker,sessionId:'another-worker'}],
  ])assert.equal(await trace(rows),undefined)
  assert.equal(existsSync(dir),false)
})

test('Stable terminal IDs and a numbered tab title survive title changes at completion',async t=>{
  const {lead,worker,trace}=fixture(t)
  delete worker.sessionId
  delete worker.task
  worker.terminalId='fixture-terminal'
  worker.title='Phase 2 · Notes'
  lead.state='done'
  const first=await trace()
  worker.state='done'
  worker.title='codex'
  const saved=await trace()
  assert.equal(saved.children[0].task,'Phase 2 · Notes')
  assert.equal(saved.children[0].state,'done')
  worker.title='Phase 3 · Review'
  worker.state='working'
  const next=await trace()
  assert.equal(next.id,first.id)
  assert.deepEqual(next.children.map(n=>n.task),['Phase 2 · Notes','Phase 3 · Review'])
})

test('A late worker completion survives the lead closing and the old tab briefly reopening',async t=>{
  const {lead,worker,trace}=fixture(t)
  worker.title='Phase 1 · Old tab'
  const first=await trace()
  worker.state='done'
  delete worker.task
  const completed=await trace([worker])
  assert.equal(completed.children[0].state,'done')
  assert.equal(completed.children[0].task,'Phase 2 · Bibliography')
  worker.state='working'
  const reused=await trace([lead,worker])
  assert.equal(reused.id,first.id)
  assert.deepEqual(reused.children,completed.children)
  worker.task={title:'Phase 3 · Figures'}
  const current=await trace()
  assert.equal(current.id,first.id)
  assert.deepEqual(current.children.map(n=>n.task),['Phase 2 · Bibliography','Phase 3 · Figures'])
})

test('A later numbered stage seen only at completion and the final check append just once',async t=>{
  const {worker,trace}=fixture(t)
  const first=await trace()
  worker.state='done'
  await trace()
  worker.task={title:'Phase 3 · Figures'}
  const next=await trace()
  assert.equal(next.id,first.id)
  assert.equal(next.children.length,2)
  assert.deepEqual((await trace()).children,next.children)
  worker.state='working'
  worker.task={title:'终检 · 最终排版'}
  await trace()
  worker.state='done'
  delete worker.task
  const end=await trace()
  assert.equal(end.id,first.id)
  assert.deepEqual(end.children.map(n=>n.task),['Phase 2 · Bibliography','Phase 3 · Figures','终检 · 最终排版'])
  assert.deepEqual(end.children.map(n=>n.state),['done','done','done'])
})

test('A stale tab label cannot erase an active dispatch when the assignment goes missing',async t=>{
  const {worker,trace}=fixture(t)
  const first=await trace()
  worker.state='done'
  await trace()
  worker.state='working'
  worker.task={title:'Phase 3 · Figures'}
  const current=await trace()
  worker.title='Phase 1 · Stale tab title'
  delete worker.task
  const next=await trace()
  assert.equal(next.id,first.id)
  assert.deepEqual(next.children,current.children)
})
