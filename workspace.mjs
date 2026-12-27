// Orca can omit a path-bearing workspaceId from a panel and its events.
// Resolve it in the worker. Never send the raw path or guess by name/branch.
import {createHmac,randomBytes} from 'node:crypto'
import path from 'node:path'

const secret=randomBytes(32)
export function opaqueKey(type,id){
  return createHmac('sha256',secret).update(JSON.stringify([type,id])).digest('hex').slice(0,32)
}
function panelKey(id){
  if(!id)return null
  if(id.startsWith('identity:')||id.startsWith('folder:')||/^[a-z0-9_-]+$/i.test(id))return id
  return 'opaque:'+opaqueKey('focus',id)
}
export async function readFocus(orca){
  const ctx=await orca.host.call('workspace.readContext',{})
  const raw=ctx?.workspaceId
  const id=typeof raw==='string'&&raw.trim()&&raw.length<=1024?raw:null
  const selected=!!ctx&&typeof ctx==='object'&&!Array.isArray(ctx)
  // For a keyless host response, changes to visible metadata can invalidate
  // a pending status poll, but can never authorize or select a workspace.
  const hint=!id&&selected?JSON.stringify([ctx.displayName,ctx.branch,ctx.terminals?.map(t=>t.id)]):null
  return {id,selected,workspaceKey:panelKey(id),hint}
}
export async function stillFocused(orca,focus,signal){
  if(signal?.aborted)return false
  const next=await readFocus(orca)
  return !signal?.aborted&&next.selected===focus.selected&&next.id===focus.id&&next.hint===focus.hint
}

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
  const detailed=!!id&&input.detailed===true
  const call=(method,args)=>Promise.resolve().then(()=>orca.host.call(method,args)).catch(()=>null)
  let [data,list]=await Promise.all([
    call('agents.list',id?{workspaceId:id}:{}),
    detailed?call('workspace.list',{}):null
  ])
  if(id&&!data&&!signal?.aborted)data=await call('agents.list',{})
  if(!await stillFocused(orca,focus,signal))return {response:switched()}
  const agents=Array.isArray(data?.agents)?data.agents.filter(a=>a&&(a.workspaceId==null||a.workspaceId===id)).slice(0,64):[]
  const local=detailed&&Array.isArray(list?.workspaces)?localWorkspace(list,id):null
  return {id,focus,agents,local}
}

export function localWorkspace(list,id){
  const matches=list.workspaces.filter(w=>w?.id===id)
  if(matches?.length!==1)return null
  const row=matches[0]
  if(row.hostId!==null&&row.hostId!=='local')return null
  const cwd=row.path
  if(typeof cwd!=='string'||!path.isAbsolute(cwd)||/^[\\/]{2}|[\0\r\n]/.test(cwd))return null
  if(row.kind==='folder'&&id.startsWith('folder:'))return {cwd,ids:[id]}
  if(!['worktree','folder'].includes(row.kind)||!row.projectId)return null
  const raw=row.projectId+'::'+cwd
  const ids=[raw]
  if(process.platform==='win32')ids.push(raw.replaceAll('\\','/'))
  if(!id.startsWith('identity:')&&!ids.includes(id))return null
  // A raw journal key cannot distinguish duplicate worktrees at one path.
  if(list.truncated||list.workspaces.some(w=>w&&w.id!==id&&w.projectId===row.projectId&&
    typeof w.path==='string'&&path.normalize(w.path)===path.normalize(cwd)))return null
  return {cwd,ids:[...new Set([...ids,id])]}
}
