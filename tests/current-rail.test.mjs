import test from 'node:test'
import assert from 'node:assert/strict'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {keyFor,rail} from '../current/rail.mjs'

// Never resolve a real display record, even if the platform ignores HOME.
const home=mkdtempSync(join(tmpdir(),'rail-fixture-'))
process.env.USERPROFILE=process.env.HOME=home
assert.equal(homedir(),home)
test.after(()=>rmSync(home,{recursive:true,force:true}))

const node=(name,task,started,fields={})=>({
  id:keyFor(name),agent:'antigravity',state:'working',started,task,steps:[],children:[],...fields
})
const child=(task,fields={})=>node('branch',task,1500,{subagent:true,...fields})
const hook=(children,fields={})=>node('hook','检查表格编号',1000,{children,...fields})
const live=(children,fields={})=>node('marker','检查表格编号',3500,{native:keyFor('marker'),children,...fields})
function view(scope,params={}){
  const result=rail({scope,...params})
  assert.equal(result.volatile,false)
  assert.doesNotMatch(JSON.stringify(result),/briefRank/)
  return result.turns
}
const stored=scope=>JSON.parse(readFileSync(join(home,'.agent-weave','rails-v1',scope+'.json'),'utf8')).turns

test('An early hook and a delayed native marker stay on the same branch through refresh',()=>{
  const scope=keyFor('hook-first')
  const hooks=[hook([child('核查表格编号与图注')])]
  const [first]=view(scope,{hooks})
  assert.equal(first.children[0].task,'核查表格编号与图注')
  assert.equal(stored(scope)[0].children[0].briefRank,3)
  for(const task of ['chart_review','Codex 子任务','']){
    const rows=view(scope,{hooks,live:live([child(task,{state:'unknown',started:3600})])})
    assert.deepEqual(rows.map(t=>[t.id,t.started]),[[first.id,1000]])
    assert.deepEqual(rows[0].children.map(c=>[c.id,c.task,c.state,c.started]),
      [[first.children[0].id,'核查表格编号与图注','working',1500]])
  }
  assert.equal(view(scope)[0].children[0].task,'核查表格编号与图注')
})

test('A late assignment upgrades a terminal branch without reopening it or leaking private fields',()=>{
  const scope=keyFor('status')
  const update=(task,fields)=>view(scope,{live:live([child(task,fields)])})[0].children[0]
  update('复核本轮分派的内容',{briefRank:1})
  update('验证表格编号',{briefRank:2})
  assert.equal(update('核查编号与正文', {state:'failed',ended:4400}).task,'核查编号与正文')
  const refined=update('校对附录表格与正文编号',{briefRank:4,steps:[{text:'PRIVATE STEP'}],summary:'PRIVATE RESULT'})
  assert.deepEqual([refined.task,refined.state,refined.ended],['校对附录表格与正文编号','failed',4400])
  assert.equal(update('检查其他内容',{briefRank:3,state:'closed'}).task,refined.task)
  assert.equal(update('worker',{state:'done',ended:4200}).state,'failed')
  assert.equal(update('worker',{state:'done'}).state,'failed')
  assert.equal(stored(scope)[0].children[0].briefRank,4)
  assert.doesNotMatch(JSON.stringify(stored(scope)),/PRIVATE/)
  assert.equal(view(scope)[0].children[0].state,'failed')
})

test('An explicit outcome supersedes inferred closure and unranked technical labels score zero',()=>{
  const scope=keyFor('closure')
  const children=['chart_review','worker','C:/PRIVATE/file','检查日志 password=PRIVATE'].map((task,i)=>
    child(task,{id:keyFor(i)}))
  const first=view(scope,{live:live(children,{state:'done',ended:4800})})
  assert.ok(first[0].children.every(c=>c.state==='closed'))
  assert.deepEqual(stored(scope)[0].children.map(c=>c.briefRank),[0,0,0,0])
  assert.doesNotMatch(JSON.stringify([first,stored(scope)]),/PRIVATE/)
  const done=child('复核表格编号',{id:keyFor(0),state:'done',ended:4510})
  const updated=view(scope,{live:live([done],{state:'done',ended:4800})})[0].children[0]
  assert.deepEqual([updated.task,updated.state],['复核表格编号','done'])
})

