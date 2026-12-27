// Read only the named workspace's skill frames and reduced workflow graphs.
// No command text, model output, session data or raw paths reach the panel.
import {createHash} from 'node:crypto'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {lstatSync,opendirSync,openSync,closeSync,readSync,fstatSync} from 'node:fs'
import {localWorkspace,stillFocused} from './workspace.mjs'
import {clean} from './delegate.mjs'

const hex=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
const ownerKey=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const state=x=>['working','done','failed','cancelled'].includes(x)
const fresh=(v,now)=>Number.isSafeInteger(v)&&v>=now-14000&&v<=now+2000
const recent=(file,now)=>{
  const s=lstatSync(file,{throwIfNoEntry:false})
  return s?.isFile()&&s.nlink===1&&fresh(Math.floor(s.mtimeMs),now)&&s.size<=65536
}
const directory=file=>lstatSync(file,{throwIfNoEntry:false})?.isDirectory()
// These inputs are already opaque. A stable, domain-separated projection keeps
// IDs identical for a heartbeat, its committed graph and a reopened sidebar.
const stable=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32)
const labels=new Map(Object.entries({
  launch:['Start Codex','启动 Codex'],turn:['Process the task','处理任务'],
  command:['Run a command','运行命令'],change:['Edit files','修改文件'],
  search:['Look up information','检索资料'],tool:['Use a tool','调用工具'],
  plan:['Update the plan','更新计划'],reply:['Prepare the response','整理回复'],
  finish:['Finish execution','结束执行']
}))
const purposes=new Map(Object.entries({
  figure:['Work on figures','处理图表'],test:['Run checks','运行验证'],review:['Review work','核对内容'],
  palette:['Design a color palette','设计配色方案'],responsive:['Plan responsive layouts','设计响应式布局'],
  docs:['Work on documentation','处理文档'],search:['Find information','查找资料'],edit:['Make changes','修改项目']
}))
function childLabel(kind,zh){
  const planned=typeof kind==='string'&&kind.startsWith('plan:')
  const reported=typeof kind==='string'&&kind.startsWith('reported:')
  const text=purposes.get(planned?kind.slice(5):reported?kind.slice(9):kind)?.[zh?1:0]
  if(!text)return zh?'Codex 子任务':'Codex subtask'
  return planned?(zh?'计划 · ':'Planned · ')+text:text
}
function childTitle(text){
  if(typeof text!=='string'||[...text].length>72||!/\p{L}/u.test(text)||
    /[^\p{L}\p{N}_ ·,，、.。()（）+#:：?!？！—–-]/u.test(text)||
    /https?:|[a-z0-9_-]{30,}|password|passwd|secret|authorization|api[ _-]?key|private[ _-]?key|密码|密钥|令牌|\d{9,}|\b(?:bearer|token|cookie|pwd|sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-)|(?:^| )--?[a-z]|(?:^| )(?:cmd|powershell|pwsh|python[0-9.]*|node|bash|sh|npm|npx|git|curl|echo|ls|sudo|get-[a-z]+|set-[a-z]+|write-[a-z]+|codex exec)\b/i.test(text))return ''
  return clean(text,144)
}
function project(frame,key,run,now,zh,savedFlow){
  if(frame?.v!==(savedFlow?2:1)||frame.from!=='antigravity'||frame.to!=='codex'||
    (frame.owner!==undefined&&!ownerKey(frame.owner))||
    frame.key!==key||frame.run!==run||!hex(frame.flow)||!state(frame.state)||
    !Number.isSafeInteger(frame.at)||frame.at>now+2000||!Number.isSafeInteger(frame.started)||frame.started<1||
    frame.started>frame.at||!Array.isArray(frame.steps)||!Array.isArray(frame.children))return
  if(savedFlow){
    if(frame.format!=='weave-codex-stage'||frame.flow!==savedFlow||frame.state==='working')return
  }else if(!fresh(frame.at,now))return
  const time=n=>Number.isSafeInteger(n)&&n>=frame.started&&n<=frame.at
  if(frame.state!=='working'&&!time(frame.ended))return
  const steps=frame.steps.slice(-64).filter(x=>x&&labels.has(x.kind)&&time(x.at)&&state(x.state))
    .map(x=>({text:labels.get(x.kind)[zh?1:0],at:x.at,state:x.state}))
  const task=clean(frame.title,136)
  if(!task)return
  const last=steps.at(-1)
  const summary=frame.state==='working'?
    (last?last.text+(last.state==='done'?(zh?' · 已完成':' · Done'):last.state==='failed'?(zh?' · 失败':' · Failed'):''):''):
    frame.state==='done'?(zh?'Codex 已完成，结果已交回主线':'Codex finished and returned its response'):
    frame.state==='failed'?(zh?'Codex 执行失败':'Codex failed'):(zh?'Codex 已取消':'Codex cancelled')
  const flow=stable('direct-flow',key,frame.flow)
  const node={id:stable('direct',flow,run),agent:'codex',task,state:frame.state,summary,
    started:frame.started,ended:frame.state==='working'?undefined:frame.ended,steps,children:[],directStep:true}
  // Only explicit spawn edges can reach the root. Linking after validation
  // keeps out-of-order children and drops cycles and orphans without recursion.
  const children=new Map()
  for(const c of frame.children){
    if(!c||!hex(c.id)||children.has(c.id)||!time(c.started)||!state(c.state)||
      (c.parent!==''&&!hex(c.parent))||c.parent===c.id)continue
    if(c.state!=='working'&&(!time(c.ended)||c.ended<c.started))continue
    children.set(c.id,{parent:c.parent,kid:{
      id:stable('direct-child',node.id,c.id),agent:'codex',subagent:true,children:[],steps:[],
      task:childTitle(c.title)||childLabel(c.kind,zh),
      ...(c.state!=='working'&&typeof c.kind==='string'&&c.kind.startsWith('reported:')&&purposes.has(c.kind.slice(9))?
        {summary:(zh?'Codex 上报 · ':'Reported by Codex · ')+childLabel(c.kind,zh)}:{}),
      state:c.state,started:c.started,ended:c.state==='working'?undefined:c.ended}})
  }
  for(const {parent,kid} of [...children.values()].sort((a,b)=>a.kid.started-b.kid.started)){
    const owner=parent===''?node:children.get(parent)?.kid
    if(owner)owner.children.push(kid)
  }
  // A parent's return closes this branch of the graph, but does not prove
  // that any missing subtask succeeded. Walk only attached children, in
  // parent-first order, so a nearer explicit return always wins.
  const pending=[node]
  while(pending.length){
    const owner=pending.pop()
    for(const kid of owner.children){
      if(owner.ended!==undefined&&kid.state==='working'){
        kid.state='closed'
        kid.ended=owner.ended
        kid.summary=zh?'未单独上报结果':'No separate result reported'
      }
      if(kid.children.length)pending.push(kid)
    }
  }
  if(node.state==='working'){
    const running=node.children.filter(c=>c.state==='working').length
    const current=steps.findLast(s=>s.state==='working'&&s.text!==labels.get('turn')[zh?1:0])
    if(running)node.summary=zh?running+' 个子智能体执行中':running+(running===1?' subagent running':' subagents running')
    else if(current)node.summary=zh?'正在'+current.text:current.text
  }
  const before=typeof frame.before==='string'&&[...frame.before].length<=72?clean(frame.before,144):''
  return {flow,lead:clean(frame.lead,100),node,...(before?{before}:{}),...(frame.owner?{owner:frame.owner}:{})}
}
// The launcher commits immutable files by rename. Cache a single workspace
// and locale. A new stage or a removal changes its directory timestamp.
let savedCache
function frames(folder,key,now,zh,saved){
  const meta=lstatSync(folder,{throwIfNoEntry:false,bigint:true})
  if(!meta?.isDirectory()){
    if(saved)savedCache=undefined
    return []
  }
  const stamp=[folder,zh,meta.dev,meta.ino,meta.mtimeNs,meta.ctimeNs].join(':')
  if(saved&&savedCache?.stamp===stamp&&now<savedCache.until)return savedCache.rows
  const rows=[],dir=opendirSync(folder),limit=saved?16*1024*1024:65536
  let retry=false
  try{
    for(let entry;(entry=dir.readSync());){
      if(!entry.isFile())continue
      const match=saved?/^([a-f0-9]{32})\.([a-f0-9]{32})\.json$/.exec(entry.name):
        /^([a-f0-9]{32})\.json$/.exec(entry.name)
      if(!match)continue
      const path=join(folder,entry.name)
      let fd
      try{
        const before=lstatSync(path)
        if(!before.isFile()||before.size<2||before.size>limit||before.nlink!==1||
          !saved&&!fresh(Math.floor(before.mtimeMs),now))continue
        fd=openSync(path,'r')
        const info=fstatSync(fd)
        if(!info.isFile()||info.ino!==before.ino||info.dev!==before.dev||info.size!==before.size||info.nlink!==1)continue
        const buf=Buffer.alloc(info.size)
        if(readSync(fd,buf,0,info.size,0)!==info.size)continue
        const frame=JSON.parse(buf.toString('utf8'))
        const view=project(frame,key,saved?match[2]:match[1],now,zh,saved?match[1]:null)
        if(view)rows.push({group:frame.flow,view})
      }catch(err){
        if(err?.code)retry=true
      }finally{if(fd!==undefined)closeSync(fd)}
    }
  }finally{dir.closeSync()}
  if(saved)savedCache={stamp,rows,until:now+(retry?0:60000)}
  return rows
}
function currentFlows(records,includeRecent){
  // Saved versions come first. A still-visible terminal heartbeat or a stale
  // working copy must not add a second lane or reopen a finished stage.
  const groups=new Map(),seen=new Set()
  for(const {group,view} of records){
    const {node}=view
    if(seen.has(node.id))continue
    seen.add(node.id)
    const owner=view.owner||'',id=owner+'/'+group
    let flow=groups.get(id)
    if(!flow){
      flow={group,owner,parts:[],started:node.started,active:false}
      groups.set(id,flow)
    }
    flow.parts.push(view)
    flow.started=Math.min(flow.started,node.started)
    if(node.state==='working')flow.active=true
  }
  const retained=new Map()
  return [...groups.values()].sort((a,b)=>b.started-a.started||b.group.localeCompare(a.group))
    .filter((f,i)=>{
      if(!includeRecent&&!f.owner)return i===0||f.active
      if(f.active)return true
      const count=retained.get(f.owner)||0
      retained.set(f.owner,count+1)
      return count<32
    })
    .flatMap(f=>f.parts.sort((a,b)=>a.node.started-b.node.started||a.node.id.localeCompare(b.node.id)))
}
// A current-task label is an explicit, single-workspace notification.
// No session lookup, conversation polling or search for matching files.
function currentTask(folder,key,now){
  const path=join(folder,key+'.json')
  let fd
  try{
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat?.isFile()||stat.nlink!==1||stat.size<2||stat.size>2048)return
    fd=openSync(path,'r')
    const info=fstatSync(fd)
    if(!info.isFile()||info.nlink!==1||info.ino!==stat.ino||info.dev!==stat.dev||info.size!==stat.size)return
    const data=Buffer.alloc(info.size)
    if(readSync(fd,data,0,info.size,0)!==info.size)return
    const doc=JSON.parse(data.toString('utf8'))
    if(doc?.v!==1||doc.key!==key||doc.agent!=='antigravity'||!hex(doc.run)||
       !Number.isSafeInteger(doc.at)||doc.at<1||doc.at>now+2000||
       typeof doc.title!=='string'||[...doc.title].length>72||!doc.title.trim()||
       Object.keys(doc).sort().join(',')!==(hex(doc.resume)?'agent,at,key,resume,run,title,v':'agent,at,key,run,title,v'))return
    return {id:stable('main',key,doc.run),at:doc.at,title:clean(doc.title,144),
      ...(hex(doc.resume)?{resume:stable('direct-flow',key,doc.resume)}:{})}
  }catch{return}
  finally{if(fd!==undefined)closeSync(fd)}
}
export async function liveFrames(orca,focus,signal,zh,report,resolvedList){
  if(!focus?.id||signal?.aborted)return []
  try{
    const root=join(homedir(),'.agent-weave'),base=join(root,'live-v1'),saved=join(root,'flows-v2')
    if(!directory(root))return []
    const live=directory(base)&&recent(join(base,'ready'),Date.now())
    const stored=directory(saved)
    const labels=join(root,'main-v1')
    const hasLabel=report&&directory(labels)
    if(!live&&!stored&&!hasLabel)return []
    // Resolve only the active local workspace, without enabling detailed mode.
    const list=resolvedList===undefined?await orca.host.call('workspace.list',{}):resolvedList
    if(!await stillFocused(orca,focus,signal))return null
    if(!Array.isArray(list?.workspaces)||list.truncated)return []
    const local=localWorkspace(list,focus.id)
    if(!local)return []
    const normalized=p=>process.platform==='win32'?resolve(p).toLowerCase():resolve(p)
    // A shared folder has no reliable workspace-wide title. Only return
    // frames to the scoped reader, which requires an owner or hook flow ID.
    if(local.shared&&resolvedList===undefined)return []
    const key=createHash('sha256').update(normalized(local.cwd)).digest('hex')
    const now=Date.now()
    if(hasLabel&&!local.shared)report.value=currentTask(labels,key,now)
    return currentFlows([
      ...(stored?frames(join(saved,key),key,now,zh,true):[]),
      ...(live?frames(join(base,key),key,now,zh,false):[])
    ],resolvedList!==undefined)
  }catch{return []}
}
