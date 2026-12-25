import {createHmac,randomBytes} from 'node:crypto'
import path from 'node:path'
import {agentKey,clean,setAdapterLocale} from './delegate.mjs'
import {listChats,listTurns,readChat,setJournalLocale,clearJournalCache} from './journal.mjs'
import {getRecentTurns,readTranscript,clearTranscriptCache} from './transcripts.mjs'
import {dateNum,dispatches,focusedTab,status} from './source.mjs'

// Ephemeral, opaque selection keys keep local identifiers out of the frame.
// Inputs from the panel are never used to choose a file or query a database.
const salt=randomBytes(32)
const token=(...parts)=>createHmac('sha256',salt).update(JSON.stringify(parts)).digest('hex').slice(0,32)
let lastScope=''
let expires
function dropCache(){
  clearTimeout(expires)
  clearTranscriptCache()
  clearJournalCache()
  lastScope=''
}
function scope(key,locale){
  if(key!==lastScope){
    dropCache()
    lastScope=key
  }
  clearTimeout(expires)
  if(key)expires=setTimeout(dropCache,30000).unref()
  setJournalLocale(locale)
  setAdapterLocale(locale)
}
const ended=s=>['done','failed','cancelled'].includes(s)
const asText=(v,n=120)=>clean(v,n).replace(/(\*\*|__|^#+\s*|^[-*]\s+)/g,'').trim()
const timeLabel=x=>{
  if(!x)return ''
  const time=new Date(x)
  const p=n=>String(n).padStart(2,'0')
  return p(time.getMonth()+1)+'/'+p(time.getDate())+' '+p(time.getHours())+':'+p(time.getMinutes())+' '
}
function stableKeys(n){
  return [n.id,n.threadId,n.orcaId].filter(x=>x&&x!=='agent')
}
function same(a,b){
  const ids=stableKeys(a)
  if(stableKeys(b).some(k=>ids.includes(k)))return true
  // Only reconcile duplicate representations of a command, never separate sessions.
  if((a.threadId&&b.threadId)||(a.orcaId&&b.orcaId))return false
  if(a.agent!==b.agent||!a.task||!b.task||!a.started||!b.started)return false
  return Math.abs(a.started-b.started)<2500 && a.task.slice(0,70)===b.task.slice(0,70)
}
function merge(a,b,depth=0){
  if(!b||depth>6)return a
  if(!a)return b
  const out={...a}
  if((!a.agent||a.agent==='agent')&&b.agent)out.agent=b.agent
  if(!a.task||a.task==='子任务'||a.task==='协作任务'||a.task==='Subtask'||a.task==='Delegated task')out.task=b.task||a.task
  if(!out.summary)out.summary=b.summary
  if(!out.started)out.started=b.started
  if(!out.threadId)out.threadId=b.threadId
  if(!out.orcaId)out.orcaId=b.orcaId
  if((!a.state||a.state==='unknown'||(!ended(a.state)&&ended(b.state)))&&b.state){
    out.state=b.state
    if(b.summary)out.summary=b.summary
  }
  if(ended(out.state)&&!out.ended)out.ended=b.ended
  if(!out.steps?.length||((b.steps?.length||0)>out.steps.length && depth>0))out.steps=b.steps||[]
  const children=[...(a.children||[])]
  const used=new Set()
  for(const child of b.children||[]){
    const index=children.findIndex((node,i)=>!used.has(i)&&same(node,child))
    if(index===-1){used.add(children.length);children.push(child)}
    else{used.add(index);children[index]=merge(children[index],child,depth+1)}
  }
  out.children=children.sort((l,r)=>(l.started||0)-(r.started||0))
  return out
}
// A matching provider turn ID is the boundary. An older child from a previous
// request must not appear on the current graph even when the session is reused.
function readNative(session,turn,workspacePath){
  let n=readChat(session.id,turn?.turnId,session.workspaceId)
  if(!n)return null
  const ref=n.providerTurnId||turn?.providerTurnId
  if(n.threadId && (n.started||ref)){
    const tx=readTranscript(n.agent,n.threadId,workspacePath,n.started,ref)
    if(tx&&((ref&&tx.turnId===ref)||(!ref&&tx.started&&Math.abs(n.started-tx.started)<10000)))n=merge(n,tx)
  }
  return n
}
function linkChildren(parent,known,scope,depth=0){
  if(!parent||depth>4||scope.left<=0)return
  if(parent.orcaId&&parent.started&&scope.checked<12){
    scope.checked++
    const routed=dispatches(parent.orcaId,parent.started,parent.ended)
      .filter(child=>child.verifiedDispatch&&known.some(k=>k.id===child.orcaId))
    if(routed.length)parent.children=merge(parent,{children:routed}).children
  }
  for(let i=0;i<parent.children.length&&scope.left>0;i++){
    scope.left--
    let c=parent.children[i]
    const target=c.orcaId&&known.find(r=>r.id===c.orcaId)
    if(target&&!scope.visited.has(c.orcaId)&&scope.checked<12){
      scope.checked++
      scope.visited.add(c.orcaId)
      const rows=listTurns(c.orcaId,target.workspaceId)
      // A supervised worker or receipt provides the exact id. Bind the first
      // submission after launch, not a subsequent prompt in a reused tab.
      const first=rows.filter(x=>x.started && c.started && x.started>=c.started-2500 &&
        x.started<=Math.min(c.ended||Infinity,c.started+300000)).at(-1)
      const info=first?readChat(c.orcaId,first.turnId,target.workspaceId):null
      if(info){
        c=merge(c,info)
        if(info.state!=='unknown'&&!ended(c.state))c.state=info.state
        if(info.summary)c.summary=info.summary
      }else if(target && c.agent==='agent')c.agent=target.agent
    }
    parent.children[i]=c
    if(!c.orcaId||target)linkChildren(c,known,scope,depth+1)
  }
}
// Explicit fields only. IDs, times and bounded display text, never a raw tool
// payload or a path to the user's journal. Budget below the host RPC limit.
function publicNode(n,depth=0,budget={nodes:64,steps:240}){
  if(!n||depth>6||budget.nodes--<=0)return null
  const count=Math.min(budget.steps,depth===0?65:24,n.steps?.length||0)
  budget.steps-=count
  const steps=count?n.steps.slice(-count).map(s=>({text:asText(s.text,150),at:dateNum(s.at),state:status(s.state)})).filter(s=>s.text):[]
  const children=[]
  for(const c of n.children||[]){
    if(budget.nodes<=0)break
    const out=publicNode(c,depth+1,budget)
    if(out)children.push(out)
  }
  return {id:token('node',n.id),agent:agentKey(n.agent),task:asText(n.task,156),summary:asText(n.summary,190),
    started:dateNum(n.started),ended:dateNum(n.ended),state:status(n.state),steps,children}
}

const blank=notice=>({sessions:[],selectedId:null,follow:true,notice,root:null})

// The host gives the UI an opaque identity. Only the worker sees the exact
// project and path pair, and only after opt-in. Never infer a workspace by name.
function localWorkspace(list,id){
  const matches=list?.workspaces?.filter(w=>w.id===id)
  if(matches?.length!==1)return null
  const row=matches[0]
  if(row.hostId!==null&&row.hostId!=='local')return null
  const cwd=row.path
  if(typeof cwd!=='string'||!path.isAbsolute(cwd)||/^[\\/]{2}|[\0\r\n]/.test(cwd))return null
  if(row.kind==='folder'&&id.startsWith('folder:'))return {cwd,ids:[id]}
  if(row.kind!=='worktree'||!row.projectId)return null
  const raw=row.projectId+'::'+cwd
  const ids=[raw]
  if(process.platform==='win32')ids.push(raw.replaceAll('\\','/'))
  if(!id.startsWith('identity:')&&!ids.includes(id))return null
  // A raw journal key cannot distinguish duplicate worktrees at one path.
  if(list.workspaces.some(w=>w.id!==id&&w.projectId===row.projectId&&w.path===cwd))return null
  return {cwd,ids:[...new Set([...ids,id])]}
}

function sessionsFor(id,agents,chats){
  const rows=chats.map(r=>({...r,key:token(id,'chat',r.id),kind:'native'}))
  for(const [index,a] of agents.entries()){
    if(!a)continue
    const threadId=typeof a.sessionId==='string'?a.sessionId.replace(/^orca_session_id:/,''):null
    const agent=agentKey(a.agent)
    const matched=threadId&&rows.find(r=>r.id===threadId||(r.threadId===threadId&&agent===r.agent))
    if(matched){
      if(matched.state==='unknown')matched.state=status(a.state)
      continue
    }
    const key=token(id,'host',threadId||a.terminalId||index,agent)
    const assignment=asText(a.task?.title,135)
    rows.push({id:key,key,threadId,agent,kind:'host',terminalId:a.terminalId,
      assignment,title:asText(a.title,72)||assignment||agent,
      updatedAt:dateNum(a.stateStartedAt),state:status(a.state)})
  }
  return rows
}
function hostNode(s,turn,cwd){
  const tx=cwd&&s.threadId?readTranscript(s.agent,s.threadId,cwd,null,turn?.turnId):null
  if(turn)return tx
  let root=tx
  const current=s.state==='working'||s.state==='waiting'
  if(current&&root?.ended&&s.updatedAt&&root.ended<s.updatedAt-1500)root=null
  if(!root)root={id:s.id,agent:s.agent,steps:[],children:[],started:current?s.updatedAt:undefined}
  if(s.state!=='unknown'&&(current||!ended(root.state)))root.state=s.state
  if(current)delete root.ended
  root.task=s.assignment||root.task||s.title
  return root
}

function project(id,agents,local,input,locale){
  const zh=locale==='zh'
  const detailed=!!local
  scope(detailed?token(id,locale):'',locale)
  let tab
  const known=new Map()
  if(local){
    for(const key of local.ids){
      tab??=focusedTab(key)
      for(const c of listChats(key))if(!known.has(c.id))known.set(c.id,c)
    }
  }
  const chats=[...known.values()].filter(c=>c.tabId)
  const rows=sessionsFor(id,agents,chats)
  let notice=''
  if(input.detailed===true&&!detailed){
    notice=zh?'无法确认本地工作区，仅显示 Orca 状态。':'Could not confirm a local workspace. Showing Orca status only.'
  }
  if(!rows.length)return blank(notice)
  const explicit=typeof input.sessionId==='string'&&input.sessionId.length<=80?input.sessionId:''
  const focused=tab&&rows.find(r=>r.kind==='native'?(r.tabId===tab.id||r.id===tab.entityId):
    r.terminalId&&(r.terminalId===tab.id||r.terminalId===tab.entityId))
  const order=r=>(['working','waiting'].includes(r.state)?1e14:0)+(r.updatedAt||0)
  const fallback=focused||[...rows].sort((a,b)=>order(b)-order(a))[0]
  const chosen=rows.find(r=>explicit===r.key||explicit.startsWith(r.key+'/turn/'))||fallback
  const native=chosen.kind==='native'
  const recent=!detailed?[]:native?listTurns(chosen.id,chosen.workspaceId):
    getRecentTurns(chosen.agent,chosen.threadId,local.cwd)
  const older=recent.slice(1,12).map(t=>({...t,key:chosen.key+'/turn/'+token(id,chosen.key,t.turnId)}))
  const turn=older.find(t=>t.key===explicit)
  const follow=!turn&&chosen.key!==explicit
  const root=native?readNative(chosen,turn,local.cwd):hostNode(chosen,turn,local?.cwd)
  if(detailed&&root){
    if(native)root.orcaId=chosen.id
    linkChildren(root,[...known.values()],{left:64,checked:0,visited:new Set([root.orcaId])})
  }
  const sessions=rows.map(s=>({id:s.key,agent:agentKey(s.agent),state:s.state,title:clean(s.title,72)}))
  for(const t of older){
    const label=zh?'历史':'History'
    const children=t.childCount?(zh?'协作':'Branches')+' ×'+t.childCount+' · ':''
    sessions.push({id:t.key,agent:chosen.agent,state:t.state,title:label+' · '+children+timeLabel(t.started)+asText(t.task,42)})
  }
  if(!notice&&!focused&&follow&&rows.length>1)notice=zh?'按最近活动显示，可在上方选择会话。':'Showing recent activity. Choose another session above.'
  if(root?.children?.some(c=>c.detached&&c.state==='unknown')){
    notice=zh?'已分派，尚未收到可核实的返回记录。':'Dispatched. No confirmed return yet.'
  }
  return JSON.parse(JSON.stringify({sessions,selectedId:turn?.key||chosen.key,follow,notice,root:publicNode(root)}))
}

export async function snapshot(orca,input={},context={}){
  const call=(name,params={})=>orca.host.call(name,params)
  const locale=input?.locale==='zh'?'zh':'en'
  const switched=()=>blank(locale==='zh'?'正在切换工作区':'Workspace changed')
  const id=(await call('workspace.readContext'))?.workspaceId
  if(!id||id!==input?.workspaceId||context.signal?.aborted)return switched()
  const detailed=input.detailed===true
  const [agentData,list]=await Promise.all([
    Promise.resolve().then(()=>call('agents.list',{workspaceId:id})).catch(()=>null),
    detailed?Promise.resolve().then(()=>call('workspace.list')).catch(()=>null):null
  ])
  if(context.signal?.aborted||(await call('workspace.readContext'))?.workspaceId!==id)return switched()
  const agents=Array.isArray(agentData?.agents)?agentData.agents.slice(0,64):[]
  const local=detailed&&Array.isArray(list?.workspaces)?localWorkspace(list,id):null
  // No asynchronous work below here. One request always uses one locale and scope.
  return project(id,agents,local,input,locale)
}

export default function activate(orca){
  orca.panels.handle('snapshot',(input,context)=>snapshot(orca,input,context))
}