test('Native parent edges relocate a hook child with its title and status just once',()=>{
  const scope=keyFor('nested')
  const hooks=[hook([child('核查附录页码',{state:'done',ended:3000})])]
  view(scope,{hooks})
  const parent=node('parent','校对附录',1400,{subagent:true,children:[child('worker')]})
  for(const params of [{hooks,live:live([parent])},{hooks},{live:live([parent])},{}]){
    const rows=view(scope,params)
    assert.equal(rows.length,1)
    assert.deepEqual(rows[0].children.map(c=>c.id),[parent.id])
    assert.deepEqual(rows[0].children[0].children.map(c=>[c.id,c.task,c.state,c.ended]),
      [[keyFor('branch'),'核查附录页码','done',3000]])
  }
})

test('A role-only hook and a frame child infer briefs from their respective parents on first display',()=>{
  const scope=keyFor('infer')
  const hooks=[hook([child('worker')])]
  const frames=[{flow:keyFor('flow'),node:node('frame','检查参考文献',2000,{
    agent:'codex',directStep:true,children:[child('explorer',{agent:'codex',id:keyFor('other'),started:2100})]
  })}]
  const [turn]=view(scope,{hooks,frames,single:true})
  assert.equal(turn.children[0].task,'检查表格编号')
  assert.equal(turn.children[1].children[0].task,'检查参考文献')
  const [a,b]=stored(scope)[0].children
  assert.deepEqual([a.briefRank,b.children[0].briefRank],[2,2])
})

test('A delayed marker does not join an unrelated, closed, stale or ambiguous hook',()=>{
  for(const fields of [{task:'检查附录'},{state:'done',ended:2000},{started:1000}]){
    const scope=keyFor('separate',fields)
    const hooks=[hook([],fields)]
    view(scope,{hooks})
    const rows=view(scope,{hooks,live:live([],{started:fields.started?301001:3500})})
    assert.deepEqual(rows.map(t=>t.id),[keyFor('hook'),keyFor('marker')])
  }
  const scope=keyFor('ambiguous')
  const hooks=[hook([]),hook([],{id:keyFor('another'),started:1100})]
  assert.equal(view(scope,{hooks,live:live([])}).length,3)
})

test('Replaying a previous child return cannot displace the next pending submission',()=>{
  const scope=keyFor('resume-race')
  const prior=node('old','核算费用',1000,{native:keyFor('old'),state:'done',ended:6000})
  const hooks=[hook([],{task:prior.task,started:1100,state:'done',ended:4000}),
    hook([],{task:prior.task,started:5000,state:'done',ended:5800,id:keyFor('wake')})]
  const [first]=view(scope,{live:prior,hooks})
  const submit=node('pending','检查表格编号',10000,{provisional:true})
  view(scope,{live:submit,hooks})
  const confirmed=live([child('检查表格编号',{started:10400})],{started:10200})
  for(const rows of [view(scope,{live:confirmed,hooks}),view(scope,{live:confirmed,hooks}),view(scope)]){
    assert.deepEqual(rows.map(t=>[t.id,t.state,t.children.length]),[[first.id,'done',0],[submit.id,'working',1]])
  }
})

test('Only an empty orphan placeholder is removed, including after an upgrade',()=>{
  for(const [id,fields] of Object.entries({empty:{},real:{native:keyFor('other')},finished:{ended:3300,state:'done'},
    other:{task:'检查页码'},earlier:{started:1000},branch:{children:[child('核对编号')]}})){
    const scope=keyFor('orphan',id)
    view(scope,{live:live([])})
    const stub=node('stub','检查表格编号',3200,{state:'unknown',provisional:true,...fields})
    const rows=view(scope,{live:stub})
    assert.equal(rows.length,id==='empty'?1:2,id)
    assert.equal(rows.at(-1).id,keyFor('marker'))
  }
})
