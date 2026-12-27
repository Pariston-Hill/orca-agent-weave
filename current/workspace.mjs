// Orca can omit a path-bearing workspaceId from a panel and its events.
// Resolve it in the worker. Never send the raw path or guess by name/branch.
import {readFocus,stillFocused} from '../workspace.mjs'
import path from 'node:path'

// Keep the same opaque key when the panel moves between modes.
export {readFocus,stillFocused,opaqueKey} from '../workspace.mjs'

// The panel's key only pins the request. All host calls use the worker's own ID.
// A missing ID on both surfaces permits only the host's current status API.
export async function resolveRequest(orca,input,context,switched){
  const signal=context?.signal
  if(signal?.aborted)return {response:switched()}
  const focus=await readFocus(orca)
  const {id,selected,workspaceKey}=focus
  if(signal?.aborted)return {response:switched()}
  if(input?.focusOnly===true)return {response:{selected,workspaceKey}}
  if(!selected||workspaceKey!==input?.workspaceId)return {response:switched()}
  const call=(method,args)=>Promise.resolve().then(()=>orca.host.call(method,args)).catch(()=>null)
  let [data,list]=await Promise.all([
    call('agents.list',id?{workspaceId:id}:{}),
    id?call('workspace.list',{}):null
  ])
  if(id&&!data&&!signal?.aborted)data=await call('agents.list',{})
  if(!await stillFocused(orca,focus,signal))return {response:switched()}
  const agents=Array.isArray(data?.agents)?data.agents.filter(a=>a&&(a.workspaceId==null||a.workspaceId===id)).slice(0,64):[]
  const local=!!id&&Array.isArray(list?.workspaces)?localWorkspace(list,id):null
  return {id,focus,agents,local,list}
}

export function localWorkspace(list,id){
  const matches=list.workspaces.filter(w=>w?.id===id)
  if(matches?.length!==1)return null
  const row=matches[0]
  if(row.hostId!==null&&row.hostId!=='local')return null
  const cwd=row.path
  if(typeof cwd!=='string'||!path.isAbsolute(cwd)||/^[\\/]{2}|[\0\r\n]/.test(cwd))return null
  const normalized=value=>process.platform==='win32'?path.normalize(value).toLowerCase():path.normalize(value)
  const shared=list.truncated||list.workspaces.some(w=>w&&w.id!==id&&typeof w.path==='string'&&
    (w.hostId===null||w.hostId==='local')&&normalized(w.path)===normalized(cwd))
  if(row.kind==='folder'&&id.startsWith('folder:'))return {cwd,ids:[id],shared}
  if(!['worktree','folder'].includes(row.kind)||!row.projectId)return null
  const raw=row.projectId+'::'+cwd
  const ids=[raw]
  if(process.platform==='win32')ids.push(raw.replaceAll('\\','/'))
  // Multiple Orca workspaces may use the very same project and directory.
  // The extra suffix is part of their identity. Never strip it or try a
  // sibling's raw key. Only a unique workspace may need a legacy alias.
  const suffixed=ids.some(s=>id.startsWith(s+'::'))
  if(!suffixed&&!id.startsWith('identity:')&&!ids.includes(id))return null
  return {cwd,shared,ids:shared||suffixed?[id]:[...new Set([id,...ids])]}
}
