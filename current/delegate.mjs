/** Local, conservative display helpers. This module never executes a command. */
export function clean(value, maxLength=100) {
  if (typeof value !== 'string') return ''
  const flat=value.slice(0,5000)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi,'[已隐藏]')
    .replace(/(?:\b(?:Bearer|Basic)\s+|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|eyJ))[\w+./=-]{10,}/gi,'[已隐藏]')
    .replace(/((?:authorization|password|passwd|secret|token|api[-_]?key|access[-_]?key|cookie|密码|密钥|令牌)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/ig,'$1[已隐藏]')
    .replace(/(https?:\/\/)[^/\s@]+@/ig,'$1')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g,' ').trim()
  const n=Math.max(1,Math.min(900,Number(maxLength)||100))
  return flat.length>n?flat.slice(0,n-1).replace(/[\ud800-\udbff]$/,'')+'…':flat
}
const aliases = new Map(Object.entries({
  'claude-code':'claude','gemini-cli':'gemini','codex-cli':'codex','qwen':'qwen-code','google-gemini':'gemini',
  'cursor-agent':'cursor','agy':'antigravity','google-antigravity':'antigravity','antigravity-cli':'antigravity','gh-copilot':'copilot','qodercli':'qoder','opencode2':'opencode','kimi-cli':'kimi'
}))
export function agentKey(a) {
  const key=String(a||'').toLowerCase().trim().replace(/\s+/g,'-')
  return aliases.get(key)||(/^[a-z0-9][\w.-]{0,50}$/.test(key)?key:'agent')
}
const cli=new Set('codex claude gemini antigravity opencode copilot cursor kimi qwen-code codebuddy qoder qoder-cn pi mimo-code droid grok devin omp prime-agent muse zcode dsh jcode kiro hermes aider goose amp deepseek'.split(' '))
function tokens(s) {
  const out=[]
  let str='',quote=''
  for(let i=0;i<s.length;i++) {
    const c=s[i]
    if(c===quote){quote='';continue}
    if(!quote&&('"\''.includes(c))){quote=c;continue}
    if(!quote && /[\n;&|<>]/.test(c))break
    if(!quote&&/\s/.test(c)){if(str)out.push(str);str='';continue}
    if(c==='\\' && s[i+1]==='"'&&quote==='"'){str+='"';i++;continue}
    str+=c
  }
  if(str)out.push(str)
  return out
}
const base=s=>String(s||'').split(/[\\/]/).pop().replace(/\.(exe|cmd|bat|ps1)$/i,'').toLowerCase()
function option(args,keys){
  for(let i=0;i<args.length;i++){
    if(keys.includes(args[i]))return args[i+1]
    for(const k of keys)if(args[i].startsWith(k+'='))return args[i].slice(k.length+1)
  }
}
export function parseDelegation(command) {
  if(typeof command!=='string'||!command.trim())return null
  let source=command.trim().slice(0,6000)
  // Only inspect a literal command position, never mentions in comments, docs, or grep expressions.
  source=source.replace(/^(?:cd|set-location)\s+(?:"[^"]*"|'[^']*'|[^;&\n]+?)\s*(?:&&|;|\n)\s*/i,'').replace(/^&\s+/,'')
  let args=tokens(source)
  if(['bash','sh','pwsh','powershell','cmd','zsh'].includes(base(args[0]))){
    const i=args.findIndex(a=>/^(-l?c|-command|\/c)$/i.test(a))
    if(i<0)return null
    if(args.length===i+2)return parseDelegation(args[i+1])
    args=args.slice(i+1)
  }
  if(!args.length)return null
  let cmd=base(args.shift())
  if(cmd==='npx'||cmd==='bunx'){
    if(['-y','--yes'].includes(args[0]))args.shift()
    cmd=base(args.shift()).replace(/@[^@]+$/,'')
  }
  let agent=agentKey(cmd), task
  if(cmd==='orca'||cmd==='orca-dev'){
    if(!['agent launch','worktree create','orchestration worker-start'].includes(args.slice(0,2).join(' ')))return null
    const id=option(args,['--agent'])
    if(!id)return null
    agent=agentKey(id)
    task=option(args,['--prompt','--task-title','--subject','--title'])
    if(!task&&args[0]==='worktree')return null
  }else{
    if(!cli.has(agent)||args.some(a=>['--version','--help','-h','-v'].includes(a)))return null
    if(['auth','mcp','config','login','logout','models','update','doctor','plugins','plugin','status','install','extensions','skills'].includes(args[0]))return null
    // Antigravity can run different model families. Only label explicit selectors.
    if(agent==='antigravity'){
      const model=option(args,['--model'])||''
      const family=model.toLowerCase().match(/^(gemini|claude)(?:$|[-.])/)
      if(family)agent=family[1]
    }
    task=option(args,['--prompt','-p','--prompt-interactive','--message','--query','-q','--print'])
    if(!task||task.startsWith('-')){
      // An explicit "-" passes the task via stdin. Report the call, never
      // inspect redirected files or infer instructions from the shell text.
      const stdin=agent==='codex'&&args[0]==='exec'&&args.at(-1)==='-'
      const rest=stdin?args.slice(0,-1):args.slice()
      if(['exec','run','chat','-p','--print'].includes(rest[0]))rest.shift()
      const parts=[]
      while(rest.length){
        const tok=rest.shift()
        if(['--model','-m','--cwd','-C','--sandbox','--output-format','--output-last-message','-o','--agent','--config','-c','--approval-mode'].includes(tok)){rest.shift();continue}
        if(!tok.startsWith('-'))parts.push(tok)
      }
      task=parts.join(' ')
      if(!task&&stdin)task='Codex 后台任务'
      if(!task)return null
    }
  }
  if(agent==='agent')return null
  return {agent,task:clean(task,132)||'执行委派任务',...((cmd==='orca'||cmd==='orca-dev')?{detached:true}:{})}
}
export function parseReceipt(text){
  let data=text
  if (typeof data==='string'){
    if(data.length>100000)return ''
    try{data=JSON.parse(data)}catch{
      const left=data.indexOf('{'),right=data.lastIndexOf('}')
      if(left<0 || right<left)return ''
      try{data=JSON.parse(data.slice(left,right+1))}catch{return ''}
    }
  }
  if(!data || typeof data!=='object'||data.ok===false)return ''
  const result=data.result||data
  const launch=result.launch||result
  const out=launch.outcome||launch
  const id=out.orcaSessionId||result.orcaSessionId||out.handle||result.agentHandle||''
  return String(id).match(/^(?:orca_session_id:)?([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i)?.[1]||''
}

// The unabridged, filtered text is for local extraction only. Never return
// it in the panel response or store it in the rail.
export function briefSource(text,agent){
  if(typeof text!=='string')return ''
  let s=text.slice(0,32000).split(/(?:^|\n)\s*#{1,4}\s*(?:my request(?: for codex)?|我的请求|用户请求)\s*[:：]?\s*/i).at(-1)
  if(/(?:不要|禁止|不得|无需)(?:保存|记录|上报)(?:本次|本轮|任务|请求|标题|轨迹)?|do not (?:save|record|log) (?:this|my)/i.test(s))return ''
  s=s.replace(/<([a-z_-]+)\b[^>]*>[\s\S]*?<\/\1>/ig,' ')
    .replace(/\[(?:image|attachment|图片|附件)\s*#?\d+\]/ig,' ')
    .replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~|$)/g,' ')
    .replace(/(?:https?|file|ssh):\/\/\S+|(?:[A-Za-z]:[\\/]|~?[\\/]{1,2}(?!P\d+\b))[^\s，。；）]+/gi,' ')
    .replace(/(?:^|\n)\s*(?:#\s*Files mentioned|Image attachment:|Image #\d|Distinguish instructions|<image\b|<environment_context>|(?:pwsh|powershell|bash|python|cmd|npm|git|node)\s).*/gi,' ')
    .replace(/\s+/g,' ').replace(/^[\s#>*-]+/,'').trim()
  if(!s||/^(?:当前任务|本轮请求|正在处理当前请求|当前请求|子任务|协作任务|New chat|Chat|Current task|Current request|Processing your request|AI|agent|subagent(?: #?\d+)?|worker|explorer|(?:Codex|Antigravity|Claude|Gemini)\s*(?:子任务|subtask))[.。…]*$/i.test(s))return ''
  if(/^(?:#?\s*AGENTS\.md|(?:user|developer|system|assistant)\s*[:：]|(?:\x60{3}|<)[^>]{1,80}>)/i.test(s))return ''
  if(agent&&agent!=='agent'&&agentKey(s)===agent)return ''
  if(/-----BEGIN |(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|eyJ)[\w+./=-]{6,}|(?:\b(?:password|passwd|secret|cookie|token|bearer|authorization|api[-_ ]?key)\b|口令|密码|密钥|令牌)\s*(?:是|为|[:=]|\s+\S+)|\S+@\S+\.\w+|\d{10,}|[a-z0-9_+=-]{36,}/i.test(s))return ''
  const short=s.replace(/^(?:我想请你|麻烦你|能不能|可以请你|请你|你就|请|帮我|给我)(?:帮我|给我)?\s*/,'')
    .replace(/^(?:按照|照着|根据).{0,18}(?:流程|步骤|方案)(?:进行|执行|处理)[，,:：\s]*/,'')
    .replace(/^(介绍|解释|分析|检查|查看|说明|核对)一下[，,]?\s*/,'$1')
    .replace(/有没有(?=写错|出错|改错|漏掉|遗漏|漏写|算错|重复|偏离|弄错|搞错|影响|违反|超过|通过)/g,'是否')
    .replace(/^(?!检查|复核|核对|核实|核查|确认|判断|分析|查看|验证|排查|校对)(?:这个|这份|这张|这篇)?([^，。？\s]{1,12}?)(?:上|中|里)?(?:是不是有|有没有|是否有)(.+?)[？?]?$/,'检查$1是否包含$2')
    .replace(/相关的字眼$/,'相关字样')
    .replace(/具体是怎么|是怎么/g,'如何')
  return (short||s).replace(/[。！？!?]+$/,'').trim()
}
export function taskLabel(text,agent){
  const label=briefSource(text,agent)
  if(!label)return ''
  const pieces=label.split(/[①②③④⑤⑥⑦⑧⑨⑩]|[→➜]/).map(p=>p.replace(/[（(][^()（）]{4,120}[)）]/g,'').trim()).filter(Boolean)
  if(pieces.length>=2&&label.length>55)return clean(pieces.slice(0,3).map(x=>clean(x.replace(/^(?:立刻|立即|你先|你)(?=把|完成|进行|处理)/,''),21)).join('、'),72)
  const first=label.split(/[。！？]\s*/)[0]
  return clean(first.length>=6&&label.length>42?first:label,72)
}

// Some Codex cards supply only an agent path. Use an explicitly named
// assignment from this request only if there is one unambiguous name.
export function namedAssignment(text){
  if(typeof text!=='string'||!taskLabel(text))return ''
  const input=text.slice(0,32000).split(/(?:^|\n)\s*#{1,4}\s*(?:my request(?: for codex)?|我的请求|用户请求)\s*[:：]?\s*/i).at(-1)
  const names=[...input.matchAll(/(?:子任务|子智能体|任务简介|任务标题|子代理|分支|指令开头|subtask|subagent)\s*(?:(?:的|和|与|及|名称|名字|命名|名|标题|简介|指令|开头|均|都|取名|为|用|是|叫|[：:=])\s*)*[「“『"]([^」”』"\n]{2,72})[」”』"]/gi)]
  return names.length===1?taskLabel(names[0][1]):''
}
