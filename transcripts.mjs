// Local transcript reader. No directory-wide content scans, writes, subprocesses or model calls.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { homedir } from 'node:os'
import { parseDelegation, parseReceipt, clean, agentKey, adapterLabel as L } from './delegate.mjs'
import { orcaHome } from './paths.mjs'

const histories = new Map()
const locations = new Map()
export function clearTranscriptCache(){
  histories.clear()
  locations.clear()
}
const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 36
const MAX_BRANCHES = 28
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{4,110}$/i.test(id)
function remember(map,key,value,max) {
  map.delete(key)
  map.set(key,value)
  if (map.size > max) map.delete(map.keys().next().value)
}
function local(dir) {
  return typeof dir==='string' && dir.length<4096 && !dir.includes('\0') &&
    path.isAbsolute(dir) && !/^[\\/]{2}|^\/(?:net|afs)\//i.test(dir) &&
    (process.platform!=='win32' || /^[A-Z]:[\\/]/i.test(dir))
}
// Never follow a symlink or a junction in a provider-controlled directory.
function safeDir(dir) {
  if(!local(dir))return false
  try {
    const root=path.parse(dir).root
    let current=root
    for(const part of dir.slice(root.length).split(path.sep)){
      if(!part)continue
      if(part==='..')return false
      current=path.join(current,part)
      if(!fs.lstatSync(current).isDirectory())return false
    }
    return true
  } catch { return false }
}
function regular(file) {
  try { return local(file) && safeDir(path.dirname(file)) && fs.lstatSync(file).isFile() } catch { return false }
}
function rollout(dir,id) {
  if(!safeDir(dir))return
  let handle
  try {
    handle=fs.opendirSync(dir)
    for(let i=0;i<4096;++i){
      const e=handle.readSync()
      if(!e)break
      const match=e.name.match(/^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(?:\.\d+)?Z?-(.+)\.jsonl$/)
      if(e.isFile() && match?.[1]===id)
        return path.join(dir,e.name)
    }
  } catch { return } finally { handle?.closeSync() }
}
function codexRoots() {
  const home=homedir()
  const app=orcaHome()
  return [...new Set([local(app) && path.join(app,'codex-runtime-home','home'),
    process.env.CODEX_HOME,local(home)&&path.join(home,'.codex')].filter(local).map(p=>path.join(p,'sessions')))]
}
function dayDirs(id,time) {
  const days=new Set()
  const uuidTime=/^[a-f\d]{8}-[a-f\d]{4}-7/i.test(id) ? parseInt(id.slice(0,13).replace('-',''),16) : 0
  for(const ref of [uuidTime,time,Date.now()]) {
    if (!Number.isFinite(ref) || ref<1e12 || ref>9e12) continue
    for(const delta of [0,-86400000,86400000]) {
      const d=new Date(ref+delta)
      const n=x=>String(x).padStart(2,'0')
      days.add(path.join(String(d.getFullYear()),n(d.getMonth()+1),n(d.getDate())))
    }
  }
  return days
}
function locate(agent,id,cwd,time) {
  const roots=agent==='codex'?codexRoots():[process.env.CLAUDE_CONFIG_DIR,local(homedir())&&path.join(homedir(),'.claude')].filter(local)
  const key=JSON.stringify([agent,id,agent==='claude'?cwd:'',roots])
  const hit=locations.get(key)
  if (hit && hit.until>Date.now()) return hit.file
  let file
  if (agent==='codex') {
    const folders=dayDirs(id,time)
    outer: for(const root of roots) {
      if(!safeDir(root))continue
      for(const day of folders) {
        const dir=path.join(root,day)
        file=rollout(dir,id)
        if(file)break outer
      }
    }
  } else if (local(cwd)) {
    const names=new Set([cwd,cwd.replaceAll('\\','/'),cwd.replace(/^[a-z]/i,c=>c.toLowerCase())]
      .map(c=>c.replace(/[^a-zA-Z0-9]/g,'-')))
    outer: for(const root of roots) {
      for(const name of names) {
        const candidate=path.join(root,'projects',name,id+'.jsonl')
        if(regular(candidate)){file=candidate;break outer}
      }
    }
  }
  remember(locations,key,{file,until:Date.now()+(file?60000:3000)},100)
  return file
}

