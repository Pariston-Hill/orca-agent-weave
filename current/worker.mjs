import {resolveRequest,stillFocused} from './workspace.mjs'
import {liveFrames} from './live.mjs'
import {agentKey,clean,taskLabel} from './delegate.mjs'
import {visibleChat} from './journal.mjs'
import {dateNum,currentLayout,dispatches,status} from './source.mjs'
import {keyFor,rail,starts,subchatId,workKey} from './rail.mjs'

const active=s=>s==='working'||s==='waiting'
const ended=s=>['done','failed','cancelled'].includes(s)
const raw=value=>typeof value==='string'?value.replace(/^orca_session_id:/,''):''
const blank=notice=>({panes:[],sessions:[],selectedId:null,follow:true,notice,root:null,statusOnly:true})
const label=(s,agent)=>taskLabel(s,agent)
const tabTitle=(s,agent)=>{
  const text=label(s,agent)
  return /^(?:antigravity|codex|claude|gemini|chatgpt|new) (?:chat|session)$/i.test(text)?'':text
}
function matchAgent(tab,chat,agents){
  const ids=new Set([tab.id,tab.entityId,chat?.id,chat?.threadId].filter(Boolean))
  return agents.find(a=>ids.has(raw(a.sessionId))||ids.has(a.terminalId))
}
// Never pass through native IDs, host command text, or message bodies.
function project(node,scope,detail,depth=0,budget={nodes:128}){
  if(!node||depth>7||--budget.nodes<0)return
  const agent=agentKey(node.agent)
  const steps=detail?(node.steps||[]).slice(-48).map(s=>({text:clean(s.text,140),at:s.at,state:status(s.state)})):[]
  const children=[]
  for(const c of node.children||[]){
    const sub=project(c,scope,detail,depth+1,budget)
    if(sub)children.push(sub)
  }
  const childThread=node.subagent&&agent==='antigravity'&&(node.threadId||node.id)
  return {id:childThread?subchatId(childThread):keyFor(scope,node.id),agent,task:label(node.task,agent)||'',
    ...(node.subagent?{subagent:true,briefRank:node.briefRank}:{}),state:status(node.state),summary:detail?clean(node.summary,155):'',
    started:node.started,ended:node.ended,children,steps}
}

function linkDispatches(root,session,agents,visited=new Set(),depth=0){
  if(!root.started||!session||visited.has(session)||visited.size>=24||depth>4)return
  visited.add(session)
  const routes=dispatches(session,root.started,root.ended)
  for(const route of routes){
    const actor=route.orcaId&&agents.find(a=>raw(a.sessionId)===route.orcaId)
    if(actor){
      route.agent=agentKey(actor.agent)
      route.task=label(route.task)||label(actor.task?.title)||label(actor.task?.summary)||tabTitle(actor.title,route.agent)
      if(!ended(route.state)&&route.state==='unknown')route.state=status(actor.state)
    }
    const prior=root.children.find(c=>c.detached&&c.agent===route.agent&&c.task===route.task&&!c.orcaId)
    if(prior)Object.assign(prior,route)
    else root.children.push(route)
    linkDispatches(route,route.orcaId,agents,visited,depth+1)
  }
}

