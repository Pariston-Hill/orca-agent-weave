// Per-chat display records. Only reduced titles, opaque identifiers and state
// cross a refresh. No raw user input, replies, tool data, or absolute paths.
import {createHash,randomBytes} from 'node:crypto'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {closeSync,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync,opendirSync} from 'node:fs'
import {clean,agentKey,taskLabel} from './delegate.mjs'
import {branchBrief} from './brief.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
export const keyFor=(...parts)=>hash(JSON.stringify(parts)).slice(0,32)
export const subchatId=thread=>keyFor('subchat',hash(thread))
export const workKey=p=>hash(process.platform==='win32'?resolve(p).toLowerCase():resolve(p))
const end=s=>['done','failed','cancelled','closed'].includes(s)
const active=s=>s==='working'||s==='waiting'
const stamp=n=>Number.isSafeInteger(n)&&n>0&&n<=Date.now()+5000?n:undefined
const token=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)?v:undefined
const base=()=>join(homedir(),'.agent-weave')
const memory=new Map()
function folder(parts,create=false){
  let dir=base()
  for(const part of ['',...parts]){
    if(part)dir=join(dir,part)
    if(create)mkdirSync(dir,{recursive:true,mode:0o700})
    if(!lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return
  }
  return dir
}
function read(path,limit){
  const before=lstatSync(path,{throwIfNoEntry:false})
  if(!before)return
  if(!before.isFile()||before.nlink!==1||before.size>limit)throw Error('Invalid record')
  const fd=openSync(path,'r')
  try{
    const st=fstatSync(fd)
    if(st.dev!==before.dev||st.ino!==before.ino||st.nlink!==1||st.size!==before.size)throw Error('Changed record')
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}
function save(path,bytes){
  const temp=path+'.'+randomBytes(10).toString('hex')+'.tmp'
  writeFileSync(temp,bytes,{flag:'wx',mode:0o600})
  try{renameSync(temp,path)}
  finally{try{unlinkSync(temp)}catch{}}
}
function hookRows(dir,key,owner,root){
  const record=read(join(dir,owner+'.json'),262144)
  if(!record||record.v!==1||record.key!==key||record.owner!==owner||record.root!==root||!Array.isArray(record.turns))return []
  return record.turns.slice(-128).filter(t=>token(t?.id)&&stamp(t.at)&&taskLabel(t.title)&&
    (t.ended===undefined||stamp(t.ended)>=t.at)).map(t=>({
      id:keyFor(owner,t.id),agent:'antigravity',task:taskLabel(t.title),started:t.at,ended:t.ended,
      state:t.ended?(end(t.state)?t.state:'unknown'):'working',children:[],steps:[],
      flows:Array.isArray(t.flows)?t.flows.filter(token).map(f=>keyFor('direct-flow',key,f)):[]
    }))
}
export function starts(key,thread){
  if(!thread||!key)return []
  const owner=hash(thread)
  let turns=[]
  try{
    const dir=folder(['starts-v1',key])
    if(!dir)return []
    turns=hookRows(dir,key,owner,owner)
    if(!turns.length)return []
    const index=folder(['starts-v1',key,owner])
    if(!index)return turns
    const files=opendirSync(index)
    try{
      let count=0
      for(let file;(file=files.readSync())&&++count<=256;){
        if(!file.isFile()||!/^[a-f0-9]{64}\.json$/.test(file.name))continue
        const child=file.name.slice(0,-5)
        if(child===owner)continue
        try{
          for(const n of hookRows(dir,key,child,owner)){
            const parent=turns.findLast(t=>t.started<=n.started&&(!t.ended||n.started<=t.ended))
            if(parent)parent.children.push({...n,id:keyFor('subchat',child),subagent:true})
          }
        }catch{}
      }
    }finally{files.closeSync()}
  }catch{}
  return turns
}

// Hooks and background frames may only supply a label. Rank it on arrival,
// including the first snapshot, and retain the rank across panel restarts.
const ranked=n=>Number.isInteger(n.briefRank)&&n.briefRank>=0&&n.briefRank<=4
function brief(node,request){
  const source=request!==undefined&&!ranked(node)?branchBrief({label:node.task,request}):node
  const task=taskLabel(source.task,node.agent)
  const briefRank=!task?0:ranked(source)?source.briefRank:/\p{Script=Han}/u.test(task)?3:0
  return {task,briefRank}
}

// Whitelist the fields again on disk reads. In particular expanded details
// are never persisted or restored once access to current steps is switched off.
function reduced(node,depth=0,budget={n:256}){
  if(!node||!token(node.id)||depth>8||--budget.n<0)return null
  const state=active(node.state)||end(node.state)?node.state:'unknown'
  return {id:node.id,agent:agentKey(node.agent),state,
    ...(node.subagent?{subagent:true,...brief(node)}:{task:clean(node.task,144)}),
    started:stamp(node.started),ended:stamp(node.ended),steps:[],
    children:(Array.isArray(node.children)?node.children:[]).slice(0,128).map(c=>reduced(c,depth+1,budget)).filter(Boolean),
    ...(node.directStep?{directStep:true}:{}),
    ...(node.direct?{direct:true,statusGroup:true,before:clean(node.before,100),
      ...(token(node.resume?.id)?{resume:{id:node.resume.id,title:clean(node.resume.title,100),state:node.resume.state}}:{})}:{}),
    ...(!depth?{native:token(node.native),hook:token(node.hook),provisional:node.provisional===true}:{})}
}
function mergeChild(prior,item,request){
  // Status and title can arrive independently. A late heartbeat cannot
  // reopen a finished branch, but it can still supply its assignment.
  const finished=end(prior?.state)
  const conflicting=finished&&item.state!==prior.state&&!(item.ended>(prior.ended||0))
  const stale=finished&&(!end(item.state)||item.state==='closed'||
    prior.state!=='closed'&&(item.ended<prior.ended||conflicting))
  const missing=active(prior?.state)&&!active(item.state)&&!end(item.state)
  const child={...(stale||missing?prior:item),started:prior?.started||item.started,children:item.children}
  if(finished)child.ended||=prior.ended
  if(item.subagent||prior?.subagent){
    const next=brief(item,request)
    const best=prior?.task&&prior.briefRank>=next.briefRank?prior:next
    child.subagent=true
    child.task=best.task
    child.briefRank=best.briefRank
  }else child.task||=prior?.task||''
  return child
}
function mergeChildren(old,items,request){
  const result=new Map((old||[]).map(n=>[n.id,n]))
  for(const item of items){
    const prior=result.get(item.id)
    const child=mergeChild(prior,item,request)
    child.children=mergeChildren(prior?.children,item.children||[],request===undefined?undefined:child.task)
    result.set(item.id,child)
  }
  return [...result.values()].sort((a,b)=>(a.started||0)-(b.started||0))
}
function attachFrames(turns,frames,owner,report,single){
  for(const frame of frames){
    if(frame.owner&&frame.owner!==owner)continue
    const n=frame.node
    const turn=turns.findLast(t=>t.flows?.includes(frame.flow))||
      turns.findLast(t=>t.children.some(c=>c.id===n.id))||
      ((frame.owner===owner&&owner||!frame.owner&&single)&&turns.findLast(t=>
        t.agent==='antigravity'&&t.started&&n.started>=t.started-1000&&(!t.ended||n.started<=t.ended+1000)))
    if(!turn)continue
    turn.direct=turn.statusGroup=true
    turn.task||=frame.lead
    if(frame.before)turn.before=frame.before
    turn.children=mergeChildren(turn.children,[n],turn.task)
    if(report?.resume===frame.flow&&n.ended&&report.at>=n.ended){
      turn.resume={title:report.title,id:report.id,state:turn.state}
    }
  }
}

function mergeTurn(old,current){
  const request=current.hook?current.task||old?.task||'':undefined
  if(!old)return {...current,children:mergeChildren([],current.children,request)}
  // Selecting a new provider changes the session before it creates a turn.
  // A completed marker still belongs to the provider that ran it.
  if(old.native&&old.native===current.native&&end(old.state)&&old.agent!==current.agent){
    return {...old,steps:current.steps,summary:current.summary}
  }
  const state=end(old.state)&&current.state==='unknown'?old.state:current.state
  return {...old,...current,id:old.id,native:current.native||old.native,hook:current.hook||old.hook,
    started:old.hook&&current.native&&old.started&&current.started?
      Math.min(old.started,current.started):current.started||old.started,task:current.task||old.task,state,
    ended:active(state)?undefined:current.ended||old.ended,
    children:mergeChildren(old.children,current.children,request)}
}
const byStart=(a,b)=>(a.started||0)-(b.started||0)
function reconcile(previous,live,hooks,frames,owner,report,single){
  const turns=previous.slice()
  // A cold provider can take much longer than the normal 15s clock skew.
  // Only extend the window for this chat's still-open, matching submission.
  const sameSubmission=(t,n)=>t&&!t.native&&active(t.state)&&
    t.task&&t.task===n.task&&n.started>=t.started&&n.started-t.started<300000
  const put=(old,turn)=>{
    const merged=mergeTurn(old,turn)
    if(!old)turns.push(merged)
    else turns[turns.indexOf(old)]=merged
  }
  // Hook IDs and native turn IDs are both stable. A hook can arrive before
  // the native turn marker, after it, or while the tab is in the background.
  for(const h of hooks){
    const existing=turns.find(t=>t.hook===h.id)
    const match=existing||turns.findLast(t=>!t.hook&&t.agent==='antigravity'&&t.started&&
      h.started>=t.started-1500&&(t.ended?h.started<=t.ended:Math.abs(t.started-h.started)<15000||t.provisional&&sameSubmission(t,h)))
    const next={...h,hook:h.id}
    if(match?.native){
      next.state=match.state
      next.ended=match.ended
      next.started=match.started
      next.task=match.task||h.task
    }
    put(match,next)
  }
  if(live){
    // A replayed wake-up for a prior child can be appended after the new
    // submission. Match by start time before picking the pending request.
    if(hooks.length)turns.sort(byStart)
    const pending=turns.at(-1)
    const old=live.native&&turns.find(t=>t.native===live.native)
    const matchingHook=t=>t?.hook&&t.agent===live.agent&&sameSubmission(t,live)
    const delayed=matchingHook(pending)&&!turns.some(t=>t!==pending&&matchingHook(t))
    const provisional=pending?.provisional&&!pending.hook&&(sameSubmission(pending,live)||pending.agent===live.agent&&
      (!end(pending.state)||!active(live.state))&&(!live.started||!pending.started||Math.abs(live.started-pending.started)<15000))
    const candidate=old||turns.findLast(t=>!t.native&&t.hook&&t.agent===live.agent&&
      (live.started?t.started>=live.started-1500&&(!live.ended||t.started<=live.ended+500):
        active(live.state)&&!t.ended))||
      (delayed||provisional?pending:null)
    const match=candidate||turns.find(t=>t.id===live.id)
    if(match?.hook&&!live.task)live.task=match.task
    put(match,live)
  }
  turns.sort(byStart)
  // A former build could leave an empty host placeholder immediately
  // before its confirmed marker. Only discard an unbound, unfinished stub.
  for(let i=turns.length-1;i>0;i--){
    const t=turns[i],stub=turns[i-1]
    if(t.native&&stub.provisional&&!stub.native&&!stub.hook&&!stub.ended&&stub.state==='unknown'&&
      !stub.children.length&&!stub.steps.length&&stub.agent===t.agent&&stub.task&&stub.task===t.task&&
      stub.started&&t.started-stub.started<=1500)turns.splice(i-1,1)
  }
  // A child finishing can wake Antigravity again during the same request.
  // Attach those hook events to the confirmed turn. Never fold two native
  // requests together, even if the user submits exactly the same prompt.
  for(let i=turns.length-1;i>0;i--){
    const extra=turns[i]
    if(extra.native||!extra.hook||!extra.started||!extra.task)continue
    const parent=turns.findLast(t=>t.native&&t.agent===extra.agent&&t.started<=extra.started)
    if(!parent||parent.task!==extra.task)continue
    if(parent.ended?extra.started>parent.ended:parent.native!==live?.native||!active(live.state))continue
    parent.children=mergeChildren(parent.children,extra.children)
    parent.flows=[...new Set([...(parent.flows||[]),...(extra.flows||[])])]
    turns.splice(i,1)
  }
  attachFrames(turns,frames,owner,report,single)
  for(const [i,t] of turns.entries()){
    if(i<turns.length-1&&active(t.state))t.state='unknown'
    // The hook knows the top-level owner, while a native event can name
    // the exact parent later. Prefer that more specific edge.
    const direct=new Map(t.children.filter(c=>c.subagent).map(c=>[c.id,c]))
    const nested=new Set()
    function collect(n,depth=0){
      if(depth>1&&n.subagent&&direct.has(n.id)){
        Object.assign(n,mergeChild(direct.get(n.id),n))
        nested.add(n.id)
      }
      for(const c of n.children)collect(c,depth+1)
    }
    collect(t)
    t.children=t.children.filter(c=>!nested.has(c.id))
    const close=(node,closed)=>{
      if(closed&&active(node.state)&&!node.directStep)node.state='closed'
      for(const c of node.children)close(c,end(node.state))
    }
    close(t,false)
  }
  return turns.slice(-128)
}

export function rail({scope,live,hooks=[],frames=[],thread,report,single}){
  const file=join(base(),'rails-v1',scope+'.json')
  let previous=[],writable=true
  try{
    const data=folder(['rails-v1'])&&read(file,4*1024*1024)
    if(data){
      if(data.v!==1||data.scope!==scope||!Array.isArray(data.turns))throw Error('Invalid rail')
      previous=data.turns.slice(-128).map(n=>reduced(n)).filter(Boolean)
    }
  }catch{writable=false}
  if(memory.has(file))previous=memory.get(file)
  const encode=turns=>JSON.stringify({v:1,scope,turns})
  const before=encode(previous)
  const rows=reconcile(previous,live,hooks,frames,thread&&hash(thread),report,single)
  const saved=rows.map(n=>reduced(n)).filter(Boolean)
  let text=encode(saved)
  while(saved.length>1&&Buffer.byteLength(text)>4000000){saved.shift();text=encode(saved)}
  if(before!==text||memory.has(file)){
    try{
      if(!writable||!folder(['rails-v1'],true))throw Error('No local storage')
      save(file,text)
      memory.delete(file)
    }catch{
      writable=false
      if(memory.size>=24)memory.delete(memory.keys().next().value)
      memory.set(file,saved)
    }
  }
  // Hook bookkeeping and native identities are private to this module.
  function display(n){
    const {flows,native,hook,owner,provisional,threadId,briefRank,...publicNode}=n
    publicNode.children=n.children.map(display)
    return publicNode
  }
  return {turns:rows.map(display),volatile:!writable}
}