const ms = input => {
  const n=typeof input==='number' ? input : Date.parse(input)
  return Number.isFinite(n) && n>0 ? n<1e11?n*1000:n : undefined
}
const json = s => {try {return typeof s==='string'?JSON.parse(s):s} catch{return null}}
const fallbackTask=()=>L('Delegated task','协作任务')
const toolStep=c=>c?L('Called ','调用 ')+c.agent:L('Ran a command','执行命令')
const privatePhase=p=>/^(?:analysis|reasoning|thinking|internal|private|hidden)$/i.test(String(p||''))
function short(text) {
  if (typeof text !== 'string') return ''
  const line=text.slice(0,600).replace(/^\s*(?:#{1,5}|[-*])\s+/,'').split(/\r?\n/)[0].trim()
  if (!line || /^[<{\[]|^You are |^System:|^# (?:AGENTS|Instructions)|^\s*(?:powershell|pwsh|cmd|bash|sh|npm|git|curl)\b/i.test(line)) return ''
  if (/(?:[A-Za-z\d_-]{30,}|password|passwd|authorization|bearer |secret|token\s*[=:]|private.key|api[_ -]?key|密钥|密码|令牌|[A-Za-z]:[\\/]|\/(?:home|Users)\/|https?:\/\/)/i.test(line))return ''
  return clean(line,90)
}
function newState(agent,id) {
  return {agent,id,pos:0,n:null,recent:[],calls:new Map(),byThread:new Map(),parent:null,skip:0,ordinal:0,wrong:false}
}
function start(s,at,task,id) {
  s.calls.clear();s.byThread.clear();s.pending=[]
  if(s.n && !s.n.transient){
    s.recent.unshift(s.n)
    if(s.recent.length>11)s.recent.pop()
  }
  const turnId=typeof id==='string' && /^[\w.:-]{1,160}$/.test(id) ? id : 'turn-'+(at||0)+'-'+s.ordinal
  s.n={id:s.id,threadId:s.id,turnId,agent:s.agent,task:short(task),started:at,state:'working',steps:[],children:[]}
}
function step(n,text,at,state) {
  if(!text)return
  n.summary=text
  const last=n.steps.at(-1)
  if(last?.text===text && last.state===state){last.at=at;return}
  n.steps.push({text,at,state})
  if(n.steps.length>MAX_ROWS)n.steps.shift()
}
function finish(n,state,at,summary) {
  if(!n)return
  n.state=state
  if(['done','failed','cancelled'].includes(state))n.ended=at
  else delete n.ended
  if(summary)n.summary=summary
}
function branch(s,call,agent,task,at) {
  if (!call || !s.n || typeof call!=='string' || !/^[\w.:-]{1,220}$/.test(call))return
  let child=s.calls.get(call)
  if(!child) {
    child={id:call,agent,task:short(task)||fallbackTask(),state:'working',started:at,steps:[],children:[]}
    s.n.children.push(child)
    s.calls.set(call,child)
    if (s.n.children.length>MAX_BRANCHES) {
      const old=s.n.children.shift()
      for(const [key,value] of s.calls)if(value===old)s.calls.delete(key)
      s.pending=s.pending.filter(c=>c!==old)
      if(old.threadId)s.byThread.delete(old.threadId)
    }
  }
  return child
}
// Explicit provider events establish a subagent. A CLI can run the same
// provider without creating a native child.
function subagent(s,call,task,at,thread) {
  if(thread===s.id||(!call&&!validId(thread)))return
  const current=s.calls.get(call||thread)
  if(current&&(!current.subagent||thread&&current.threadId&&thread!==current.threadId))return
  const child=current||s.byThread.get(thread)||branch(s,call||thread,s.agent,task,at)
  if(!child)return
  child.subagent=true
  if(child.task===fallbackTask())child.task=short(task)||child.task
  bind(s,child,thread)
  return child
}
function bind(s,child,id) {
  if(!child?.subagent||!validId(id)||id===s.id||child.threadId&&child.threadId!==id)return
  // The activity card can arrive before the spawn receipt under a different
  // call ID. Only a matching thread ID can join those two records.
  const previous=s.byThread.get(id)
  if(previous&&previous!==child){
    if(!child.ended&&(previous.ended||previous.state==='waiting'))finish(child,previous.state,previous.ended,previous.summary)
    if(child.task===fallbackTask())child.task=previous.task
    s.n.children=s.n.children.filter(c=>c!==previous)
    for(const [key,value] of s.calls)if(value===previous)s.calls.set(key,child)
  }
  child.threadId=id
  s.byThread.set(id,child)
}
function stateOf(value) {
  const status=typeof value==='string'?value:Object.keys(value||{})[0]
  if(/^(completed?|done|succeeded|success|finished)$/i.test(status)) return 'done'
  if(/^(failed|failure|error|errored|denied|not_found|notFound)$/i.test(status)) return 'failed'
  if(/^(interrupted|aborted|cancelled|canceled|shutdown|closed|stopped)$/i.test(status))return 'cancelled'
  if(/^(waiting|blocked)$/i.test(status))return 'waiting'
  return 'working'
}
// A wait response and an activity card may report the same return. Keep
// the first terminal time and accept a later, filtered result summary.
function report(child,status,at) {
  if(!child?.subagent||!status)return
  const state=stateOf(status)
  const summary=short(status.completed)
  if(child.ended){
    if(child.state===state&&summary&&!child.summary)child.summary=summary
    return
  }
  finish(child,state,at,summary)
}
// A Codex exec wrapper and its CommandExecution event may have different call IDs.
// Match each submitted command to a single execution, then retain both IDs.
function command(s,id,input,at,wrapper=false) {
  const existing=s.calls.get(id)
  if(existing?.subagent)return
  if(existing){
    if(!wrapper)s.pending=s.pending.filter(c=>c!==existing)
    return existing
  }
  let cmd=input
  if(Array.isArray(input)){
    if(!input.length || input.length>100 || input.some(a=>typeof a!=='string'||a.length>12000))return
    cmd=/^(?:bash|sh|pwsh|powershell|cmd|zsh)(?:\.exe)?$/i.test(input[0].split(/[\\/]/).at(-1)) ?
      input.at(-1) : input.map(a=>/[\s"']/.test(a)?JSON.stringify(a):a).join(' ')
  }
  if (typeof cmd!=='string'||cmd.length>12000)return
  const d=parseDelegation(cmd)
  if(!d?.agent)return
  if(!wrapper && id){
    const index=s.pending.findIndex(c=>c.agent===d.agent && c.task===(short(d.task)||fallbackTask()) &&
      (!at||!c.started||Math.abs(at-c.started)<120000))
    if(index>=0){
      const [c]=s.pending.splice(index,1)
      s.calls.set(id,c)
      return c
    }
  }
  const c=branch(s,id,d.agent,d.task,at)
  if(c && d.detached)c.detached=true
  if(wrapper&&c){
    s.pending.push(c)
    if(s.pending.length>MAX_BRANCHES)s.pending.shift()
  }
  return c
}
// Handle only a literal command at the start of a submitted tool invocation.
// Never evaluate expressions, inspect environment values or infer calls from mentions.
function firstLiteral(input) {
  if(typeof input!=='string'||input.length>16000)return
  const match=input.match(/^\s*(?:\/\/\s*@exec[^\n]*\n\s*)?(?:(?:const|let|var)\s+\w+\s*=\s*)?(?:text\(\s*)?await\s+tools\.exec_command\(\s*\{\s*["']?cmd["']?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*[,}]/)
  if(!match){
    // A simple template literal is safe only when it contains no interpolation.
    const literal=input.match(/^\s*(?:\/\/\s*@exec[^\n]*\n\s*)?(?:(?:const|let|var)\s+\w+\s*=\s*)?(?:text\(\s*)?await\s+tools\.exec_command\(\s*\{\s*["']?cmd["']?\s*:\s*\x60([^\x60$\\]*)\x60\s*[,}]/)
    return literal?.[1]
  }
  const quoted=match[1]
  if(quoted.startsWith('"'))return json(quoted)
  const inner=quoted.slice(1,-1)
  if(!/\\[^'\\]/.test(inner))return inner.replace(/\\(['\\])/g,'$1')
}
function commandEnd(c,state,at,output) {
  if(!c)return
  if(c.ended && (state==='working'||c.state==='failed'||c.state==='cancelled'))return
  if(c.detached){
    if(typeof output==='string' && output.length<180000){
      const id=parseReceipt(output)
      if(id)c.orcaId=id
    }
    if(state==='done')state='unknown'
  }
  finish(c,state,at)
}
function codex(s,r) {
  const p=r.payload
  if(!p || typeof p!=='object')return
  const t=p.type,at=ms(r.timestamp)
  // Forked rollouts include parent session_meta and messages before this boundary.
  if(s.wrong || s.ordinal-1<s.skip || privatePhase(p.phase))return
  if(r.type==='session_meta') {
    if(p.id && p.id!==s.id)s.wrong=true
    s.parent=p.parent_thread_id||p.source?.subagent?.thread_spawn?.parent_thread_id
    if(Number.isSafeInteger(p.subagent_history_start_ordinal))s.skip=p.subagent_history_start_ordinal
    return
  }
  if(r.type==='event_msg' && t==='task_started') { start(s,ms(p.started_at)||at,'',p.turn_id);return }
  if(!s.n && (r.type==='event_msg'||r.type==='response_item')){
    start(s,at,'',p.turn_id);s.n.transient=true
  }
  const n=s.n
  if(!n)return
  if (r.type==='event_msg') {
    if(t==='task_complete'||t==='turn_complete')finish(n,'done',ms(p.completed_at)||at,short(p.last_agent_message))
    if(t==='turn_aborted')finish(n,'cancelled',at,L('Task cancelled','任务已中止'))
    if(t==='task_failed'||t==='turn_failed')finish(n,'failed',at,L('Task failed','任务失败'))
    if(t==='user_message'&&!n.task)n.task=short(p.message)
    if(t==='agent_message')step(n,short(p.message),at)
    if(t==='item_completed'||t==='item_started') {
      const i=p.item||{}, typ=String(i.type).replaceAll('_','').toLowerCase()
      const time=ms(p.completed_at_ms)||at
      if(privatePhase(i.phase))return
      if(typ==='subagentactivity') {
        if(i.parent_thread_id&&i.parent_thread_id!==s.id)return
        const name=typeof i.agent_path==='string'?i.agent_path.split('/').at(-1):undefined
        const c=subagent(s,i.id,name,ms(p.started_at_ms)||at,i.agent_thread_id)
        report(c,i.status||i.kind,time)
      }
      if(typ==='commandexecution') {
        const c=command(s,i.id,i.command,ms(p.started_at_ms)||at)
        const state=i.exit_code!=null ? Number(i.exit_code)===0?'done':'failed' : stateOf(i.status)
        if(c)commandEnd(c,state,time,i.aggregated_output)
        step(n,toolStep(c),time,state)
      }
      if(typ==='filechange')step(n,L('Edited files','编辑文件'),time,stateOf(i.status))
      if(typ==='websearch')step(n,L('Searched the web','检索资料'),time)
      if(typ==='agentmessage'&&!privatePhase(i.content?.[0]?.type))step(n,short(i.content?.[0]?.text),time)
      if(typ==='usermessage'&&!n.task)n.task=short(i.content?.[0]?.text)
    }
    if(t==='exec_command_begin'||t==='exec_command_end'){
      const c=command(s,p.call_id,p.command,at)
      if(c&&t==='exec_command_end')commandEnd(c,p.exit_code==null?stateOf(p.status):Number(p.exit_code)?'failed':'done',at,p.aggregated_output || p.stdout)
    }
    if(t==='collab_agent_spawn_end'||t==='collab_agent_spawn_begin') {
      if(p.sender_thread_id&&p.sender_thread_id!==s.id)return
      const c=subagent(s,p.call_id,p.prompt,at,p.new_agent_id)
      report(c,p.error?'failed':p.status,at)
    }
    if(t==='collab_waiting_end'||t==='collab_agent_wait_end') {
      if(p.sender_thread_id&&p.sender_thread_id!==s.id)return
      for(const [id,status] of Object.entries(p.statuses||{}))report(s.byThread.get(id),status,at)
    }
    return
  }
  if(r.type!=='response_item')return
  if(t==='message' && p.role==='assistant' && !privatePhase(p.content?.[0]?.type))step(n,short(p.content?.[0]?.text),at)
  if(t==='custom_tool_call'&&p.name==='exec')command(s,p.call_id,firstLiteral(p.input),at,true)
  if(t==='function_call') {
    const args=json(p.arguments)||{}
    if(p.name==='spawn_agent')subagent(s,p.call_id,args.message||args.prompt||args.task_name,at)
    if(/^(exec_command|shell|shell_command|run_command)$/.test(p.name))command(s,p.call_id,args.cmd||args.command,at,true)
  }
  if(t==='function_call_output'||t==='custom_tool_call_output'){
    const c=s.calls.get(p.call_id)
    const result=typeof p.output==='string' && p.output.length<50000 ? json(p.output) : null
    if(c){
      if(result?.agent_id && c.subagent)bind(s,c,result.agent_id)
      if(c.detached && c.state!=='failed')commandEnd(c,'unknown',at,p.output)
      if(result?.error || /^error\b|^failed\b/i.test(String(p.output).slice(0,80)))finish(c,'failed',at)
      if(!c.subagent && !c.ended && (result?.exit_code!=null||/Process exited with code -?\d+/i.test(String(p.output)))){
        commandEnd(c,Number(result?.exit_code)||/Process exited with code -?[1-9]/i.test(String(p.output))?'failed':'done',at,p.output)
      }
    }
    if(!c && result?.status && typeof result.status==='object') {
      for(const [id,status] of Object.entries(result.status))report(s.byThread.get(id),status,at)
    }
  }
}
function claude(s,r){
  const at=ms(r.timestamp)
  const m=r.message||{},items=Array.isArray(m.content)?m.content:[]
  if(r.type==='user' && !r.isMeta && !r.isToolResult && !items.some(item=>item.type==='tool_result') && !r.toolUseResult){
    const msg=typeof m.content==='string'?m.content:items.find(i=>i.type==='text')?.text
    if(msg && !msg.startsWith('<'))start(s,at,msg,r.uuid)
  }
  if(!s.n && (r.type==='assistant'||r.type==='user')){start(s,at);s.n.transient=true}
  const n=s.n
  if(!n)return
  if(r.type==='progress'&& r.data?.agentId)bind(s,s.calls.get(r.parentToolUseID),r.data.agentId)
  // A row-level receipt is unambiguous only for a single tool result.
  const res=r.toolUseResult&&items.filter(b=>b?.type==='tool_result').length===1?r.toolUseResult:{}
  for(const b of items) {
    if(b.type==='tool_use') {
      const x=b.input||{}
      if(b.name==='Task'||b.name==='Agent')subagent(s,b.id,x.description||x.prompt||x.subagent_type,at)
      else if(b.name==='Bash'||b.name==='PowerShell'){
        const c=command(s,b.id,x.command,at)
        step(n,toolStep(c),at)
      } else if(/^(Read|Write|Edit|Grep|Glob|WebSearch|WebFetch)$/.test(b.name))step(n,({
        Read:L('Read a file','读取文件'),Write:L('Wrote a file','写入文件'),Edit:L('Edited a file','编辑文件'),
        Grep:L('Searched code','搜索代码'),Glob:L('Found files','查找文件'),WebSearch:L('Searched the web','检索资料'),WebFetch:L('Read a page','读取网页')
      })[b.name],at)
    }
    if(b.type==='tool_result'){
      const c=s.calls.get(b.tool_use_id)
      if(c){
        bind(s,c,res.agentId)
        const state=b.is_error?'failed':res.status?stateOf(res.status):res.backgroundTaskId?'working':'done'
        commandEnd(c,state,at,res.stdout||b.content)
      }
    }
    if(b.type==='text'&&r.type==='assistant'&&!privatePhase(r.phase||m.phase||b.phase))step(n,short(b.text),at)
  }
  if(r.type==='assistant' && (m.stop_reason==='end_turn'||m.stop_reason==='stop_sequence'))finish(n,'done',at)
  if(r.type==='system'&&r.subtype==='turn_duration')finish(n,'done',at)
  if(r.type==='result')finish(n,r.is_error?'failed':'done',at)
  if(r.isApiErrorMessage)finish(n,'failed',at)
}

// Cache only the reduced tree. Incomplete trailing records are retried from their first byte.
function scan(agent,id,file,limits,claudeRoot) {
  const stat=fs.lstatSync(file)
  if(!stat.isFile() || !stat.size)return
  const key=L('en:','zh:')+file
  let s=histories.get(key)
  if(!s || s.size>stat.size || s.ino!==stat.ino || s.size===stat.size && s.modified!==stat.mtimeMs)s=newState(agent,id)
  if(s.size===stat.size && s.modified===stat.mtimeMs)return s
  // A clipped tail must still validate its identity against the header. Do not
  // read a partial file solely because the tree's remaining budget is small.
  const span=Math.min(MAX_BYTES,stat.size-s.pos)
  if(!span || limits.bytes<span)return
  const begin=stat.size-span,trim=begin>s.pos
  if(trim)s=newState(agent,id)
  const buf=Buffer.allocUnsafe(span)
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  let count
  try{
    const opened=fs.fstatSync(fd)
    if(!opened.isFile()||opened.ino!==stat.ino||opened.dev!==stat.dev)return
    if(trim && agent==='codex') {
      const header=Buffer.allocUnsafe(Math.min(256*1024,limits.bytes-span))
      if(!header.length)return
      const bytes=fs.readSync(fd,header,0,header.length,0)
      limits.bytes-=bytes
      const end=header.subarray(0,bytes).indexOf(10)
      if(end<0)return
      const meta=json(header.toString('utf8',0,end))
      if(meta?.type!=='session_meta'||meta.payload?.id!==id)return
      s.parent=meta.payload.parent_thread_id||meta.payload.source?.subagent?.thread_spawn?.parent_thread_id
      // A clipped fork may contain inherited turns. Wait for a local turn event.
      if(meta.payload.subagent_history_start_ordinal)s.requireThread=true
    }
    count=fs.readSync(fd,buf,0,span,begin)
  }finally{fs.closeSync(fd)}
  limits.bytes-=count
  let from=0
  if(trim){const end=buf.subarray(0,count).indexOf(10);if(end<0)return;from=end+1}
  while(from<count){
    const newline=buf.subarray(0,count).indexOf(10,from), end=newline<0?count:newline
    const record=end-from<1536000?json(buf.toString('utf8',from,end)):null
    if(!record && newline<0)break
    s.ordinal++
    if(record) {
      try{
        if(agent==='codex') {
          if(s.requireThread && record.payload?.thread_id===id)s.requireThread=false
          if(!s.requireThread)codex(s,record)
        }else if(claudeRoot){
          if(record.agentId && record.agentId!==id || record.sessionId && ![id,claudeRoot].includes(record.sessionId))s.wrong=true
          else claude(s,record)
        }else if(!record.isSidechain){
          if(record.sessionId && record.sessionId!==id)s.wrong=true
          else claude(s,record)
        }
      }catch{/* Ignore unsupported provider rows. */}
      if(s.wrong)break
    }
    from=end+(newline>=0?1:0)
  }
  s.pos=begin+from;s.ino=stat.ino;s.modified=stat.mtimeMs;s.size=stat.size
  remember(histories,key,s,48)
  return s
}
function load(agent,id,cwd,time,limits,depth,parent,claudeDir,turnId) {
  if(depth>4 || !validId(id) || limits.count>=18 || limits.seen.has(id))return null
  limits.seen.add(id);limits.count++
  const file=claudeDir ? path.join(claudeDir,'agent-'+id+'.jsonl') : locate(agent,id,cwd,time)
  if (!file || !regular(file))return null
  const s=scan(agent,id,file,limits,claudeDir?path.basename(path.dirname(claudeDir)):undefined)
  if(!s?.n || s.wrong || (parent && agent==='codex' && s.parent!==parent))return null
  const recent=[s.n,...s.recent]
  let n=turnId ? recent.find(x=>x.turnId===turnId) : s.n
  if(!n)return null
  if(!turnId && parent && time)n=recent.slice().reverse().find(x=>x.started>=time-2000)||n
  if(!turnId && time && n.ended && n.ended+120000<time)return null
  const subdir=agent==='claude' ? claudeDir||path.join(path.dirname(file),id,'subagents') : undefined
  const result={...n,steps:n.steps.map(step=>({...step})),children:[]}
  for(const c of n.children){
    let sub
    if(c.subagent && c.threadId && c.agent===agent){
      try{sub=load(agent,c.threadId,cwd,c.started,limits,depth+1,id,subdir)}catch{}
    }
    const item=sub ? {...sub,id:c.id,subagent:true,task:c.task===fallbackTask()?sub.task||c.task:c.task,started:c.started||sub.started} : {...c,steps:[],children:[]}
    if(c.ended)finish(item,c.state,c.ended,c.summary)
    else if(c.state==='waiting'&&!item.ended)item.state='waiting'
    if(n.ended && !item.ended && item.state==='working')item.state='unknown'
    result.children.push(item)
  }
  return result
}

export function readTranscript(agent,threadId,cwd,startTime,turnId,limits={bytes:10*1024*1024,count:0,seen:new Set()}){
  const kind=agentKey(agent).replace(/[-_ ](?:cli|code)$/,'')
  if(!['codex','claude'].includes(kind) || kind==='claude'&&!local(cwd))return null
  try{return load(kind,threadId,cwd,ms(startTime),limits,0,null,null,turnId)}
  catch{return null}
}

export function getRecentTurns(agent,threadId,cwd) {
  const kind=agentKey(agent).replace(/[-_ ](?:cli|code)$/,'')
  if(!['codex','claude'].includes(kind)||!validId(threadId)||kind==='claude'&&!local(cwd))return []
  try {
    const file=locate(kind,threadId,cwd)
    if(!file||!regular(file))return []
    const s=scan(kind,threadId,file,{bytes:MAX_BYTES})
    if(!s?.n||s.wrong)return []
    return [s.n,...s.recent].filter(n=>!n.transient || n.task || n.steps.length || n.children.length)
      .map(n=>({turnId:n.turnId,started:n.started,task:n.task,childCount:n.children.length,state:n.state}))
  }catch{return []}
}
