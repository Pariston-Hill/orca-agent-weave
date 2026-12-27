import {test} from 'node:test'
import assert from 'node:assert/strict'
import {snapshot} from '../worker.mjs'

function mockHost(id){
  const view={focus:id===null?null:{workspaceId:id},calls:[],list:[]}
  const host={call:async(method,params)=>{
    view.calls.push([method,params])
    if(method==='workspace.readContext')return view.focus
    if(method==='workspace.list')return {workspaces:view.list}
    if(method==='agents.list'){
      const expected=view.focus?.workspaceId
      if((expected&&expected.length<=1024?expected:undefined)!==params.workspaceId)
        throw Error('Incorrect host ID')
      return {agents:[{agent:'codex',task:{title:'Pack files'},state:'running'},
        {agent:'gemini',task:{title:'Another workspace'},state:'running',workspaceId:'identity:foreign'}]}
    }
    throw Error('Unexpected call')
  }}
  return Object.assign(view,{run:(input,opts)=>snapshot({host},input,opts)})
}

test('Path-bearing IDs stay inside the worker and the host receives the real ID',async()=>{
  const id='repo::/demo/check-raw-identity'
  const m=mockHost(id)
  const focus=await m.run({focusOnly:true,detailed:true})
  assert.equal(focus.selected,true)
  assert.match(focus.workspaceKey,/^opaque:[a-f0-9]+$/)
  assert.deepEqual(m.calls.map(c=>c[0]),['workspace.readContext'])
  assert.deepEqual(await m.run({focusOnly:true}),focus)
  const live=await m.run({workspaceId:focus.workspaceKey})
  assert.equal(live.root.task,'Pack files')
  assert.equal(live.sessions.length,1)
  assert(!JSON.stringify([live,focus]).includes('check-raw-identity'))
  assert.deepEqual(m.calls.find(c=>c[0]==='agents.list')[1],{workspaceId:id})
  assert(!m.calls.some(c=>c[0]==='workspace.list'))
  const stale=await m.run({workspaceId:id,detailed:true})
  assert.equal(stale.workspaceChanged,true)
  m.focus={workspaceId:'repo::/other/check-raw-identity'}
  assert.equal((await m.run({workspaceId:focus.workspaceKey,detailed:true})).workspaceChanged,true)
  assert.notEqual((await m.run({focusOnly:true})).workspaceKey,focus.workspaceKey)
  assert(!m.calls.some(c=>c[0]==='workspace.list'))
})

test('Unidentified and remote workspaces never enable local details',async()=>{
  const other=mockHost(null)
  assert.deepEqual(await other.run({focusOnly:true}),{workspaceKey:null,selected:false})
  assert.equal((await other.run({workspaceId:null,detailed:true})).root,null)
  assert(!other.calls.some(c=>c[0]==='agents.list'))
  for(const workspaceId of [undefined,'','x'.repeat(1025)]){
    const m=mockHost(workspaceId)
    assert.deepEqual(await m.run({focusOnly:true}),{selected:true,workspaceKey:null})
    const result=await m.run({workspaceId:null,detailed:true})
    assert.equal(result.statusOnly,true)
    assert.equal(result.root.task,'Pack files')
    assert.deepEqual(m.calls.find(c=>c[0]==='agents.list')[1],{})
    assert(!m.calls.some(c=>c[0]==='workspace.list'))
  }
  const id='repo::/example/worktree'
  for(const hostId of ['runtime:paired','ssh:sample',undefined]){
    const m=mockHost(id)
    m.list=[{id,path:'/example/worktree',kind:'worktree',hostId,projectId:'repo'}]
    const {workspaceKey}=await m.run({focusOnly:true})
    const result=await m.run({workspaceId:workspaceKey,detailed:true})
    assert.equal(result.statusOnly,true)
    assert.equal(result.root.task,'Pack files')
    assert(result.notice)
  }
})

test('Visible workspace IDs, missed events and aborted requests stay scoped',async()=>{
  for(const id of ['identity:red','folder:test']){
    const m=mockHost(id)
    assert.deepEqual(await m.run({focusOnly:true}),{selected:true,workspaceKey:id})
    assert.equal((await m.run({workspaceId:id})).root.task,'Pack files')
    const out=m.run({workspaceId:id,detailed:true})
    m.focus={workspaceId:'identity:blue'}
    const result=await out
    assert.equal(result.workspaceChanged,true)
    assert.equal(result.root,null)
    const aborted=await m.run({focusOnly:true},{signal:{aborted:true}})
    assert.equal(aborted.workspaceChanged,true)
  }
})