function buildPane(tab,layout,local,agents,frames,report,detail,english){
  const chat=local?visibleChat(tab,local.ids,detail,english):null
  const host=matchAgent(tab,chat,agents)
  const hostState=status(host?.state),hostStart=dateNum(host?.stateStartedAt)
  // A provider handoff can reach the host before the new turn marker.
  // Do not reuse the previous provider, task or branches for that request.
  const previous=chat?.root
  const nextRequest=!!chat?.submitted||(ended(previous?.state)&&previous.ended&&active(hostState)&&hostStart>previous.ended+250)
  const source=nextRequest?null:previous
  const agent=agentKey((nextRequest&&host?.agent)||chat?.agent||host?.agent||tab.agent)
  const identity=chat?.id||tab.entityId||tab.id
  const scope=keyFor('chat',layout.workspace,identity)
  const title=tabTitle(tab.title,agent)||tabTitle(chat?.title,agent)||tabTitle(host?.title,agent)
  const assignment=label(host?.task?.title,agent)||label(host?.task?.summary,agent)
  const thread=agent==='antigravity'?chat?.threadId:null
  const hooks=thread?starts(workKey(local.cwd),thread):[]
  const latest=hooks.at(-1)
  if(source?.started&&chat?.id)linkDispatches(source,chat.id,agents)
  const state=chat?.submitted?chat.state:source?.state&&source.state!=='unknown'?source.state:hostState
  const native=source?.turnId?keyFor(scope,'turn',source.turnId):undefined
  const started=source?.started||(active(state)?(active(chat?.state)&&chat.lastAt||hostStart):undefined)
  const single=!!local&&!local.shared&&layout.chatCount===1&&layout.tabs.length===1
  const manual=single&&agent==='antigravity'&&report&&!report.resume&&started&&report.at>=started-1000&&
    (!source?.ended||report.at<=source.ended+500)?report.title:''
  const linked=latest&&started&&latest.started>=started-1500&&(!source?.ended||latest.started<=source.ended+500)
  const requested=nextRequest?chat.submitted:source?.task
  const task=label(manual,agent)||label(requested,agent)||assignment||(linked?latest.task:'')||(nextRequest?'':title)
  const node=project(source||{id:identity,agent,state},scope,detail)
  const hookOnly=latest&&(!started||linked)&&!requested&&!assignment
  // The host can announce a handoff a tick before it supplies any title.
  // Keep the completed rail until a named request or its marker is present.
  const observed=(!nextRequest||task)&&(active(state)||ended(state)||assignment)
  const live=native||(observed&&!hookOnly)?{
    ...node,id:native||keyFor(scope,'host',started||chat?.lastAt||task||state),
    native,provisional:!native,agent,started,state,task:task||''
  }:null
  if(live){
    if(!live.ended&&ended(state))live.ended=chat?.lastAt||hostStart
    if(!detail&&!live.task&&source?.summary&&!ended(state))live.task=label(source.summary,agent)
  }
  const graph=rail({scope,live,hooks,frames:agent==='antigravity'?frames:[],thread,report,single})
  return {id:scope,title:title||graph.turns.at(-1)?.task||'',agent,position:tab.position,...graph}
}

export async function snapshot(orca,input={},context={}){
  const english=input.locale==='en'
  const t=(en,zh)=>english?en:zh
  const switched=()=>({...blank(t('Switching workspaces','正在切换工作区')),workspaceChanged:true})
  const {response,id,focus,agents,local,list}=await resolveRequest(orca,input,context,switched)
  if(response)return response
  const report={}
  const frames=local?await liveFrames(orca,focus,context.signal,!english,report,list):[]
  if(frames===null)return switched()
  const diag={}
  let layout=local&&currentLayout(local.ids,diag,english)
  if(!layout){
    // A sole API row is the only unambiguous fallback on older/remote hosts.
    if(agents.length!==1){
      const row=list?.workspaces?.find(w=>w.id===id)
      const cause=diag.code||(!id?t('No workspace ID','未收到工作区标识'):!list?t('Workspaces unavailable','工作区列表不可用'):
        !row?t('No matching workspace','工作区标识未匹配'):row.hostId&&row.hostId!=='local'?t('Remote workspace','远程工作区'):
        list.truncated?t('Partial workspace list','工作区列表不完整'):t('Local path not verified','本机路径未确认'))
      return blank(t('Current chat unavailable','暂时无法确认当前聊天')+' · '+cause)
    }
    const a=agents[0],ref=raw(a.sessionId)||a.terminalId
    if(!ref||!id)return blank(t('Waiting for the current chat ID','等待当前聊天的标识'))
    layout={workspace:id,chatCount:1,tabs:[{id:ref,agent:a.agent,kind:'host',focused:true,title:a.title}]}
  }
  const detail=!!local&&input.detailed===true
  const panes=layout.tabs.map(tab=>buildPane(tab,layout,local,agents,frames,report.value,detail,english))
  if(!await stillFocused(orca,focus,context.signal))return switched()
  const focusedPaneId=panes[layout.tabs.findIndex(t=>t.focused)]?.id||panes[0]?.id
  const notice=!panes.length?t('No visible chats','当前没有可见的聊天'):
    panes.some(p=>p.volatile)?t('Some timelines are available only while the panel stays open','部分轨迹仅在本次打开期间保留'):''
  // Orca validates the whole response as JSON before handing it to the panel.
  // Omit absent fields at every depth, e.g. ended on a running subtask.
  return JSON.parse(JSON.stringify({...blank(notice),statusOnly:!detail,focusedPaneId,panes}))
}
